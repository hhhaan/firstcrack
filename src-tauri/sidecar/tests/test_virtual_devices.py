"""Virtual Aillio / HB-Roaster: the recorded curve must survive the real adapters' decoding."""

import asyncio
import time
from types import SimpleNamespace

import pytest

import machine_capability as cap
from adapters.virtual import VirtualMachineAdapter
from control_guard import ControlUnavailable
from manager import RoasterManager
from roaster_registry import ROASTER_REGISTRY

KEYS = ["aillio_r1", "aillio_r1_ibts", "aillio_r2", "hb_standard", "hb_model_s"]
LEVELS = {"heater": 70.0, "fan": 30.0, "drum": 50.0}


@pytest.fixture(autouse=True)
def _no_noise(monkeypatch):
    monkeypatch.setattr("adapters.virtual.random.random", lambda: 0.5)


@pytest.mark.parametrize("key", KEYS)
async def test_bt_and_et_come_back_from_the_fake_device_unswapped(key):
    adapter = VirtualMachineAdapter(**ROASTER_REGISTRY[f"virtual_{key}"]["default_params"])
    await adapter.connect()
    for start in (False, True):
        if start:
            await adapter.start_roast()
        expected = adapter._curve_temperatures()
        reading = await adapter.read()
        assert (reading.bt, reading.et) == pytest.approx(expected, abs=0.3)
        assert expected[0] != pytest.approx(expected[1], abs=1)
        assert reading.extra_readings and all(item["value"] is not None for item in reading.extra_readings)
    await adapter.disconnect()
    assert not adapter._device.connected


@pytest.mark.parametrize("key", KEYS)
async def test_the_app_sees_what_the_real_key_declares(key):
    source = ROASTER_REGISTRY[key]
    manager = RoasterManager()
    await manager.connect(f"virtual_{key}", {})
    assert manager.read_units() == cap.read_units(source["protocol"], key, source["default_params"])
    sample = await manager.read_temperatures()
    levels = LEVELS if key.startswith("aillio") else dict.fromkeys(LEVELS)
    assert {role: sample[role] for role in LEVELS} == levels
    with pytest.raises(ControlUnavailable):
        await manager.control(heater=50)
    await manager.disconnect()


@pytest.mark.parametrize("key", ["hb_standard", "hb_model_s"])
async def test_hb_device_never_waits_for_hardware(monkeypatch, key):
    waits = []
    monkeypatch.setattr("adapters.tc4.time", SimpleNamespace(monotonic=time.monotonic, sleep=waits.append))
    adapter = VirtualMachineAdapter(**ROASTER_REGISTRY[f"virtual_{key}"]["default_params"])
    try:
        await adapter.connect()
        reading = await adapter.read()
        assert reading.bt > 0 and reading.et > 0
        assert waits == []
    finally:
        await adapter.disconnect()


@pytest.mark.parametrize("key", ["hb_standard", "hb_model_s"])
async def test_hb_batch_reset_never_publishes_a_disconnection(key):
    manager = RoasterManager()
    await manager.connect(f"virtual_{key}", {})
    reset_task = None
    try:
        await manager.start_roast()
        epoch = manager.status()["connection_epoch"]
        reset_task = asyncio.create_task(manager.reset_roast())
        await asyncio.sleep(0)
        assert manager.status()["connected"] is True
        assert reset_task.done()
        await reset_task
        assert manager.status()["connection_epoch"] == epoch + 1
        reading = await manager.read_temperatures()
        assert reading["bt_raw"] > 0
        assert reading["stale"] is False
        assert reading["reconnecting"] is False
    finally:
        if reset_task is not None:
            await reset_task
        await manager.disconnect()
