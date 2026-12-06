"""Modbus scaling (multiplier / raw_offset), FC16 single, INT32 channels and writes, unit 255,
and FC2 temperature-unit detection.

Every spec is written inline from the Artisan .aset it names (Artisan src/includes/Machines, November
2026 tree). Convention under test, for both directions:

    raw = value × multiplier + raw_offset        (write: then round(), refused outside the type)
    value = (raw − raw_offset) / multiplier      (read: raw = decoded ÷ 10^div, before °F and compensation)
"""

import struct
from unittest.mock import AsyncMock, MagicMock, patch

import pytest

from adapters.modbus import ModbusAdapter, is_modbus_write_spec, plan_blocks


def _client(registers=None, bits=None):
    client = AsyncMock()
    client.connected = True
    result = MagicMock(isError=lambda: False, registers=registers or [0], bits=bits or [False])
    client.read_holding_registers.return_value = result
    client.read_input_registers.return_value = result
    client.read_discrete_inputs.return_value = result
    ok = MagicMock(isError=lambda: False)
    client.write_register.return_value = ok
    client.write_registers.return_value = ok
    return client


async def _read(cfg, registers, *, mode="tcp", **adapter_kwargs):
    adapter = ModbusAdapter(mode=mode, modbus_registers={"BT": cfg}, **adapter_kwargs)
    adapter._client = _client(registers)
    return await adapter._read_channel(cfg)


async def _write(spec, value, role="heater", **adapter_kwargs):
    adapter = ModbusAdapter(mode="tcp", write_map={role: spec}, **adapter_kwargs)
    client = _client()
    adapter._client = client
    await adapter.control(**{role: value})
    return client


def _single(register, lo, hi, **extra):
    return {"register": register, "unit_id": 1, "single": True, "min": lo, "max": hi, "unit": "%", **extra}


def _channel(register, **extra):
    return {"register": register, "func": 3, "unit_id": 1, "mode": "", "unit": "%", **extra}


def _written(client):
    return client.write_register.await_args.args[1]


# ---------------------------------------------------------------------------
# Machine formulas
# ---------------------------------------------------------------------------


class TestCoffedSr5:
    """Coffed/SR5_manual.aset: slider 1 writeSingle([1,1,{}]) factor 21 offset 2700 (airflow),
    slider 4 writeSingle([2,53,{}]) factor 100 (gas)."""

    AIR = _single(1, 0, 100, multiplier=21, raw_offset=2700)
    AIR_READ = _channel(1, multiplier=21, raw_offset=2700)
    GAS = {**_single(53, 0, 100, multiplier=100), "unit_id": 2}
    GAS_READ = {**_channel(53, multiplier=100), "unit_id": 2}

    @pytest.mark.parametrize("percent", range(0, 101))
    async def test_airflow_round_trip_is_exact(self, percent):
        client = await _write(self.AIR, percent, role="fan")
        raw = _written(client)
        assert raw == percent * 21 + 2700
        assert await _read(self.AIR_READ, [raw]) == percent

    async def test_airflow_edges_and_clamp(self):
        assert _written(await _write(self.AIR, 0, role="fan")) == 2700
        assert _written(await _write(self.AIR, 100, role="fan")) == 4800
        assert _written(await _write(self.AIR, -5, role="fan")) == 2700
        assert _written(await _write(self.AIR, 130, role="fan")) == 4800

    async def test_gas_round_trip(self):
        client = await _write(self.GAS, 37.5)
        assert client.write_register.await_args.args == (53, 3750)
        assert client.write_register.await_args.kwargs["device_id"] == 2
        assert await _read(self.GAS_READ, [3750]) == 37.5


