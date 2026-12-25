"""Tests for PhidgetAdapter read contract (H1).

핵심 계약: BT 읽기 실패는 예외로 전파돼야 manager의 stale/재연결 경로가 작동한다.
ET는 선택 채널이라 실패해도 -1.0 soft-fail로 로스팅을 계속한다.
"""
import asyncio
import threading
import time
import unittest.mock as mock

import pytest

from adapters.phidget import PhidgetAdapter


def _sensor(value: float | None = None, exc: Exception | None = None):
    s = mock.MagicMock()
    s._fc_sample_lock = threading.RLock()
    s._fc_last_sample_at = time.monotonic()
    s._fc_configuration_error = None
    s._fc_sensor_error = None
    if exc is not None:
        s.getTemperature.side_effect = exc
    else:
        s.getTemperature.return_value = value
    return s


class TestPhidgetRead:
    async def test_bt_failure_propagates(self):
        """BT getTemperature 예외는 삼키지 않고 read()로 전파돼야 한다."""
        adapter = PhidgetAdapter()
        adapter._sensor_bt = _sensor(exc=RuntimeError("EPHIDGET_NOTATTACHED"))
        adapter._sensor_et = _sensor(210.0)

        with pytest.raises(RuntimeError, match="EPHIDGET_NOTATTACHED"):
            await adapter.read()

    async def test_et_failure_soft_fails(self):
        """ET만 실패하면 BT는 정상값, ET는 -1.0으로 반환한다."""
        adapter = PhidgetAdapter()
        adapter._sensor_bt = _sensor(185.44)
        adapter._sensor_et = _sensor(exc=RuntimeError("EPHIDGET_NOTATTACHED"))

        reading = await adapter.read()
        assert reading.bt == 185.4
        assert reading.et == -1.0

    async def test_missing_et_channel_returns_sentinel(self):
        adapter = PhidgetAdapter(channel_et=None)
        adapter._sensor_bt = _sensor(180.0)
        adapter._sensor_et = None

        reading = await adapter.read()
        assert reading.bt == 180.0
        assert reading.et == -1.0

    async def test_heater_channel_is_none_not_zero(self):
        """열전대만 있는 장치는 화력 채널이 없다 — 0은 '측정 0'과 구분되지 않는다."""
        adapter = PhidgetAdapter()
        adapter._sensor_bt = _sensor(180.0)
        adapter._sensor_et = _sensor(210.0)

        reading = await adapter.read()
        assert reading.heater is None

    async def test_read_without_connect_raises(self):
        adapter = PhidgetAdapter()
        with pytest.raises(ConnectionError):
            await adapter.read()


class TestConnectCancellation:
    """openWaitForAttachment(5s)는 중단 불가 — 뒤늦은 완료를 사후 차단해야 한다 (#208)."""

    @pytest.fixture(autouse=True)
    def discovered_sensor(self, monkeypatch):
        monkeypatch.setattr(PhidgetAdapter, "_discover", lambda *_: {(89, 123, 0, 0)})
        monkeypatch.setattr(PhidgetAdapter, "_configure_sensor", lambda *_: None)

    async def test_late_attach_after_session_bump_is_discarded(self):
        adapter = PhidgetAdapter(channel_et=None)
        sensor = mock.MagicMock()

        def bump_session(_timeout):
            adapter._session += 1  # attach 대기 중 disconnect 상당

        sensor.openWaitForAttachment.side_effect = bump_session

        with mock.patch.object(PhidgetAdapter, "_make_sensor", return_value=sensor):
            with pytest.raises(ConnectionError, match="취소"):
                await adapter.connect()

        assert adapter._sensor_bt is None, "취소된 시도가 센서를 바인딩하면 안 된다"
        assert adapter.connected is False
        assert sensor.close.call_count == 1, "열린 핸들은 닫아야 한다 (누수 방지)"

    async def test_normal_connect_binds_sensors(self):
        adapter = PhidgetAdapter(channel_et=None)
        sensor = mock.MagicMock()

        with mock.patch.object(PhidgetAdapter, "_make_sensor", return_value=sensor):
            await adapter.connect()

        assert adapter._sensor_bt is sensor
        assert adapter.connected is True

    async def test_disconnect_bumps_session(self):
        adapter = PhidgetAdapter()
        before = adapter._session
        await adapter.disconnect()
        assert adapter._session == before + 1


def _identified_sensor(address, value=180.0):
    sensor = _sensor(value)
    sensor.getDeviceVersion.return_value = 200
    sensor.getMinDataInterval.return_value = 1
    for method, result in zip(("getDeviceID", "getDeviceSerialNumber", "getHubPort", "getChannel"), address):
        getattr(sensor, method).return_value = result
    return sensor


def _bridge_sensor(adapter, role="bt", ratio=0.05177844):
    sensor = _identified_sensor((24, 123, 0, adapter._roles[role]["channel"]))
    sensor.getMinDataInterval.return_value = 8
    sensor.getDeviceVersion.return_value = 100
    sensor.getVoltageRatio.return_value = ratio
    with mock.patch("Phidget22.Devices.VoltageRatioInput.VoltageRatioInput", return_value=sensor):
        adapter._make_sensor(role, PhidgetAdapter._address(sensor))
    sensor.setOnAttachHandler.call_args.args[0](sensor)
    sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, ratio)
    return sensor


