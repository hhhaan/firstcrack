"""1046 sample events must reach the manager's stale and optional-ET paths."""
from types import SimpleNamespace
from unittest.mock import MagicMock

import pytest

import config
from adapters.phidget import PhidgetAdapter


@pytest.fixture
def bridge_channels(monkeypatch):
    clock = SimpleNamespace(now=100.0)
    time = SimpleNamespace(monotonic=lambda: clock.now)
    monkeypatch.setattr("adapters.phidget.time", time)
    monkeypatch.setattr("manager.time", time)
    addresses = {(24, 123, 0, channel) for channel in (0, 1)}
    monkeypatch.setattr(PhidgetAdapter, "_discover", lambda *_: addresses)
    sensors = []
    for channel in (0, 1, 0, 1):
        sensor = MagicMock()
        for method, value in zip(
            ("getDeviceID", "getDeviceSerialNumber", "getHubPort", "getChannel"),
            (24, 123, 0, channel),
        ):
            getattr(sensor, method).return_value = value
        sensor.getMinDataInterval.return_value = 1
        sensor.getDeviceVersion.return_value = 200
        sensor.getVoltageRatio.return_value = 0.080821525 if channel == 0 else 0.05177844
        sensor.openWaitForAttachment.side_effect = lambda _, s=sensor: (
            s.setOnAttachHandler.call_args.args[0](s),
            s.setOnVoltageRatioChangeHandler.call_args.args[0](s, s.getVoltageRatio()),
        )
        sensors.append(sensor)
    monkeypatch.setattr(
        "Phidget22.Devices.VoltageRatioInput.VoltageRatioInput", MagicMock(side_effect=sensors),
    )
    return clock, sensors[:2]


async def test_stalled_bridge_bt_reaches_manager_stale_status_and_reconnect(manager, bridge_channels, monkeypatch):
    clock, sensors = bridge_channels
    monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0.0])
    await manager.connect("phidget_1046", {"bt_bridge_type": "divider", "et_bridge_type": "divider"})
    try:
        good = await manager.read_temperatures()
        assert good["bt"] == 198.2
        assert good["stale"] is False
        assert manager.status()["connected"] is True

        # The SDK getter keeps returning its last value after callbacks stop.
        clock.now += 4.0
        for _ in range(config.STALE_TOLERANCE_READS):
            stale = await manager.read_temperatures()
            assert stale["stale"] is True
            assert stale["bt_raw"] is None
            assert stale["bt"] == good["bt"]
            assert manager.status()["connected"] is True

        failed = await manager.read_temperatures()
        assert sensors[0].getVoltageRatio.return_value == 0.080821525
        assert failed["bt"] is None
        assert failed["reconnecting"] is True
        status = manager.status()
        assert status["connected"] is False
        assert status["reconnecting"] is True
        assert "1046" in status["error"]

        await manager._reconnect_task
        recovered = await manager.read_temperatures()
        assert recovered["bt"] == good["bt"]
        assert recovered["stale"] is False
        assert recovered["sensor_clock"] != good["sensor_clock"]
        assert manager.status()["connected"] is True
        assert manager.status()["reconnecting"] is False
        assert manager.status()["error"] is None
        sensors[0].close.assert_called_once()
    finally:
        await manager.disconnect()


async def test_stalled_optional_bridge_et_clears_display_without_reconnect(manager, bridge_channels):
    clock, (bt, et) = bridge_channels
    await manager.connect("phidget_1046", {"bt_bridge_type": "divider", "et_bridge_type": "divider"})
    try:
        manager._ror_warmup = 0
        manager._et_display_alpha = 0.16
        assert (await manager.read_temperatures())["et"] == 22.0
        clock.now += 1.0
        et.getVoltageRatio.return_value = 0.080821525
        for sensor in (bt, et):
            sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, sensor.getVoltageRatio())
        assert (await manager.read_temperatures())["ror_et"] > 0

        clock.now += 4.0
        bt.setOnVoltageRatioChangeHandler.call_args.args[0](bt, bt.getVoltageRatio())
        missing = await manager.read_temperatures()
        assert missing["bt"] == 198.2
        assert missing["et_raw"] == -1.0
        assert missing["et"] is None
        assert missing["ror_et"] == 0
        assert missing["stale"] is False
        assert manager.status()["connected"] is True
        assert manager.status()["reconnecting"] is False

        clock.now += 1.0
        for sensor in (bt, et):
            sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, sensor.getVoltageRatio())
        recovered = await manager.read_temperatures()
        assert recovered["et"] == 198.2
        assert recovered["ror_et"] == 0
    finally:
        await manager.disconnect()