class TestDutchMaster:
    """Dutch Master Roaster/DMR15-A.aset.

    Burner: slider 4 writeSingle(1, 32788, {}) factor 1 offset 0, 20–100 % → raw = %.
    Burner SP readback: input5 register 32792 (extra device 55, first channel) with
    round((x / 1.25) + 20), i.e. multiplier 1.25, raw_offset -25 on the read side.
    """

    BURNER = _single(32788, 20, 100)
    BURNER_SP_READ = {**_channel(32792, multiplier=1.25, raw_offset=-25), "func": 4}

    async def test_burner_write_is_percent_as_in_the_aset(self):
        assert _written(await _write(self.BURNER, 57)) == 57
        assert _written(await _write(self.BURNER, 5)) == 20  # clamped to min in user units

    @pytest.mark.parametrize(("raw", "percent"), [(0, 20.0), (50, 60.0), (100, 100.0), (46, 56.8)])
    async def test_burner_readback(self, raw, percent):
        assert await _read(self.BURNER_SP_READ, [raw]) == pytest.approx(percent, abs=1e-12)

    async def test_offset_write_form_round_trips_on_the_register_grid(self):
        """The brief's write raw = (% − 20) × 1.25 is expressible too; the aset does not use it."""
        spec = _single(32788, 20, 100, multiplier=1.25, raw_offset=-25)
        for percent in (20, 36, 60, 100):
            raw = _written(await _write(spec, percent))
            assert raw == (percent - 20) * 1.25
            assert await _read(self.BURNER_SP_READ, [raw]) == percent

    async def test_fan_raw_over_1980(self):
        """Not in DMR*.aset; formula from the brief: % = raw / 1980 × 100 → multiplier 19.8."""
        fan = _channel(32773, multiplier=19.8)
        assert await _read(fan, [1980]) == 100.0
        assert await _read(fan, [0]) == 0.0
        assert await _read(fan, [990]) == pytest.approx(50.0, abs=1e-9)


class TestSivetzAndCms:
    async def test_sivetz_airflow_divided_by_70(self):
        """Sivetz/SRM.aset: extra device 55 second channel ({0} airflow) = input6 register 1001, math x/70.
        Register 249 (input4, {3} burner) reads raw and is the slider's 1:1 write target."""
        assert await _read(_channel(1001, multiplier=70), [3500]) == 50.0
        assert await _read(_channel(1001, multiplier=70), [7000]) == 100.0

    async def test_cms_burner_math_applies_after_div(self):
        """CMS-6-30.aset input5 unit 4 register 8716 div 1, math x*2 on the ÷10 value: raw × 0.2."""
        burner = {**_channel(8716, div=1, multiplier=0.5), "unit_id": 4}
        assert await _read(burner, [250]) == 50.0
        assert await _read(burner, [500]) == 100.0

    async def test_cms_burner_write(self):
        """CMS-6-30.aset slider 4 writeSingle([3,53,{}]) factor 50."""
        client = await _write({**_single(53, 0, 100, multiplier=50), "unit_id": 3}, 50)
        assert client.write_register.await_args.args == (53, 2500)
        assert client.write_register.await_args.kwargs["device_id"] == 3


class TestNorASeries:
    """NOR/A_Series.aset sliders 3 and 4: writeSingle([1,5,{}]) factor 5.3 offset 20 and
    writeSingle([1,4,{}]) factor 1.5 offset 32, both 1–10. Artisan rounds k·x + o with round()."""

    DAMPER = _single(5, 1, 10, multiplier=5.3, raw_offset=20)
    BURNER = _single(4, 1, 10, multiplier=1.5, raw_offset=32)

    @pytest.mark.parametrize("level", range(1, 11))
    async def test_matches_artisan_calc_event_value(self, level):
        assert _written(await _write(self.DAMPER, level, role="fan")) == round(5.3 * level + 20)
        assert _written(await _write(self.BURNER, level)) == round(1.5 * level + 32)

    async def test_half_way_rounds_like_artisan(self):
        assert _written(await _write(self.BURNER, 1)) == 34  # 33.5
        assert _written(await _write(self.BURNER, 3)) == 36  # 36.5

    async def test_zero_clamps_to_level_one(self):
        """min 1: heater 0 becomes raw 34, a lit burner. Burner off is a button (register 8)."""
        assert _written(await _write(self.BURNER, 0)) == 34
        assert _written(await _write(self.BURNER, 11)) == 47


