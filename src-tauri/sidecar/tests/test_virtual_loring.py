"""The Loring simulator uses production BCD decoding and a timed PLC batch bit."""

import asyncio
import json
from pathlib import Path

import pytest

import machine_capability as cap
from adapters.modbus import ModbusAdapter
from adapters.virtual import VirtualMachineAdapter, _BBP_END, _ROAST_PROFILE
from adapters.virtual_devices import _VirtualLoring
from control_guard import ControlUnavailable
from manager import RoasterManager, _merge_connect_params
from roaster_registry import ROASTER_REGISTRY

KEY = "virtual_loring_smart_roast"
SOURCE = ROASTER_REGISTRY["loring_smart_roast"]
PARAMS = ROASTER_REGISTRY[KEY]["default_params"]["device_params"]
DURATION = _ROAST_PROFILE["timex"][-1]


@pytest.fixture
def clock(monkeypatch):
    now = [5_000.0]
    monkeypatch.setattr("adapters.virtual.time.monotonic", lambda: now[0])
    monkeypatch.setattr("adapters.virtual.random.random", lambda: 0.5)
    return now


def _status(reading):
    return next(item["value"] for item in reading.extra_readings if item["id"] == "auto_status")


async def test_loring_real_decoder_reads_exact_bcd_words_without_a_socket(monkeypatch):
    def no_socket(*_args, **_kwargs):
        pytest.fail("the virtual PLC must never create a Modbus socket")

    monkeypatch.setattr("pymodbus.client.AsyncModbusTcpClient", no_socket)
    device = _VirtualLoring(lambda: (201.3, 246.0), lambda: True, **PARAMS)
    try:
        await device.connect()
        assert isinstance(device, ModbusAdapter)
        assert type(device)._read_channel is ModbusAdapter._read_channel
        packet = await device._plc.read_holding_registers(768, count=11, device_id=1)
        assert packet.registers == [0x3943, 0, 0x5108, 0, 0x4478, 0, 0x4748, 0, 0, 0, 0x60]
        reading = await device.read()
        assert (reading.bt, reading.et, reading.heater) == (201.3, 246.0, 60.0)
        assert {item["id"]: item["value"] for item in reading.extra_readings} == pytest.approx({
            "inlet": 266.0, "stack": 231.0, "auto_status": 1.0,
        })
        for item in reading.extra_readings:
            cfg = PARAMS["modbus_registers"][item["id"]]
            assert (item["label"], item["unit"]) == (cfg.get("label", item["id"]), cfg.get("unit", ""))
        with pytest.raises(ControlUnavailable):
            await device.control(heater=25)
    finally:
        await device.disconnect()
    assert not device.connected


async def test_loring_temperature_bcd_uses_both_words():
    device = _VirtualLoring(lambda: (601.2, 246.0), lambda: False, **PARAMS)
    try:
        await device.connect()
        packet = await device._plc.read_holding_registers(768, count=2, device_id=1)
        assert packet.registers == [0x1142, 0x0001]
        assert (await device.read()).bt == 601.2
    finally:
        await device.disconnect()


async def test_loring_bit_tracks_bbp_and_recorded_drop_without_start_roast(clock):
    adapter = VirtualMachineAdapter(**ROASTER_REGISTRY[KEY]["default_params"])
    start = clock[0]
    try:
        await adapter.connect()
        for elapsed, active in (
            (0, 0), (_BBP_END - 0.01, 0), (_BBP_END, 1),
            (_BBP_END + DURATION - 0.01, 1), (_BBP_END + DURATION, 0),
            (_BBP_END + DURATION + 60, 0),
        ):
            clock[0] = start + elapsed
            reading = await adapter.read()
            assert _status(reading) == active
            assert (reading.bt, reading.et) == pytest.approx(adapter._curve_temperatures(), abs=0.1)
        assert adapter._roasting is False
        assert (reading.bt, reading.et) == (_ROAST_PROFILE["bt"][-1], _ROAST_PROFILE["et"][-1])
    finally:
        await adapter.disconnect()


@pytest.mark.parametrize("charge_after_connect", [100.0, _BBP_END + 60])
async def test_loring_manual_charge_uses_the_same_batch_clock(clock, charge_after_connect):
    adapter = VirtualMachineAdapter(**ROASTER_REGISTRY[KEY]["default_params"])
    start = clock[0]
    try:
        await adapter.connect()
        clock[0] += charge_after_connect
        before = await adapter.read()
        await adapter.start_roast()
        after = await adapter.read()
        assert _status(after) == 1
        if charge_after_connect < _BBP_END:
            assert _status(before) == 0
            assert (after.bt, after.et) == (_ROAST_PROFILE["bt"][0], _ROAST_PROFILE["et"][0])
            charge_time = clock[0]
        else:
            assert (after.bt, after.et, _status(after)) == (before.bt, before.et, _status(before))
            charge_time = start + _BBP_END
        clock[0] = charge_time + DURATION - 0.01
        assert _status(await adapter.read()) == 1
        clock[0] = charge_time + DURATION
        assert _status(await adapter.read()) == 0
    finally:
        await adapter.disconnect()


