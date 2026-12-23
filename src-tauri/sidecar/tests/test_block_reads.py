"""Block reads return the same values as one request per channel, in fewer requests.

A wrong slice would hand the roast a wrong BT with no error, so every preset is read both ways
against the same fake machine memory. A PLC that refuses a block must cost nothing but the block.
"""

from unittest.mock import AsyncMock, MagicMock

import pytest

import config
from adapters import modbus as modbus_adapter
from adapters import s7 as s7_adapter
from adapters.modbus import _BLOCK_MAX_FAILURES, ModbusAdapter
from adapters.s7 import S7Adapter
from roaster_registry import ROASTER_REGISTRY

_MODBUS = sorted(
    key
    for key, entry in ROASTER_REGISTRY.items()
    if entry.get("protocol") == "modbus"
    and isinstance((entry.get("default_params") or {}).get("modbus_registers"), dict)
    and entry["default_params"]["modbus_registers"]
)
_S7 = sorted(
    key
    for key, entry in ROASTER_REGISTRY.items()
    if entry.get("protocol") == "s7" and (entry.get("default_params") or {}).get("channels")
)


def _word(func: int, unit: int, address: int) -> int:
    """Four decimal digits as hex nibbles: valid as BCD, as an integer, and as half of a finite float."""
    return int(f"{(address * 7 + unit * 13 + func) % 10000:04d}", 16)


class _ModbusMachine:
    """Answers every address from fixed memory and logs each request."""

    def __init__(self, refuse=lambda func, address, count, unit: False):
        self.requests: list[tuple[int, int, int, int]] = []
        self.client = AsyncMock()
        self.client.connected = True
        for func, name in (
            (1, "read_coils"),
            (2, "read_discrete_inputs"),
            (3, "read_holding_registers"),
            (4, "read_input_registers"),
        ):
            setattr(self.client, name, AsyncMock(side_effect=self._reader(func, refuse)))
        self.client.write_register = AsyncMock(return_value=MagicMock(isError=lambda: False))

    def _reader(self, func, refuse):
        async def read(address, count=1, device_id=1, **_):
            self.requests.append((func, address, count, device_id))
            if refuse(func, address, count, device_id):
                raise IOError("refused")
            response = MagicMock()
            response.isError.return_value = False
            response.registers = [_word(func, device_id, address + i) for i in range(count)]
            response.bits = [bool((address + i) % 2) for i in range(count)]
            return response

        return read


def _modbus(key: str, machine: _ModbusMachine, *, blocks: bool) -> ModbusAdapter:
    adapter = ModbusAdapter(**ROASTER_REGISTRY[key]["default_params"])
    adapter._client = machine.client
    if blocks:
        adapter._plan_blocks()  # connect() does this
    return adapter


def _values(reading) -> tuple:
    return (
        reading.bt,
        reading.et,
        reading.heater,
        reading.fan,
        reading.drum,
        [(extra["id"], extra["value"]) for extra in reading.extra_readings],
    )


@pytest.mark.parametrize("key", _MODBUS)
async def test_modbus_block_reads_match_single_reads(key, monkeypatch):
    # Values only: a pause of the test process must not skip the optional channels on one side.
    monkeypatch.setattr(modbus_adapter, "_EXTRA_BUDGET_S", 60.0)
    single, blocked = _ModbusMachine(), _ModbusMachine()

    expected = _values(await _modbus(key, single, blocks=False).read())
    got = _values(await _modbus(key, blocked, blocks=True).read())

    assert got == expected
    assert len(blocked.requests) <= len(single.requests)


async def test_modbus_touching_channels_take_one_request():
    diedrich, loring = _ModbusMachine(), _ModbusMachine()

    await _modbus("diedrich_cr", diedrich, blocks=True).read()
    await _modbus("loring_smart_roast_auto", loring, blocks=True).read()

    # BT 0–1, inlet 2–3, ET 4–5, heat 6, air 7: all touching, as Cropster's 8-register read.
    assert diedrich.requests == [(3, 0, 8, 1)]
    # Artisan Smart_Roast_Auto.aset fetches max blocks: 768–778 with the 776–777 gap. The 284 bit
    # is never merged.
    assert loring.requests == [(3, 768, 11, 1), (2, 284, 1, 1)]

    # Plain Smart Roast reads the same bit, as Cropster's one Loring driver does.
    plain = _ModbusMachine()
    await _modbus("loring_smart_roast", plain, blocks=True).read()
    assert plain.requests == [(3, 768, 11, 1), (2, 284, 1, 1)]