class TestBesca:
    """Besca/BSC_automatic.aset and BSC_full_automatic.aset sliders (0–100):
    writeSingle(1,1003,{}) 2.57/100, writeSingle(1,1001,{}) 4/100, writeSingle(1,3904,{}) 45/0."""

    @pytest.mark.parametrize(
        ("register", "factor", "offset"), [(1003, 2.57, 100), (1001, 4, 100), (3904, 45, 0)],
    )
    @pytest.mark.parametrize("value", [0, 1, 33, 50, 99, 100])
    async def test_matches_artisan_calc_event_value(self, register, factor, offset, value):
        spec = _single(register, 0, 100, multiplier=factor, raw_offset=offset)
        client = await _write(spec, value)
        assert client.write_register.await_args.args == (register, round(factor * value + offset))

    async def test_edges(self):
        assert _written(await _write(_single(1003, 0, 100, multiplier=2.57, raw_offset=100), 100)) == 357
        assert _written(await _write(_single(3904, 0, 100, multiplier=45), 100)) == 4500


class TestSweetCoffeeGemma:
    """Sweet Coffee Italia/Gemma_*.aset: unit 255, wordorderLittle, FloatsAsInt + Signed (INT32),
    writeLong(255, r, {}) with factor 10 (Gemma_6-8IND slider 2 writes -{})."""

    HEATER = {"register": 2064, "unit_id": 255, "int32": True, "multiplier": 10, "min": 0, "max": 100}

    async def test_write_long_little_word_order(self):
        client = await _write(self.HEATER, 55.5)
        args = client.write_registers.await_args
        assert args.args == (2064, [555, 0])
        assert args.kwargs["device_id"] == 255
        client.write_register.assert_not_awaited()

    async def test_negative_multiplier_writes_signed(self):
        drum = {**self.HEATER, "register": 2044, "multiplier": -10}
        client = await _write(drum, 30, role="drum")
        assert client.write_registers.await_args.args == (2044, [0xFED4, 0xFFFF])  # -300
        client = await _write(drum, 30, role="drum", word_order="big")
        assert client.write_registers.await_args.args == (2044, [0xFFFF, 0xFED4])

    @pytest.mark.parametrize("word_order", ["little", "big"])
    @pytest.mark.parametrize("byte_order", ["big", "little"])
    @pytest.mark.parametrize("raw", [0, 1, 555, -1, -300, 2**31 - 1, -(2**31)])
    async def test_int32_write_then_read_is_identity(self, word_order, byte_order, raw):
        order = {"word_order": word_order, "byte_order": byte_order}
        client = await _write({"register": 10, "unit_id": 255, "int32": True}, raw, **order)
        registers = client.write_registers.await_args.args[1]
        cfg = {"register": 10, "func": 3, "unit_id": 255, "int32": True, "signed": True, "mode": "", "unit": "%"}
        assert await _read(cfg, registers, **order) == raw

    async def test_int32_read_sign_and_div(self):
        cfg = {"register": 5000, "func": 3, "unit_id": 255, "int32": True, "signed": True, "div": 1, "mode": "C"}
        assert await _read(cfg, [0x07D0, 0x0000]) == 200.0  # 2000 ÷ 10, [low, high]
        assert await _read(cfg, [0xFED4, 0xFFFF]) == -30.0
        assert await _read(cfg, [0x0000, 0x07D0], word_order="big") == 200.0
        unsigned = {**cfg, "signed": False, "unit": "%"}
        assert await _read(unsigned, [0xFED4, 0xFFFF]) == (2**32 - 300) / 10

    async def test_int32_read_uses_two_registers_and_unit_255(self):
        cfg = {"register": 5000, "func": 3, "unit_id": 255, "int32": True, "signed": True, "div": 1}
        adapter = ModbusAdapter(mode="tcp", modbus_registers={"BT": cfg})
        client = _client([2000, 0])
        adapter._client = client
        await adapter._read_channel(cfg)
        client.read_holding_registers.assert_awaited_once_with(5000, count=2, device_id=255)

    async def test_adjacent_int32_channels_share_one_block(self):
        regs = {
            role: {"register": register, "func": 3, "unit_id": 255, "int32": True, "signed": True, "div": 1}
            for role, register in (("BT", 5000), ("ET", 5002), ("x1", 5004), ("x2", 5006))
        }
        plan = plan_blocks(regs)
        assert set(plan.values()) == {(3, 255, 5000, 8)}

        adapter = ModbusAdapter(mode="tcp", modbus_registers=regs)
        adapter._plan_blocks()
        client = _client([2000, 0, 1500, 0, 0xFED4, 0xFFFF, 10, 0])
        adapter._client = client
        reading = await adapter.read()
        assert (reading.bt, reading.et) == (200.0, 150.0)
        assert [row["value"] for row in reading.extra_readings] == [-30.0, 1.0]
        client.read_holding_registers.assert_awaited_once_with(5000, count=8, device_id=255)