@pytest.mark.parametrize("remote", [False, True])
def test_1046_detach_is_sensor_detached_only_on_a_local_link(remote):
    from hardware_diagnostics import SensorDetached

    adapter = PhidgetAdapter(device_type="1046", channel_et=None,
                             **({"server_host": "private-host"} if remote else {}))
    sensor = _bridge_sensor(adapter)
    sensor.setOnDetachHandler.call_args.args[0](sensor)
    with pytest.raises(ConnectionError, match="분리") as raised:
        PhidgetAdapter._bridge_ratio(sensor)
    # A network detach may be the link, not the operator unplugging the sensor.
    assert isinstance(raised.value, SensorDetached) is (not remote)


@pytest.mark.parametrize("remote", [False, True])
def test_diagnostic_detach_history_distinguishes_network_and_ignores_close(remote):
    adapter = PhidgetAdapter(channel_et=None, **({"server_host": "private-host"} if remote else {}))
    sensor = _identified_sensor((19, 123, 0, 0))
    with mock.patch("Phidget22.Devices.TemperatureSensor.TemperatureSensor", return_value=sensor):
        adapter._make_sensor("bt", PhidgetAdapter._address(sensor))
    attached = sensor.setOnAttachHandler.call_args.args[0]
    detached = sensor.setOnDetachHandler.call_args.args[0]
    attached(sensor)
    detached(sensor)
    history = adapter.diagnostic_history()
    assert [event["event"] for event in history] == ["attached", "detached"]
    assert all(event["link"] == ("remote" if remote else "local") for event in history)
    assert all(event["channel"] == "bt" for event in history)
    sensor.close.side_effect = lambda: detached(sensor)
    adapter._close_quietly(sensor)
    # age_ms keeps advancing between reads, so compare everything else.
    assert [{**event, "age_ms": 0} for event in adapter.diagnostic_history()] == [
        {**event, "age_ms": 0} for event in history
    ]
    adapter._session += 1
    sensor._fc_closing = False
    attached(sensor)
    assert len(adapter.diagnostic_history()) == 2


def test_optional_detach_handler_failure_does_not_prevent_opening():
    adapter = PhidgetAdapter(channel_et=None)
    sensor = _identified_sensor((19, 123, 0, 0))
    sensor.setOnDetachHandler.side_effect = RuntimeError("driver callback unavailable")
    with mock.patch("Phidget22.Devices.TemperatureSensor.TemperatureSensor", return_value=sensor):
        assert adapter._make_sensor("bt", PhidgetAdapter._address(sensor)) is sensor
    sensor.close.assert_not_called()


def test_diagnostic_marker_failure_never_skips_channel_close():
    closed = []
    class Channel:
        __slots__ = ()
        def close(self):
            closed.append(True)
    PhidgetAdapter._close_quietly(Channel())
    assert closed == [True]


class TestPhidgetBridgeEvents:
    @pytest.fixture
    def clock(self, monkeypatch):
        now = [100.0]
        monkeypatch.setattr("adapters.phidget.time.monotonic", lambda: now[0])
        return now

    async def test_repeated_poll_does_not_refresh_measurement_but_equal_events_do(self, clock):
        adapter = PhidgetAdapter(device_type="1046", channel_et=None, bt_data_interval=1000)
        sensor = adapter._sensor_bt = _bridge_sensor(adapter)
        first = await adapter.read()
        clock[0] += 1
        assert (await adapter.read()).timestamp == first.timestamp
        sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, 0.05177844)
        assert (await adapter.read()).timestamp == clock[0]
        clock[0] += 2.9
        assert (await adapter.read()).bt == 23.7
        clock[0] += 0.2
        with pytest.raises(ConnectionError, match="1046"):
            await adapter.read()
        sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, 0.05177844)
        assert (await adapter.read()).bt == 23.7

    async def test_stalled_et_degrades_and_recovers_without_stalling_bt(self, clock):
        adapter = PhidgetAdapter(et_device_type="1046")
        adapter._sensor_bt = _sensor(180.0)
        sensor = adapter._sensor_et = _bridge_sensor(adapter, "et")
        clock[0] += 3.1
        reading = await adapter.read()
        assert (reading.bt, reading.et, reading.timestamp) == (180.0, -1.0, clock[0])
        sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, 0.05177844)
        assert (await adapter.read()).et == 23.7

    async def test_reattach_needs_current_attach_event_and_detach_invalidates_cache(self, clock):
        adapter = PhidgetAdapter(device_type="1046", channel_et=None)
        sensor = adapter._sensor_bt = _bridge_sensor(adapter)
        sensor.setOnAttachHandler.call_args.args[0](sensor)
        with pytest.raises(ConnectionError):
            await adapter.read()
        sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, 0.05177844)
        assert (await adapter.read()).bt == 23.7
        sensor.setOnDetachHandler.call_args.args[0](sensor)
        sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, 0.05177844)
        with pytest.raises(ConnectionError):
            await adapter.read()

    async def test_sample_during_attach_configuration_cannot_validate_old_cache(self, clock):
        adapter = PhidgetAdapter(device_type="1046", channel_et=None)
        sensor = adapter._sensor_bt = _bridge_sensor(adapter)
        def configure(*_):
            sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, 0.05177844)
        with mock.patch.object(adapter, "_configure_sensor", side_effect=configure):
            sensor.setOnAttachHandler.call_args.args[0](sensor)
        with pytest.raises(ConnectionError):
            await adapter.read()
        sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, 0.05177844)
        assert (await adapter.read()).bt == 23.7

    async def test_calibration_finishes_only_after_sdk_validates_first_event(self, clock):
        class CalibrationPending(Exception):
            code = 13
        adapter = PhidgetAdapter(device_type="1046", channel_et=None)
        sensor = adapter._sensor_bt = _bridge_sensor(adapter)
        sensor.getVoltageRatio.side_effect = CalibrationPending()
        with pytest.raises(CalibrationPending):
            await adapter.read()
        sensor.setOnErrorHandler.call_args.args[0](sensor, 4112, "calibrating")
        assert sensor._fc_sensor_error is None
        sensor.getVoltageRatio.side_effect = None
        sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, 0.05177844)
        assert (await adapter.read()).bt == 23.7
        sensor.setOnErrorHandler.call_args.args[0](sensor, 4112, "invalid state")
        with pytest.raises(RuntimeError, match="invalid state"):
            await adapter.read()

    async def test_fault_followed_by_event_still_checks_sdk_invalid_value(self, clock):
        adapter = PhidgetAdapter(device_type="1046", channel_et=None)
        sensor = adapter._sensor_bt = _bridge_sensor(adapter)
        sensor.setOnErrorHandler.call_args.args[0](sensor, 4105, "saturation")
        sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, 0.05177844)
        sensor.getVoltageRatio.side_effect = RuntimeError("UNKNOWNVALHIGH")
        with pytest.raises(RuntimeError, match="UNKNOWNVALHIGH"):
            await adapter.read()