async def test_loring_manager_preserves_read_units_readonly_and_resets(clock):
    manager = RoasterManager()
    try:
        await manager.connect(KEY, {})
        assert manager.read_units() == {"heater": "%"}
        assert cap.read_units(SOURCE["protocol"], "loring_smart_roast", SOURCE["default_params"]) == {"heater": ""}
        assert ROASTER_REGISTRY[KEY]["capabilities"] == SOURCE["capabilities"] == ["heater"]
        assert manager.status()["control"]["writable"] is False
        assert manager.status()["control"]["limits"] == {}
        for action in ("fill_open", "discharge_open", "cooling_on", "stirrer_on"):
            assert cap.door_action_support("virtual", KEY, action) == (False, False)
        with pytest.raises(ControlUnavailable):
            await manager.control(heater=50)
        await manager.start_roast()
        clock[0] += 60
        assert _status(await manager._adapter.read()) == 1
        epoch = manager.status()["connection_epoch"]
        reset = asyncio.create_task(manager.reset_roast())
        await asyncio.sleep(0)
        assert reset.done()
        await reset
        assert manager.status()["connected"] is True
        assert manager.status()["connection_epoch"] == epoch + 1
        sample = await manager.read_temperatures()
        assert sample["bt_raw"] == 200.9
        assert sample["heater"] == 60
        assert sample["fan"] is None and sample["drum"] is None
        assert {item["id"]: item["value"] for item in sample["extra_readings"]}["auto_status"] == 0
        assert not sample["stale"] and not sample["reconnecting"]
        device = manager._adapter._device
        await manager.disconnect()
        assert not device.connected
        await manager.connect(KEY, {})
        assert _status(await manager._adapter.read()) == 0
    finally:
        await manager.disconnect()


def test_public_loring_preset_omits_the_plc_connection_and_register_map():
    root = Path(__file__).resolve().parents[3]
    public = json.loads((root / "src/entities/machine/roasterRegistry.generated.json").read_text())["registry"][KEY]
    assert public["default_params"] == {"emulates": "modbus"}
    assert public["capabilities"] == ["heater"]


@pytest.mark.parametrize("preset", ["loring_smart_roast", "loring_smart_roast_auto", KEY])
async def test_loring_real_and_simulated_readouts_preserve_precision_and_celsius_labels(preset):
    params = PARAMS if preset == KEY else ROASTER_REGISTRY[preset]["default_params"]
    device = _VirtualLoring(lambda: (201.3, 247.1), lambda: False, **params)
    try:
        await device.connect()
        assert type(device).read is ModbusAdapter.read
        reading = await device.read()
        assert reading.extra_readings == [
            {"id": "inlet", "label": "Inlet", "unit": "°C", "value": (512.8 - 32) * 5 / 9},
            {"id": "stack", "label": "Stack", "unit": "°C", "value": (449.8 - 32) * 5 / 9},
            {"id": "auto_status", "label": "auto_status", "unit": "", "value": 0.0},
        ]
        assert reading.extra_readings[0]["value"] == pytest.approx(267.1111111111111)
        assert reading.extra_readings[1]["value"] == pytest.approx(232.1111111111111)
        assert all(item["value"] != round(item["value"], 1) for item in reading.extra_readings[:2])
        assert PARAMS["modbus_registers"]["heater"]["unit"] == "%"
        assert "unit" not in SOURCE["default_params"]["modbus_registers"]["heater"]
        for role in ("inlet", "stack"):
            assert PARAMS["modbus_registers"][role] == params["modbus_registers"][role]
    finally:
        await device.disconnect()


@pytest.mark.parametrize("preset", ["loring_smart_roast", "loring_smart_roast_auto"])
def test_saved_loring_transport_and_flat_address_overrides_inherit_readout_metadata(preset):
    defaults = ROASTER_REGISTRY[preset]["default_params"]
    merged = _merge_connect_params(defaults, {"host": "saved-host", "bt_register": 768, "et_register": 774})
    assert merged["host"] == "saved-host"
    for role, label in (("inlet", "Inlet"), ("stack", "Stack")):
        channel = merged["modbus_registers"][role]
        assert (channel["label"], channel["unit"]) == (label, "°C")