class TestAtillaFc16Single:
    """Atilla/GOLD_plus_7''_II_Control.aset sliders: writem(1,2260,{}), writem(1,2240,{}), writem(1,2220,{})."""

    async def test_writes_one_register_with_function_16(self):
        spec = _single(2220, 0, 100, fc16_single=True)
        client = await _write(spec, 57.4)
        client.write_registers.assert_awaited_once()
        args = client.write_registers.await_args
        assert args.args == (2220, [57])
        assert args.kwargs["device_id"] == 1
        client.write_register.assert_not_awaited()

    async def test_scaling_and_range_apply_to_fc16_single(self):
        client = await _write(_single(2260, 0, 100, fc16_single=True, multiplier=10), 55, role="fan")
        assert client.write_registers.await_args.args == (2260, [550])
        with pytest.raises(ValueError, match="INT16"):
            await _write(_single(2260, 0, 100, fc16_single=True, multiplier=1000), 70, role="fan")


# ---------------------------------------------------------------------------
# Refusal and validation
# ---------------------------------------------------------------------------


class TestWriteRefusal:
    async def test_negative_raw_on_a_single_register_is_refused_not_wrapped(self):
        spec = _single(5, 0, 100, raw_offset=-50)
        adapter = ModbusAdapter(mode="tcp", write_map={"heater": spec})
        client = _client()
        adapter._client = client
        with pytest.raises(ValueError, match="INT16"):
            await adapter.control(heater=10)
        client.write_register.assert_not_awaited()

    async def test_above_uint16_is_refused(self):
        with pytest.raises(ValueError, match="INT16"):
            await _write(_single(5, 0, 100, multiplier=1000), 70)

    async def test_int32_overflow_is_refused(self):
        spec = {"register": 10, "unit_id": 255, "int32": True, "multiplier": 1e9}
        adapter = ModbusAdapter(mode="tcp", write_map={"heater": spec})
        client = _client()
        adapter._client = client
        with pytest.raises(ValueError, match="INT32"):
            await adapter.control(heater=10)
        client.write_registers.assert_not_awaited()

    async def test_one_refused_role_sends_nothing(self):
        """Today's code sent the heater before refusing the fan. Every raw is checked first."""
        adapter = ModbusAdapter(mode="tcp", write_map={
            "heater": _single(1, 0, 100),
            "fan": _single(2, 0, 100, raw_offset=-200),
        })
        client = _client()
        adapter._client = client
        with pytest.raises(ValueError):
            await adapter.control(heater=50, fan=50)
        client.write_register.assert_not_awaited()

    async def test_temperature_setpoint_uses_the_same_conversion(self):
        spec = {"register": 5, "unit_id": 12, "single": True, "multiplier": 10, "min": 0, "max": 480,
                "unit": "C", "fc16_single": True}
        adapter = ModbusAdapter(mode="tcp")
        client = _client()
        adapter._client = client
        await adapter.set_temperature_setpoint(200.5, spec)
        assert client.write_registers.await_args.args == (5, [2005])