class TestPhidgetConfiguration:
    @pytest.mark.parametrize("params", [
        {"channel_bt": -1}, {"channel_bt": 4}, {"channel_bt": 1.5}, {"channel_bt": True},
        {"bt_device_type": "TMP1200", "channel_bt": 1},
        {"bt_device_type": "TMP1100", "channel_bt": 1},
        {"et_device_type": "TMP1202", "channel_et": 1},
        {"bt_device_type": "bad"}, {"bt_device_type": False},
        {"bt_serial_number": 0}, {"bt_serial_number": 2147483648}, {"bt_serial_number": True},
        {"bt_hub_port": -1}, {"bt_hub_port": 6}, {"bt_hub_port": 1.5},
        {"device_type": "1048", "bt_hub_port": 0},
        {"bt_thermocouple_type": "R"}, {"bt_thermocouple_type": False},
        {"bt_rtd_type": "PT500"}, {"bt_rtd_wire_setup": 1}, {"bt_rtd_wire_setup": "3"},
    ])
    def test_invalid_parameters_rejected_before_open(self, params):
        with pytest.raises(ValueError):
            PhidgetAdapter(**params)

    def test_legacy_defaults_and_role_override_and_disabled_et(self):
        legacy = PhidgetAdapter(serial_number=123)
        assert legacy._roles["bt"]["serial"] == 123
        assert legacy._roles["et"]["channel"] == 1
        assert legacy._roles["bt"]["thermocouple_type"] == "K"
        adapter = PhidgetAdapter(device_type="1048", serial_number=123, bt_serial_number=None,
                                 bt_device_type="TMP1202", channel_et=None, et_device_type="ignored")
        assert adapter._roles["bt"]["serial"] is None
        assert adapter._roles["bt"]["rtd_type"] == "PT1000_3850"
        assert adapter._roles["bt"]["rtd_wire_setup"] == 4
        assert "et" not in adapter._roles

    @pytest.mark.parametrize("tc,expected", [("K", 2), ("J", 1), ("E", 3), ("T", 4)])
    def test_thermocouple_configuration_and_addressing(self, tc, expected):
        adapter = PhidgetAdapter(channel_et=None, bt_thermocouple_type=tc)
        address = (89, 123, 4, 0)
        sensor = _identified_sensor(address)
        with mock.patch("Phidget22.Devices.TemperatureSensor.TemperatureSensor", return_value=sensor):
            assert adapter._make_sensor("bt", address) is sensor
        sensor.setDeviceSerialNumber.assert_called_once_with(123)
        sensor.setHubPort.assert_called_once_with(4)
        sensor.setChannel.assert_called_once_with(0)
        sensor.setIsRemote.assert_called_once_with(False)
        attached = sensor.setOnAttachHandler.call_args.args[0]
        attached(sensor)
        attached(sensor)  # USB auto-reattach must reapply probe settings.
        assert sensor.setThermocoupleType.call_args_list == [mock.call(expected), mock.call(expected)]
        sensor.setRTDType.assert_not_called()

    def test_tmp1100_is_a_single_thermocouple_input_on_a_hub_port(self):
        adapter = PhidgetAdapter(bt_device_type="TMP1100", channel_et=None, bt_hub_port=3, bt_thermocouple_type="J")
        assert adapter._resolve_addresses({(88, 123, 3, 0), (89, 123, 3, 0)}) == {"bt": (88, 123, 3, 0)}
        sensor = _identified_sensor((88, 123, 3, 0))
        adapter._configure_sensor(sensor, "bt", (88, 123, 3, 0))
        sensor.setThermocoupleType.assert_called_once_with(1)
        sensor.setRTDType.assert_not_called()

    @pytest.mark.parametrize("rtd,expected", [("PT100_3850", 1), ("PT1000_3850", 2),
                                             ("PT100_3920", 3), ("PT1000_3920", 4)])
    @pytest.mark.parametrize("wire,expected_wire", [(2, 1), (3, 2), (4, 3)])
    def test_rtd_type_and_wire_sdk_enum_mapping(self, rtd, expected, wire, expected_wire):
        adapter = PhidgetAdapter(device_type="TMP1202", channel_et=None,
                                 bt_rtd_type=rtd, bt_rtd_wire_setup=wire)
        address = (158, 123, 2, 0)
        sensor = _identified_sensor(address)
        adapter._configure_sensor(sensor, "bt", address)
        sensor.setRTDType.assert_called_once_with(expected)
        sensor.setRTDWireSetup.assert_called_once_with(expected_wire)
        sensor.setThermocoupleType.assert_not_called()

    def test_resolves_model_and_independent_addresses_and_rejects_ambiguity(self):
        available = {(26, 11, 0, 0), (89, 123, 0, 0), (89, 123, 0, 1), (90, 123, 2, 0)}
        adapter = PhidgetAdapter(et_device_type="TMP1200", channel_et=0, et_hub_port=2)
        assert adapter._resolve_addresses(available) == {"bt": (89, 123, 0, 0), "et": (90, 123, 2, 0)}
        with pytest.raises(ConnectionError, match="여러"):
            adapter._resolve_addresses(available | {(89, 456, 0, 0)})
        with pytest.raises(ConnectionError, match="찾을"):
            adapter._resolve_addresses({(26, 11, 0, 0)})

    def test_same_physical_channel_rejected(self):
        with pytest.raises(ValueError, match="서로 다른"):
            PhidgetAdapter(channel_et=0)._resolve_addresses({(89, 123, 0, 0)})

    def test_cached_identity_does_not_switch_after_disconnect(self):
        adapter = PhidgetAdapter(channel_et=None)
        adapter._addresses = adapter._resolve_addresses({(89, 123, 2, 0)})
        assert adapter._resolve_addresses({(89, 999, 2, 0)}) == {"bt": (89, 123, 2, 0)}

    def test_post_open_model_mismatch_rejected_before_configuration(self):
        adapter = PhidgetAdapter(channel_et=None)
        sensor = _identified_sensor((26, 123, 0, 0))
        with pytest.raises(ConnectionError, match="다릅니다"):
            adapter._configure_sensor(sensor, "bt", (89, 123, 0, 0))
        sensor.setThermocoupleType.assert_not_called()

    async def test_reattach_configuration_failure_invalidates_bt(self):
        adapter = PhidgetAdapter(channel_et=None)
        address = (89, 123, 2, 0)
        sensor = _identified_sensor(address)
        with mock.patch("Phidget22.Devices.TemperatureSensor.TemperatureSensor", return_value=sensor):
            adapter._sensor_bt = adapter._make_sensor("bt", address)
        sensor.setThermocoupleType.side_effect = RuntimeError("probe configuration")
        sensor.setOnAttachHandler.call_args.args[0](sensor)
        with pytest.raises(RuntimeError, match="probe configuration"):
            await adapter.read()

    @pytest.mark.parametrize("failing_role", ["bt", "et"])
    async def test_attach_failure_closes_every_created_handle(self, failing_role):
        addresses = [(89, 123, 0, 0), (89, 123, 0, 1)]
        sensors = [_identified_sensor(address) for address in addresses]
        sensors[0 if failing_role == "bt" else 1].openWaitForAttachment.side_effect = RuntimeError("attach failed")
        adapter = PhidgetAdapter()
        with mock.patch.object(adapter, "_discover", return_value=set(addresses)), \
             mock.patch.object(adapter, "_make_sensor", side_effect=sensors):
            with pytest.raises(RuntimeError, match="attach failed"):
                await adapter.connect()
        sensors[0].close.assert_called_once()
        assert sensors[1].close.call_count == (1 if failing_role == "et" else 0)
        assert not adapter.connected
        assert adapter._sensor_bt is None

    async def test_configuration_failure_closes_handles(self):
        address = (89, 123, 0, 0)
        sensor = _identified_sensor(address)
        sensor.setThermocoupleType.side_effect = RuntimeError("bad probe")
        adapter = PhidgetAdapter(channel_et=None)
        sensor.openWaitForAttachment.side_effect = lambda _: sensor.setOnAttachHandler.call_args.args[0](sensor)
        with mock.patch.object(adapter, "_discover", return_value={address}), \
             mock.patch("Phidget22.Devices.TemperatureSensor.TemperatureSensor", return_value=sensor):
            with pytest.raises(RuntimeError, match="bad probe"):
                await adapter.connect()
        sensor.close.assert_called_once()

    async def test_non_bridge_configures_before_read_even_without_attach_callback(self):
        address = (89, 123, 0, 0)
        sensor = _identified_sensor(address)
        adapter = PhidgetAdapter(channel_et=None)
        with mock.patch.object(adapter, "_discover", return_value={address}), \
             mock.patch.object(adapter, "_make_sensor", return_value=sensor):
            await adapter.connect()
        sensor.setThermocoupleType.assert_called_once_with(2)
        assert (await adapter.read()).bt == 180.0

    async def test_bridge_connect_keeps_attach_configuration_without_restarting_calibration(self):
        adapter = PhidgetAdapter(device_type="1046", channel_et=None)
        sensor = _bridge_sensor(adapter)
        sensor.setBridgeGain.reset_mock()
        sensor.openWaitForAttachment.side_effect = lambda _: (
            sensor.setOnAttachHandler.call_args.args[0](sensor),
            sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, 0.05177844),
        )
        with mock.patch.object(adapter, "_discover", return_value={(24, 123, 0, 0)}), \
             mock.patch.object(adapter, "_make_sensor", return_value=sensor):
            await adapter.connect()
        sensor.setBridgeGain.assert_called_once()
        assert (await adapter.read()).bt == 23.7

    async def test_cancelled_await_closes_late_attach(self):
        address = (89, 123, 0, 0)
        sensor = _identified_sensor(address)
        started, released, closed = threading.Event(), threading.Event(), threading.Event()
        sensor.openWaitForAttachment.side_effect = lambda _: (started.set(), released.wait(2))
        sensor.close.side_effect = closed.set
        adapter = PhidgetAdapter(channel_et=None)
        with mock.patch.object(adapter, "_discover", return_value={address}), \
             mock.patch.object(adapter, "_make_sensor", return_value=sensor):
            task = asyncio.create_task(adapter.connect())
            assert await asyncio.to_thread(started.wait, 2)
            task.cancel()
            with pytest.raises(asyncio.CancelledError):
                await task
            released.set()
            assert await asyncio.to_thread(closed.wait, 2)
        assert not adapter.connected
        assert adapter._sensor_bt is None

    def test_first_conversion_unknown_value_retries_only_until_ready(self):
        class UnknownValue(Exception):
            code = 51
        sensor = _sensor(180.0)
        sensor.getTemperature.side_effect = [UnknownValue(), 180.0]
        cancel = mock.Mock()
        cancel.is_set.return_value = False
        PhidgetAdapter._wait_for_temperature(sensor, cancel)
        assert sensor.getTemperature.call_count == 2
        cancel.wait.assert_called_once_with(0.05)
        sensor.getTemperature.side_effect = RuntimeError("not attached")
        with pytest.raises(RuntimeError, match="not attached"):
            PhidgetAdapter._wait_for_temperature(sensor, cancel)


