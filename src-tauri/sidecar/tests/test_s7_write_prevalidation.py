"""S7 control validates every role before the first PLC write; valid commands write the same bytes."""

import hashlib
from copy import deepcopy

import pytest

from adapters import make_adapter
from roaster_registry import ROASTER_REGISTRY


class RecordingPLC:
    """PLC memory that echoes writes, so readback verification and session bits behave like a PLC."""

    def __init__(self) -> None:
        self.memory: dict[tuple[int, int], bytearray] = {}
        self.log: list[str] = []

    def db_read(self, db, offset, size):
        self.log.append(f"r {db}.{offset}:{size}")
        return bytearray(self.memory.get((db, offset), b"\xff" * size)[:size])

    def db_write(self, db, offset, payload):
        self.log.append(f"w {db}.{offset}={bytes(payload).hex()}")
        self.memory[(db, offset)] = bytearray(payload)

    def writes(self) -> list[str]:
        return [entry for entry in self.log if entry.startswith("w ")]


def _adapter(write_map, *, channels=None):
    params = {"host": "10.0.0.1", "channels": channels or [{"role": "BT", "db": 3, "offset": 0, "type": 0}],
              "write_map": write_map}
    adapter = make_adapter("s7", params)
    adapter._min_interval = 0
    adapter._plc = RecordingPLC()
    return adapter


def _s7_presets():
    return sorted(
        key for key, entry in ROASTER_REGISTRY.items()
        if entry["protocol"] == "s7" and entry["default_params"].get("write_map")
    )


def _commands(write_map):
    """In-range, edge and out-of-range (clamped) values per role, then every role at once."""
    commands = []
    for role, spec in write_map.items():
        lo, hi = float(spec["min"]), float(spec["max"])
        for value in (lo, hi, (lo + hi) / 2, (lo + hi) / 2 + 0.37, lo - 10, hi + 10):
            commands.append({role: value})
    commands.append({role: (float(s["min"]) + float(s["max"])) / 2 for role, s in write_map.items()})
    commands.append({role: float(s["max"]) for role, s in write_map.items()})
    return commands


async def _preset_trace(key) -> str:
    params = deepcopy(ROASTER_REGISTRY[key]["default_params"])
    adapter = make_adapter("s7", params)
    adapter._min_interval = 0
    plc = adapter._plc = RecordingPLC()
    for command in _commands(params["write_map"]):
        plc.log.append(f"control {sorted(command.items())}")
        await adapter.control(**command)
        for role, value in command.items():
            plc.log.append(f"retry {role}")
            await adapter.retry_control(role, value, lambda: True)
    return hashlib.sha256("\n".join(plc.log).encode()).hexdigest()[:16]


# Captured on origin/main before control validated every role first (f183cf70).
# The hash pins the registry write maps as well as the encoder: after a deliberate write-map edit,
# copy the new value from the assertion.
GOLDEN = {
    "cogen_series_c_v2": "aaae69ece816daec",
    "giesen_sample": "aaf832ae933ec275",
    "giesen_standard": "5e00df654fc4b97f",
    "giesen_w140a_v1": "aaf832ae933ec275",
    "giesen_w140a_v2": "aaf832ae933ec275",
    "giesen_w15a": "2162d5441b0bd90e",
    "giesen_w15e": "aaf832ae933ec275",
    "giesen_w1": "f2823a3a638d2c3e",
    "giesen_w30a": "aaf832ae933ec275",
    "giesen_w30a_pro": "aaf832ae933ec275",
    "giesen_w45a_w60a": "376e40fa2735e550",
    "giesen_w6a_pro": "10c1307d47173c65",
    "giesen_wxa": "ebf25316187f7102",
    "giesen_wxa_coarse": "544f1b497ed7cd2a",
    "giesen_wxa_plus": "ebf25316187f7102",
    "kuban_supreme_automatic": "a60707eaa5c71ba3",
    "probat_gug_control_s7": "0ac854ffc2ebc958",
}


async def test_golden_covers_every_shipped_s7_write_map():
    assert sorted(GOLDEN) == _s7_presets()


@pytest.mark.parametrize("key", _s7_presets())
async def test_valid_commands_write_the_same_bytes_in_the_same_order(key):
    assert await _preset_trace(key) == GOLDEN[key]


async def test_invalid_second_role_writes_nothing():
    adapter = _adapter({
        "heater": {"db": 3, "offset": 10, "type": 0, "div": 0},
        "drum": {"db": 3, "offset": 14, "type": 0},
    })
    with pytest.raises(ValueError, match="INT16 범위 초과: role=drum"):
        await adapter.control(heater=50, drum=40000)
    assert adapter._plc.writes() == []


async def test_invalid_role_writes_no_control_session_bit():
    params = deepcopy(ROASTER_REGISTRY["giesen_w6a_pro"]["default_params"])
    params["write_map"]["heater"] = {**params["write_map"]["heater"], "max": None, "div": 3}
    adapter = make_adapter("s7", params)
    adapter._min_interval = 0
    adapter._plc = RecordingPLC()
    with pytest.raises(ValueError, match="INT16"):
        await adapter.control(heater=100)
    assert adapter._plc.log == []


@pytest.mark.parametrize("value", [1e39, -1e39, 3.5e38])
async def test_real_value_beyond_float32_is_rejected_before_any_write(value):
    adapter = _adapter({
        "heater": {"db": 3, "offset": 10, "type": 0},
        "fan": {"db": 3, "offset": 12, "type": 1},
    })
    with pytest.raises(ValueError, match="REAL32 범위 초과: role=fan"):
        await adapter.control(heater=50, fan=value)
    assert adapter._plc.writes() == []


async def test_valid_multi_role_command_writes_each_role_in_order():
    adapter = _adapter({
        "heater": {"db": 3, "offset": 10, "type": 0},
        "fan": {"db": 3, "offset": 12, "type": 1},
        "drum": {"db": 3, "offset": 14, "type": 0, "div": 1},
    })
    await adapter.control(heater=50, fan=62.5, drum=40)
    assert adapter._plc.writes() == ["w 3.10=0032", "w 3.12=427a0000", "w 3.14=0190"]