class TestWriteSpecShape:
    @pytest.mark.parametrize("spec", [
        {"register": 10, "int32": True},
        {"register": 65534, "int32": True, "multiplier": -10, "raw_offset": 5},
        {"register": 1, "single": True, "fc16_single": True},
        {"register": 1, "single": True, "fc16_single": False},
        {"register": 1, "single": True, "multiplier": 21, "raw_offset": 2700},
        {"register": 1, "float": True},
        {"register": 1, "float": True, "multiplier": 10},  # float ignores multiplier, as before
    ])
    def test_accepted(self, spec):
        assert is_modbus_write_spec(spec)

    @pytest.mark.parametrize("spec", [
        {"register": 65535, "int32": True},
        {"register": 1, "single": True, "int32": True},
        {"register": 1, "float": True, "int32": True},
        {"register": 1, "float": True, "fc16_single": True},
        {"register": 1, "int32": True, "fc16_single": True},
        {"register": 1, "single": True, "fc16_single": 1},
        {"register": 1, "float": True, "raw_offset": 1},
        {"register": 1, "single": True, "multiplier": 0},
        {"register": 1, "single": True, "multiplier": float("nan")},
        {"register": 1, "single": True, "multiplier": True},
        {"register": 1, "single": True, "multiplier": "10"},
        {"register": 1, "int32": True, "raw_offset": float("inf")},
    ])
    def test_refused(self, spec):
        assert not is_modbus_write_spec(spec)


class TestReadChannelValidation:
    @pytest.mark.parametrize("extra", [
        {"int32": True, "float": True},
        {"int32": True, "bcd": True},
        {"int32": True, "bcd_as_int": True},
        {"int32": True, "func": 2},
        {"int32": "yes"},
        {"int32": True, "register": 65535},
        {"multiplier": 0},
        {"multiplier": float("inf")},
        {"raw_offset": float("nan")},
        {"raw_offset": False},
    ])
    def test_refused(self, extra):
        cfg = {"register": 10, "func": 3, "unit_id": 1, **extra}
        with pytest.raises(ValueError):
            ModbusAdapter(mode="tcp", modbus_registers={"BT": cfg})

    @pytest.mark.parametrize(("mode", "unit_id", "ok"), [
        ("tcp", 255, True), ("udp", 255, True), ("tcp", 247, True), ("tcp", 0, True),
        ("tcp", 248, False), ("tcp", 254, False), ("tcp", 256, False),
        ("rtu", 255, False), ("ascii", 255, False), ("rtu", 247, True),
    ])
    def test_unit_id(self, mode, unit_id, ok):
        cfg = {"register": 10, "func": 3, "unit_id": unit_id}
        build = lambda: ModbusAdapter(mode=mode, comport="/dev/x", modbus_registers={"BT": cfg})  # noqa: E731
        if ok:
            build()
        else:
            with pytest.raises(ValueError, match="unit_id"):
                build()


# ---------------------------------------------------------------------------
# Temperature unit bit and FC2 channels
# ---------------------------------------------------------------------------


_BT = {"BT": {"register": 4096, "func": 3, "unit_id": 1, "div": 1, "mode": "C"}}
_PRIMO_UNIT = {"func": 2, "register": 2065, "unit_id": 1, "fahrenheit_when": 0}


async def _connect(unit_bit, client):
    adapter = ModbusAdapter(mode="tcp", modbus_registers=_BT, temperature_unit_bit=unit_bit)
    with patch("pymodbus.client.AsyncModbusTcpClient", return_value=client), \
            patch("adapters.modbus.asyncio.sleep", new=AsyncMock()):
        await adapter.connect()
    return adapter