class TestPhidgetDiscovery:
    @staticmethod
    def channel(address, *, temperature=True, remote=False):
        sensor = _identified_sensor(address)
        sensor.getChannelClass.return_value = 28 if temperature else 1
        sensor.getIsRemote.return_value = remote
        return sensor

    def test_discovers_all_local_channels_and_handles_detach(self):
        from Phidget22.ChannelClass import ChannelClass
        channels = [self.channel((89, 123, 0, 0)), self.channel((89, 456, 1, 0)),
                    self.channel((89, 999, 0, 0), remote=True), self.channel((89, 888, 0, 0), temperature=False)]
        for channel in channels[:3]:
            channel.getChannelClass.return_value = ChannelClass.PHIDCHCLASS_TEMPERATURESENSOR
        manager = mock.Mock()
        def opened():
            for channel in channels:
                manager.setOnAttachHandler.call_args.args[0](manager, channel)
            manager.setOnDetachHandler.call_args.args[0](manager, channels[1])
        manager.open.side_effect = opened
        cancel = mock.Mock()
        cancel.wait.return_value = False
        with mock.patch("Phidget22.Devices.Manager.Manager", return_value=manager):
            addresses = PhidgetAdapter()._discover(cancel)
        assert addresses == {(89, 123, 0, 0)}
        cancel.wait.assert_called_once_with(PhidgetAdapter._DISCOVERY_SECONDS)
        manager.close.assert_called_once()

    def test_discovery_closes_manager_on_cancellation_and_open_failure(self):
        manager = mock.Mock()
        cancel = threading.Event()
        cancel.set()
        with mock.patch("Phidget22.Devices.Manager.Manager", return_value=manager):
            with pytest.raises(ConnectionError, match="취소"):
                PhidgetAdapter()._discover(cancel)
        manager.close.assert_called_once()
        manager.reset_mock()
        manager.open.side_effect = RuntimeError("native failure")
        with mock.patch("Phidget22.Devices.Manager.Manager", return_value=manager):
            with pytest.raises(RuntimeError, match="native failure"):
                PhidgetAdapter()._discover(cancel)
        manager.close.assert_called_once()


