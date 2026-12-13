"""scripts/hb-sim.py: the real hb_model_s preset reads it, loses it, and reconnects."""

import asyncio
import importlib.util
import sys
import time
from pathlib import Path

import pytest

import config
from manager import RoasterManager

pytestmark = pytest.mark.skipif(sys.platform == "win32", reason="needs a pty")


@pytest.fixture
def sim(tmp_path):
    path = Path(__file__).resolve().parents[3] / "scripts" / "hb-sim.py"
    spec = importlib.util.spec_from_file_location("hb_sim", path)
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    sim = module.HbSim(str(tmp_path / "cu.usbserial-130"), str(tmp_path / "cu.usbserial-140"))
    sim.plug()
    yield sim
    sim.unplug()


async def _poll_until(manager, done):
    for _ in range(40):
        sample = await manager.read_temperatures()
        if done(sample):
            return sample
        await asyncio.sleep(0.05)
    raise AssertionError(f"last sample: {sample}")


async def test_unplug_then_replug(sim, monkeypatch):
    monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0.1])
    errors = []
    manager = RoasterManager()
    monkeypatch.setattr(manager, "_capture_hardware_error", lambda exc, event, **_: errors.append(event))
    await manager.connect("hb_model_s", {"comport": sim.port})

    started = time.monotonic()
    sample = await manager.read_temperatures()
    assert sample["bt"] is not None and sample["et"] is not None
    assert 0.5 < time.monotonic() - started < 1.0  # The customer's board took 0.61-0.63 s.

    await asyncio.to_thread(sim.unplug)
    await _poll_until(manager, lambda s: s["bt"] is None and s["reconnecting"])
    for _ in range(40):
        if len(errors) >= 2:
            break
        await asyncio.sleep(0.05)
    assert errors[:2] == ["read_failed_disconnected", "reconnect_failed"]

    # Another USB socket gives another name: the app keeps looking for the old one.
    await asyncio.to_thread(sim.plug, True)
    await asyncio.sleep(0.5)
    assert not manager.status()["connected"]

    await asyncio.to_thread(sim.plug)
    for _ in range(100):
        if manager.status()["connected"]:
            break
        await asyncio.sleep(0.05)
    assert (await manager.read_temperatures())["bt"] is not None
    await manager.disconnect()


async def test_a_board_silent_on_chan_still_gives_bt_and_et(sim):
    sim.answers_chan = False
    manager = RoasterManager()
    await manager.connect("hb_model_s", {"comport": sim.port})
    sample = await manager.read_temperatures()
    assert sample["bt"] is not None and sample["et"] is not None
    extras = {item["id"]: item["value"] for item in sample["extra_readings"]}
    assert extras["ch1"] is None and extras["ch2"] is None
    await manager.disconnect()