class TestTemperatureUnitBit:
    @pytest.mark.parametrize(("bit", "fahrenheit"), [(True, False), (False, True)])
    async def test_primo_discrete_input_1_is_celsius(self, bit, fahrenheit):
        client = _client(bits=[bit])
        adapter = await _connect(_PRIMO_UNIT, client)
        client.read_discrete_inputs.assert_awaited_once_with(2065, count=1, device_id=1)
        client.read_holding_registers.assert_not_awaited()
        assert adapter._device_fahrenheit is fahrenheit

    @pytest.mark.parametrize(("bit", "fahrenheit"), [(True, True), (False, False)])
    async def test_discrete_input_default_polarity_is_1_fahrenheit(self, bit, fahrenheit):
        client = _client(bits=[bit])
        adapter = await _connect({"func": 2, "register": 7, "unit_id": 1}, client)
        assert adapter._device_fahrenheit is fahrenheit

    async def test_fahrenheit_converts_celsius_channels(self):
        client = _client(registers=[3920], bits=[False])
        adapter = await _connect(_PRIMO_UNIT, client)
        assert await adapter._read_channel(_BT["BT"]) == 200.0

    async def test_unreadable_bit_keeps_celsius(self):
        client = _client()
        client.read_discrete_inputs.side_effect = IOError("no answer")
        adapter = await _connect(_PRIMO_UNIT, client)
        assert adapter._device_fahrenheit is False

    @pytest.mark.parametrize(("register_value", "fahrenheit"), [(0x0100, True), (0x0000, False)])
    async def test_holding_register_bit_unchanged(self, register_value, fahrenheit):
        """IMF shape: {register, unit_id, bit}, bit set means °F."""
        client = _client(registers=[register_value])
        adapter = await _connect({"register": 50, "unit_id": 1, "bit": 8}, client)
        client.read_discrete_inputs.assert_not_awaited()
        assert adapter._device_fahrenheit is fahrenheit

    @pytest.mark.parametrize("spec", [
        {"func": 4, "register": 1, "unit_id": 1},
        {"func": 3, "register": 1, "unit_id": 1},  # holding register needs bit
        {"register": 1, "unit_id": 1, "bit": 16},
        {"func": 2, "register": 1, "unit_id": 1, "fahrenheit_when": 2},
        {"func": 2, "register": 1, "unit_id": 1, "fahrenheit_when": True},
        {"func": 2, "register": 70000, "unit_id": 1},
        {"func": 2, "register": 1, "unit_id": 250},
        "2065",
    ])
    def test_malformed_spec_is_refused(self, spec):
        with pytest.raises(ValueError, match="temperature_unit_bit"):
            ModbusAdapter(mode="tcp", modbus_registers=_BT, temperature_unit_bit=spec)


class TestDiscreteInputChannel:
    async def test_generic_fc2_channel_reads_0_or_1_and_stays_out_of_blocks(self):
        regs = {
            **_BT,
            "door": {"register": 2065, "func": 2, "unit_id": 1, "mode": "", "unit": ""},
        }
        assert all(key[0] != 2 for key in plan_blocks(regs, fetch_max_blocks=True))
        adapter = ModbusAdapter(mode="tcp", modbus_registers=regs)
        for bit, expected in ((True, 1.0), (False, 0.0)):
            adapter._client = _client(registers=[2000], bits=[bit])
            reading = await adapter.read()
            assert reading.extra_readings[0]["value"] == expected
            adapter._client.read_discrete_inputs.assert_awaited_once_with(2065, count=1, device_id=1)


# ---------------------------------------------------------------------------
# Regression: channels without the new fields
# ---------------------------------------------------------------------------


class TestUnchangedWithoutNewFields:
    @pytest.mark.parametrize(("cfg", "registers", "expected"), [
        ({"register": 1, "func": 3, "unit_id": 1, "div": 1}, [2015], 201.5),
        ({"register": 1, "func": 4, "unit_id": 1, "signed": True, "div": 1}, [0xFFF6], -1.0),
        ({"register": 1, "func": 3, "unit_id": 1, "div": 1, "mode": "F"}, [3920], 200.0),
        ({"register": 1, "func": 3, "unit_id": 1, "float": True}, list(struct.unpack(">HH", struct.pack(">f", 201.25)))[::-1], 201.2),
        ({"register": 1, "func": 3, "unit_id": 1, "bcd": True}, [0x0212, 0x0000], 212.0),
        ({"register": 1, "func": 3, "unit_id": 1, "bcd_as_int": True, "unit": "%"}, [0x0055], 55.0),
        ({"register": 1, "func": 3, "unit_id": 1, "div": 2, "compensation": 1.5}, [20000], 201.5),
        ({"register": 1, "func": 3, "unit_id": 1, "unit": "%", "div": 1}, [333], 33.3),
    ])
    async def test_decode(self, cfg, registers, expected):
        assert await _read(cfg, registers) == expected

    async def test_single_write_is_function_6_with_multiplier(self):
        client = await _write(_single(6, 0, 100, multiplier=10), 40.44)
        assert client.write_register.await_args.args == (6, 404)
        client.write_registers.assert_not_awaited()

    async def test_float_write_unchanged(self):
        client = await _write({"register": 30, "unit_id": 1, "float": True, "min": 0, "max": 100}, 42.5)
        assert client.write_registers.await_args.args == (30, list(struct.unpack(">HH", struct.pack(">f", 42.5)))[::-1])