class TestPhidgetBridge:
    @pytest.mark.parametrize("params", [
        {"bt_rtd_type": "PT1000_3920"}, {"bt_rtd_type": "PT100_3920"},
        {"bt_hub_port": 0}, {"bt_bridge_type": "raw"}, {"bt_bridge_type": False},
        {"bt_bridge_polarity": "auto"}, {"bt_bridge_polarity": False},
        {"bt_bridge_gain": 2}, {"bt_bridge_gain": True}, {"bt_bridge_gain": "8"},
        {"bt_data_interval": 0}, {"bt_data_interval": 1001}, {"bt_data_interval": True},
    ])
    def test_invalid_bridge_configuration_rejected(self, params):
        with pytest.raises(ValueError):
            PhidgetAdapter(device_type="1046", channel_et=None, **params)

    @pytest.mark.parametrize("role", ["bt", "et"])
    @pytest.mark.parametrize("probe", [{}, {"rtd_type": None}, {"rtd_type": "PT100_3850"}])
    def test_bridge_defaults_to_supported_pt100_without_changing_other_role(self, role, probe):
        params = {f"{role}_device_type": "1046", **{f"{role}_{key}": value for key, value in probe.items()}}
        adapter = PhidgetAdapter(**params)
        assert adapter._roles[role]["rtd_type"] == "PT100_3850"
        other = "et" if role == "bt" else "bt"
        assert adapter._roles[other]["rtd_type"] == "PT1000_3850"
        explicit = PhidgetAdapter(**{**params, f"{role}_rtd_type": "PT1000_3850"})
        assert explicit._roles[role]["rtd_type"] == "PT1000_3850"
        assert explicit._roles[other]["rtd_type"] == "PT1000_3850"

    @pytest.mark.parametrize("circuit,rtd,gain", [
        ("divider", "PT100_3850", 8), ("wheatstone", "PT100_3850", 1),
        ("divider", "PT1000_3850", 1), ("wheatstone", "PT1000_3850", 1),
    ])
    @pytest.mark.parametrize("minimum_interval", [1, 8])
    def test_bridge_class_configuration_and_reattach(self, circuit, rtd, gain, minimum_interval):
        from Phidget22.BridgeGain import BridgeGain

        adapter = PhidgetAdapter(device_type="1046", channel_et=None, bt_bridge_type=circuit,
                                 bt_rtd_type=rtd, bt_data_interval=1)
        address = (24, 123, 0, 2)
        sensor = _identified_sensor(address)
        sensor.getMinDataInterval.return_value = minimum_interval
        with mock.patch("Phidget22.Devices.VoltageRatioInput.VoltageRatioInput", return_value=sensor), \
             mock.patch("Phidget22.Devices.TemperatureSensor.TemperatureSensor") as temperature:
            assert adapter._make_sensor("bt", address) is sensor
        temperature.assert_not_called()
        sensor.setDeviceSerialNumber.assert_called_once_with(123)
        sensor.setChannel.assert_called_once_with(2)
        sensor.setIsLocal.assert_called_once_with(True)
        sensor.setIsRemote.assert_called_once_with(False)
        sensor.setHubPort.assert_not_called()
        attached = sensor.setOnAttachHandler.call_args.args[0]
        attached(sensor)
        attached(sensor)
        assert sensor.setBridgeGain.call_args_list == [mock.call(getattr(BridgeGain, f"BRIDGE_GAIN_{gain}"))] * 2
        assert sensor.setDataInterval.call_args_list == [mock.call(minimum_interval)] * 2
        assert sensor.setBridgeEnabled.call_args_list == [mock.call(True)] * 2
        assert sensor.setVoltageRatioChangeTrigger.call_args_list == [mock.call(0)] * 2
        sensor.setRTDType.assert_not_called()
        sensor.setThermocoupleType.assert_not_called()

    # IEC 60751 PT100: 109.2117, 110.7472 and 175.856 ohms (175.856 ohms is 200.0°C in the standard table).
    @pytest.mark.parametrize("circuit,ratio,expected", [
        ("divider", 0.05177844, 23.7),
        ("wheatstone", 0.4002949, 27.6),
        ("divider", 0.080821525, 200.0),
        ("wheatstone", 0.350444272, 200.0),
    ])
    @pytest.mark.parametrize("polarity", [-1, 1])
    async def test_pt100_iec_values_and_inverted_wiring(self, circuit, ratio, expected, polarity):
        adapter = PhidgetAdapter(device_type="1046", channel_et=None, bt_bridge_type=circuit)
        sensor = _sensor()
        sensor.getVoltageRatio.return_value = ratio * polarity
        adapter._sensor_bt = sensor
        reading = await adapter.read()
        assert reading.bt == expected
        assert reading.et == -1.0
        sensor.getTemperature.assert_not_called()

    # Independent IEC 60751 resistance fixtures: 602.5584, 1000, 1097.3465625, 1758.56 ohms.
    @pytest.mark.parametrize("circuit,ratio,expected", [
        ("divider", 0.231525409766021, -100.0),
        ("divider", 0.3333333333333333, 0.0),
        ("divider", 0.3542860123519032, 25.0),
        ("divider", 0.4678813162487761, 200.0),
        ("wheatstone", -0.12400222044950125, -100.0),
        ("wheatstone", 0.0, 0.0),
        ("wheatstone", 0.02320707608378384, 25.0),
        ("wheatstone", 0.13749202482454614, 200.0),
    ])
    @pytest.mark.parametrize("role", ["bt", "et"])
    @pytest.mark.parametrize("polarity", ["normal", "reversed"])
    async def test_pt1000_iec_fixtures_preserve_zero_and_signed_wheatstone(self, circuit, ratio, expected, role, polarity):
        adapter = PhidgetAdapter(device_type="1046", **{
            f"{role}_rtd_type": "PT1000_3850", f"{role}_bridge_type": circuit,
            f"{role}_bridge_polarity": polarity,
        })
        adapter._sensor_bt, adapter._sensor_et = _sensor(), _sensor()
        other = "et" if role == "bt" else "bt"
        getattr(adapter, f"_sensor_{other}").getVoltageRatio.return_value = 0.080821525
        getattr(adapter, f"_sensor_{role}").getVoltageRatio.return_value = ratio * (-1 if polarity == "reversed" else 1)
        reading = await adapter.read()
        assert getattr(reading, role) == expected
        assert getattr(reading, other) == 200.0

    @pytest.mark.parametrize("circuit", ["divider", "wheatstone"])
    @pytest.mark.parametrize("resistance,expected", [(185.2008, -200.0), (3904.81125, 850.0)])
    def test_pt1000_accepts_iec_endpoints_after_bridge_roundoff(self, circuit, resistance, expected):
        adapter = PhidgetAdapter(device_type="1046", channel_et=None, bt_rtd_type="PT1000_3850",
                                 bt_bridge_type=circuit)
        sensor = _sensor()
        sensor.getVoltageRatio.return_value = (resistance / (2000 + resistance) if circuit == "divider"
                                              else (resistance - 1000) / (2 * (1000 + resistance)))
        assert adapter._temperature(sensor, "bt") == expected

    @pytest.mark.parametrize("circuit,ratio", [
        ("divider", float("nan")), ("divider", float("inf")), ("divider", 0),
        ("divider", 1), ("divider", 0.01), ("divider", 0.9),
        ("wheatstone", float("nan")), ("wheatstone", float("inf")),
        ("wheatstone", -0.5), ("wheatstone", 0.5), ("wheatstone", -0.4), ("wheatstone", 0.4),
    ])
    async def test_impossible_pt1000_bridge_values_propagate(self, circuit, ratio):
        adapter = PhidgetAdapter(device_type="1046", channel_et=None, bt_rtd_type="PT1000_3850",
                                 bt_bridge_type=circuit)
        adapter._sensor_bt = _sensor()
        adapter._sensor_bt.getVoltageRatio.return_value = ratio
        with pytest.raises(ValueError, match="1046"):
            await adapter.read()

    @pytest.mark.parametrize("circuit,ratio", [
        ("divider", float("nan")), ("divider", float("inf")), ("divider", 0),
        ("divider", 1), ("divider", 0.9), ("divider", 0.2),
        ("wheatstone", 0), ("wheatstone", 0.5), ("wheatstone", 1),
    ])
    async def test_impossible_bridge_values_propagate(self, circuit, ratio):
        adapter = PhidgetAdapter(device_type="1046", channel_et=None, bt_bridge_type=circuit)
        adapter._sensor_bt = _sensor()
        adapter._sensor_bt.getVoltageRatio.return_value = ratio
        with pytest.raises(ValueError, match="1046"):
            await adapter.read()

    @pytest.mark.parametrize("rtd,ratio,expected", [
        ("PT100_3850", 0.05177844, 23.7), ("PT1000_3850", 0.3542860123519032, 25.0),
    ])
    async def test_bridge_sdk_fault_blocks_stale_poll_until_fresh_sample(self, rtd, ratio, expected):
        adapter = PhidgetAdapter(bt_device_type="1046", bt_rtd_type=rtd, channel_et=0, et_device_type="TMP1200")
        address = (24, 123, 0, 0)
        sensor = _identified_sensor(address)
        sensor.getVoltageRatio.return_value = ratio
        with mock.patch("Phidget22.Devices.VoltageRatioInput.VoltageRatioInput", return_value=sensor):
            adapter._sensor_bt = adapter._make_sensor("bt", address)
        adapter._sensor_et = _sensor(180.0)
        sensor.setOnAttachHandler.call_args.args[0](sensor)
        sensor.setOnErrorHandler.call_args.args[0](sensor, 4112, "calibrating")
        with pytest.raises(ConnectionError):
            await adapter.read()
        sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, ratio)
        assert (await adapter.read()).bt == expected
        sensor.setOnErrorHandler.call_args.args[0](sensor, 4105, "saturation")
        with pytest.raises(RuntimeError, match="saturation"):
            await adapter.read()
        sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, ratio)
        assert (await adapter.read()).bt == expected
        adapter._sensor_bt = _sensor(180.0)
        adapter._roles["bt"]["model"] = "TMP1101"
        adapter._roles["et"]["model"] = "1046"
        adapter._sensor_et = sensor
        sensor.getVoltageRatio.side_effect = RuntimeError("disconnected")
        assert (await adapter.read()).et == -1.0

    @pytest.mark.parametrize("code", [13, 51])
    def test_calibration_getter_errors_retry_only_after_an_event(self, code):
        class CalibrationPending(Exception):
            pass
        pending = CalibrationPending()
        pending.code = code
        sensor = _sensor()
        sensor._fc_last_sample_at = 0.0
        sensor.getVoltageRatio.side_effect = [pending, pending, 0.05177844]
        cancel = mock.Mock()
        cancel.is_set.return_value = False
        now = [0.0]
        cancel.wait.side_effect = lambda _: now.__setitem__(0, now[0] + 1)
        with mock.patch("adapters.phidget.time.monotonic", side_effect=lambda: now[0]):
            PhidgetAdapter._wait_for_temperature(sensor, cancel, bridge=True)
        assert sensor.getVoltageRatio.call_count == 3

    def test_revision_one_waits_five_seconds_for_first_event_despite_cached_getter(self):
        adapter = PhidgetAdapter(device_type="1046", channel_et=None)
        sensor = _bridge_sensor(adapter)
        sensor.setOnAttachHandler.call_args.args[0](sensor)
        sensor.getVoltageRatio.reset_mock()
        now = [0.0]
        cancel = mock.Mock()
        cancel.is_set.return_value = False
        def wait(_):
            now[0] += 1
            if now[0] == 3:
                sensor.setOnVoltageRatioChangeHandler.call_args.args[0](sensor, 0.05177844)
        cancel.wait.side_effect = wait
        with mock.patch("adapters.phidget.time.monotonic", side_effect=lambda: now[0]):
            PhidgetAdapter._wait_for_temperature(sensor, cancel, bridge=True)
        assert now[0] == 3
        sensor.getVoltageRatio.assert_called_once()
        sensor.setOnAttachHandler.call_args.args[0](sensor)
        sensor.getVoltageRatio.reset_mock()
        now[0] = 0
        cancel.wait.side_effect = lambda _: now.__setitem__(0, now[0] + 1)
        with mock.patch("adapters.phidget.time.monotonic", side_effect=lambda: now[0]):
            with pytest.raises(ConnectionError):
                PhidgetAdapter._wait_for_temperature(sensor, cancel, bridge=True)
        assert now[0] == 5
        sensor.getVoltageRatio.assert_not_called()

    async def test_mixed_local_discovery_and_reconnect_preserves_bridge_identity(self):
        from Phidget22.ChannelClass import ChannelClass

        bridge = TestPhidgetDiscovery.channel((24, 123, 0, 2))
        bridge.getChannelClass.return_value = ChannelClass.PHIDCHCLASS_VOLTAGERATIOINPUT
        unrelated = TestPhidgetDiscovery.channel((99, 789, 0, 2))
        unrelated.getChannelClass.return_value = ChannelClass.PHIDCHCLASS_VOLTAGERATIOINPUT
        remote = TestPhidgetDiscovery.channel((24, 456, 0, 2), remote=True)
        remote.getChannelClass.return_value = ChannelClass.PHIDCHCLASS_VOLTAGERATIOINPUT
        manager = mock.Mock()
        manager.open.side_effect = lambda: [manager.setOnAttachHandler.call_args.args[0](manager, channel)
                                           for channel in (bridge, remote, unrelated)]
        cancel = mock.Mock()
        cancel.wait.return_value = False
        adapter = PhidgetAdapter(device_type="1046", channel_bt=2, channel_et=None)
        with mock.patch("Phidget22.Devices.Manager.Manager", return_value=manager):
            addresses = adapter._discover(cancel)
        assert addresses == {(24, 123, 0, 2)}
        sensor = _identified_sensor((24, 123, 0, 2))
        sensor.getMinDataInterval.return_value = 8
        sensor.getVoltageRatio.return_value = 0.05177844
        with mock.patch.object(adapter, "_discover", return_value=addresses), \
             mock.patch.object(adapter, "_make_sensor", return_value=sensor):
            await adapter.connect()
            assert (await adapter.read()).bt == 23.7
            await adapter.disconnect()
        assert adapter._resolve_addresses({(24, 999, 0, 2)}) == {"bt": (24, 123, 0, 2)}