@pytest.mark.parametrize("warmup", [0, 2, 3])
async def test_repeated_bridge_sample_does_not_advance_filters_or_warmup(manager, bridge_channels, warmup):
    clock, sensors = bridge_channels
    await manager.connect("phidget_1046", {"bt_bridge_type": "divider", "et_bridge_type": "divider"})
    try:
        manager._ror_warmup = warmup
        manager.update_settings({
            "bt_display_ema_alpha": 0.16, "et_display_ema_alpha": 0.16,
            "ror_ema_alpha": 0.16, "et_ror_ema_alpha": 0.16,
        })
        await manager.read_temperatures()
        clock.now += 1.0
        for sensor, ratio in zip(sensors, (0.05177844, 0.080821525)):
            sensor.getVoltageRatio.return_value = ratio
            sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, ratio)
        fresh = await manager.read_temperatures()
        pid_bt = manager._bt_pid_ema
        remaining = manager._ror_warmup
        for _ in range(3):
            clock.now += 0.5
            duplicate = await manager.read_temperatures()
            assert {key: duplicate[key] for key in ("bt", "et", "ror", "ror_et", "timestamp")} == {
                key: fresh[key] for key in ("bt", "et", "ror", "ror_et", "timestamp")
            }
            assert manager._ror_warmup == remaining
            assert manager._bt_pid_ema == pid_bt
            assert len(manager._ror_window) == 2
            assert len(manager._et_ror_window) == 2
    finally:
        await manager.disconnect()


async def test_bridge_et_acquisition_is_independent_of_bt_clock(manager, bridge_channels):
    clock, (bt, et) = bridge_channels
    await manager.connect("phidget_1046", {"bt_bridge_type": "divider", "et_bridge_type": "divider"})
    try:
        manager._ror_warmup = 0
        manager.update_settings({"et_display_ema_alpha": 0.16, "et_ror_ema_alpha": 0.16})
        first = await manager.read_temperatures()
        clock.now += 0.5
        et.getVoltageRatio.return_value = 0.080821525
        et.setOnVoltageRatioChangeHandler.call_args.args[0](et, et.getVoltageRatio())
        et_only = await manager.read_temperatures()
        assert et_only["timestamp"] == first["timestamp"]
        assert et_only["et"] == round(22.0 * 0.84 + 198.2 * 0.16, 1)
        assert et_only["ror_et"] > 0
        assert manager._et_ror_window[-1][0] == clock.now
        assert len(manager._ror_window) == 1

        clock.now += 0.5
        bt.setOnVoltageRatioChangeHandler.call_args.args[0](bt, bt.getVoltageRatio())
        bt_only = await manager.read_temperatures()
        assert bt_only["et"] == et_only["et"]
        assert bt_only["ror_et"] == et_only["ror_et"]
        assert len(manager._et_ror_window) == 2

        clock.now += 2.6
        missing = await manager.read_temperatures()
        assert missing["timestamp"] == bt_only["timestamp"]
        assert missing["et"] is None
        assert missing["ror_et"] == 0
        assert missing["stale"] is False

        clock.now += 0.1
        et.setOnVoltageRatioChangeHandler.call_args.args[0](et, et.getVoltageRatio())
        recovered = await manager.read_temperatures()
        assert recovered["timestamp"] == bt_only["timestamp"]
        assert recovered["et"] == 198.2
        assert recovered["ror_et"] == 0
    finally:
        await manager.disconnect()