async def test_modbus_refused_block_falls_back_then_stops_asking():
    plain = _ModbusMachine()
    expected = _values(await _modbus("diedrich_cr", plain, blocks=False).read())
    machine = _ModbusMachine(refuse=lambda func, address, count, unit: count > 2)
    adapter = _modbus("diedrich_cr", machine, blocks=True)

    for _ in range(_BLOCK_MAX_FAILURES):
        before = len(machine.requests)
        got = _values(await adapter.read())
        # BT, ET, heat and air come from single reads. The optional inlet waits for the block to
        # be turned off: it is skipped, not asked a second time, and not counted as dead.
        assert got[:5] == expected[:5]
        assert got[5] == [("inlet", None)]
        assert len(machine.requests) - before == 1 + 4
    assert not any(adapter._extra_failures.values())
    asked = len(machine.requests)
    assert _values(await adapter.read()) == expected

    assert sorted(machine.requests[asked:]) == sorted(plain.requests)


async def test_modbus_dead_link_costs_the_same_requests_with_blocks():
    counts = []
    for blocks in (False, True):
        machine = _ModbusMachine(refuse=lambda *_: True)
        adapter = _modbus("diedrich_cr", machine, blocks=blocks)
        with pytest.raises(IOError):
            await adapter.read()
        counts.append(len(machine.requests))

    assert counts == [2, 2]


class _S7Machine:
    """Answers every DB and merker byte from fixed memory and logs each read."""

    def __init__(self, refuse=lambda db, offset, size: False):
        self.reads: list[tuple[int, int, int]] = []
        self.plc = MagicMock()
        self.plc.get_connected.return_value = True
        self.plc.db_read.side_effect = lambda db, offset, size: self._read(db, offset, size, refuse)
        self.plc.read_area.side_effect = lambda _area, _db, offset, size: self._read(-1, offset, size, refuse)

    def _read(self, db, offset, size, refuse):
        self.reads.append((db, offset, size))
        if refuse(db, offset, size):
            raise IOError("refused")
        # Bytes under 0x70 never form a NaN or infinite REAL.
        return bytearray((db * 31 + (offset + i) * 37) % 112 for i in range(size))


def _s7(key: str, machine: _S7Machine, *, blocks: bool) -> S7Adapter:
    params = ROASTER_REGISTRY[key]["default_params"]
    adapter = S7Adapter(channels=params["channels"], fetch_max_blocks=params.get("fetch_max_blocks", False))
    adapter._plc = machine.plc
    adapter._min_interval = 0.0
    by_role = {channel["role"]: channel for channel in params["channels"]}
    adapter._bt_ch, adapter._et_ch = by_role.get("BT"), by_role.get("ET")
    adapter._hp_ch, adapter._fc_ch, adapter._drum_ch = by_role.get("heater"), by_role.get("fan"), by_role.get("drum")
    if blocks:
        adapter._plan_blocks()  # connect() does this
    return adapter


@pytest.mark.parametrize("key", _S7)
async def test_s7_block_reads_match_single_reads(key):
    single, blocked = _S7Machine(), _S7Machine()

    expected = _values(await _s7(key, single, blocks=False).read())
    got = _values(await _s7(key, blocked, blocks=True).read())

    assert got == expected
    assert len(blocked.reads) <= len(single.reads)