class TestPhidgetNetworkServer:
    """Wi-Fi/Ethernet VINT hubs and Phidget Network Server: channels are remote, not USB."""

    @pytest.mark.parametrize("params", [
        {"server_host": "hub local"}, {"server_host": 5}, {"server_host": "a" * 254},
        {"server_host": "hub.local", "server_port": 0}, {"server_host": "hub.local", "server_port": 65536},
        {"server_host": "hub.local", "server_port": "5661"},
    ])
    def test_invalid_server_rejected_before_open(self, params):
        with pytest.raises(ValueError):
            PhidgetAdapter(**params)

    def test_blank_host_stays_local_and_port_defaults(self):
        assert PhidgetAdapter(server_host="  ")._server is None
        assert PhidgetAdapter(server_host=" 192.168.0.40 ")._server == ("192.168.0.40", 5661)

    def test_remote_sensor_opens_on_the_registered_server(self):
        adapter = PhidgetAdapter(channel_et=None, server_host="hub.local")
        address = (89, 123, 2, 0)
        sensor = _identified_sensor(address)
        with mock.patch("Phidget22.Devices.TemperatureSensor.TemperatureSensor", return_value=sensor):
            adapter._make_sensor("bt", address)
        sensor.setIsLocal.assert_called_once_with(False)
        sensor.setIsRemote.assert_called_once_with(True)
        sensor.setServerName.assert_called_once_with("first-crack-phidget")

    def test_remote_discovery_keeps_only_remote_channels_and_waits_longer(self):
        from Phidget22.ChannelClass import ChannelClass
        channels = [TestPhidgetDiscovery.channel((89, 123, 0, 0)),
                    TestPhidgetDiscovery.channel((89, 999, 0, 0), remote=True)]
        for channel in channels:
            channel.getChannelClass.return_value = ChannelClass.PHIDCHCLASS_TEMPERATURESENSOR
        manager = mock.Mock()
        manager.open.side_effect = lambda: [manager.setOnAttachHandler.call_args.args[0](manager, c) for c in channels]
        cancel = mock.Mock()
        cancel.wait.return_value = False
        with mock.patch("Phidget22.Devices.Manager.Manager", return_value=manager):
            addresses = PhidgetAdapter(server_host="hub.local")._discover(cancel)
        assert addresses == {(89, 999, 0, 0)}
        cancel.wait.assert_called_once_with(PhidgetAdapter._REMOTE_DISCOVERY_SECONDS)

    async def test_connect_registers_server_and_disconnect_removes_it(self):
        adapter = PhidgetAdapter(channel_et=None, server_host="hub.local", server_port=5662)
        address = (89, 123, 0, 0)
        with mock.patch("Phidget22.Net.Net") as net, \
             mock.patch.object(adapter, "_discover", return_value={address}), \
             mock.patch.object(adapter, "_make_sensor", return_value=_identified_sensor(address)):
            await adapter.connect()
            net.addServer.assert_called_once_with("first-crack-phidget", "hub.local", 5662, "", 0)
            net.removeServer.reset_mock()
            await adapter.disconnect()
            net.removeServer.assert_called_once_with("first-crack-phidget")

    async def test_failed_connect_unregisters_but_stale_attempt_does_not(self):
        adapter = PhidgetAdapter(channel_et=None, server_host="hub.local")
        with mock.patch("Phidget22.Net.Net") as net, \
             mock.patch.object(adapter, "_discover", return_value=set()):
            with pytest.raises(ConnectionError, match="hub.local:5661"):
                await adapter.connect()
            assert net.removeServer.call_count == 2  # stale cleanup before add, then failure cleanup

        def bump_session(_cancel):
            adapter._session += 1  # a newer session took over while this one discovered
            return set()

        with mock.patch("Phidget22.Net.Net") as net, \
             mock.patch.object(adapter, "_discover", side_effect=bump_session):
            with pytest.raises(ConnectionError):
                await adapter.connect()
            assert net.removeServer.call_count == 1  # only the pre-add cleanup

    def test_local_adapter_never_touches_net(self):
        with mock.patch("Phidget22.Net.Net") as net:
            adapter = PhidgetAdapter()
            adapter._add_server()
            adapter._remove_server()
        net.addServer.assert_not_called()
        net.removeServer.assert_not_called()