async def test_s7_giesen_w60a_reads_touching_bytes_only():
    single, blocked = _S7Machine(), _S7Machine()

    await _s7("giesen_w45a_w60a", single, blocks=False).read()
    await _s7("giesen_w45a_w60a", blocked, blocks=True).read()

    assert len(single.reads) == 9
    # As Artisan W60A.aset (optimizer on, fetch_max_blocks off): DB3 112–119, DB2 10, 14–19, 48,
    # 52–55. No byte between channels is read.
    assert sorted(blocked.reads) == sorted([(3, 112, 8), (2, 10, 2), (2, 14, 6), (2, 48, 2), (2, 52, 4)])


async def test_s7_giesen_wxa_plus_reads_one_range_per_db():
    blocked = _S7Machine()

    await _s7("giesen_wxa_plus", blocked, blocks=True).read()

    # As Artisan WxA+.aset (fetch_max_blocks on): DB4 6–21, DB2 10–19.
    assert sorted(blocked.reads) == sorted([(4, 6, 16), (2, 10, 10)])


def test_fetch_max_blocks_follows_the_artisan_machine_files():
    flagged = {key for key, entry in ROASTER_REGISTRY.items() if entry["default_params"].get("fetch_max_blocks")}
    assert "giesen_wxa_plus" in flagged and "loring_smart_roast" in flagged
    # Artisan has the flag off for these files.
    assert not flagged & {"giesen_w45a_w60a", "giesen_wxa", "probat_probatone_7", "toper_plc", "diedrich_cr"}


async def test_s7_refused_block_falls_back_then_stops_asking():
    plain = _S7Machine()
    expected = _values(await _s7("giesen_w45a_w60a", plain, blocks=False).read())
    channels = ROASTER_REGISTRY["giesen_w45a_w60a"]["default_params"]["channels"]
    singles = {(c["db"], c["offset"], 4 if c.get("type", 0) == 1 else 2) for c in channels}
    machine = _S7Machine(refuse=lambda db, offset, size: (db, offset, size) not in singles)
    adapter = _s7("giesen_w45a_w60a", machine, blocks=True)

    for _ in range(_BLOCK_MAX_FAILURES):
        assert _values(await adapter.read()) == expected
    asked = len(machine.reads)
    assert _values(await adapter.read()) == expected

    # Optional channels rotate their start, so only the set of reads is fixed.
    assert sorted(machine.reads[asked:]) == sorted(plain.reads)


async def test_s7_dead_plc_costs_the_same_reads_with_blocks():
    counts = []
    for blocks in (False, True):
        machine = _S7Machine(refuse=lambda *_: True)
        adapter = _s7("giesen_w45a_w60a", machine, blocks=blocks)
        with pytest.raises(IOError):
            await adapter.read()
        counts.append(len(machine.reads))

    assert counts == [2, 2]


def test_a_bad_block_is_dropped_before_the_manager_reconnects():
    """A block that fails and takes BT with it must be off while stale reads are still tolerated."""
    assert modbus_adapter._BLOCK_MAX_FAILURES < config.STALE_TOLERANCE_READS
    assert s7_adapter._BLOCK_MAX_FAILURES < config.STALE_TOLERANCE_READS


async def test_modbus_block_that_spoils_the_next_request_is_dropped():
    """A slow block answer lands on the BT request that follows: both fail, twice, then singles work."""
    spoiled = {"next": False}

    def refuse(func, address, count, unit):
        if count > 2:
            spoiled["next"] = True
            return True
        if spoiled["next"]:
            spoiled["next"] = False
            return True
        return False

    plain = _ModbusMachine()
    expected = _values(await _modbus("diedrich_cr", plain, blocks=False).read())
    adapter = _modbus("diedrich_cr", _ModbusMachine(refuse=refuse), blocks=True)

    for _ in range(_BLOCK_MAX_FAILURES):
        with pytest.raises(IOError):
            await adapter.read()

    assert _values(await adapter.read()) == expected


async def test_modbus_single_read_rejects_an_answer_of_the_wrong_length():
    machine = _ModbusMachine()
    adapter = _modbus("diedrich_cr", machine, blocks=False)
    late = MagicMock()
    late.isError.return_value = False
    late.registers = [0] * 8
    machine.client.read_holding_registers = AsyncMock(return_value=late)

    with pytest.raises(IOError):
        await adapter.read()
