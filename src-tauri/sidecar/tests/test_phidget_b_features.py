"""Phidget 1051 and optional analog inputs (analog_channels).

No hardware: Phidget22 channel classes are replaced with mocks, as in test_phidget_adapter.py.
"""
import threading
import time
import unittest.mock as mock

import pytest
from Phidget22.ThermocoupleType import ThermocoupleType
from Phidget22.VoltageRatioSensorType import VoltageRatioSensorType
from Phidget22.VoltageSensorType import VoltageSensorType

from adapters.phidget import (
    PhidgetAdapter,
    current_percent,
    diedrich_air,
    diedrich_gas,
    pressure_pa,
    pressure_percent,
)

PHIDID_1051 = 28


def _sensor(value=None, exc=None, address=(PHIDID_1051, 555, 0, 0)):
    s = mock.MagicMock()
    s._fc_sample_lock = threading.RLock()
    s._fc_last_sample_at = time.monotonic()
    s._fc_configuration_error = None
    s._fc_sensor_error = None
    if exc is not None:
        s.getTemperature.side_effect = exc
    else:
        s.getTemperature.return_value = value
    for method, result in zip(("getDeviceID", "getDeviceSerialNumber", "getHubPort", "getChannel"), address):
        getattr(s, method).return_value = result
    return s


def _handle(sensor_value=None, ratio=None, exc=None):
    h = mock.MagicMock()
    h._fc_configuration_error = None
    if exc is not None:
        h.getSensorValue.side_effect = exc
        h.getVoltageRatio.side_effect = exc
    h.getSensorValue.return_value = sensor_value
    h.getVoltageRatio.return_value = ratio
    return h


class TestPhidget1051:
    def test_tc_channel_only_and_no_hub_port(self):
        PhidgetAdapter(device_type="1051", channel_et=None)
        with pytest.raises(ValueError, match="0–0"):
            PhidgetAdapter(device_type="1051", channel_bt=1, channel_et=None)
        with pytest.raises(ValueError, match="hub port"):
            PhidgetAdapter(device_type="1051", channel_et=None, bt_hub_port=0)

    def test_opens_temperature_sensor_by_serial_without_hub_port_and_sets_tc_type(self):
        adapter = PhidgetAdapter(device_type="1051", channel_et=None, bt_thermocouple_type="J")
        sensor = _sensor(address=(PHIDID_1051, 555, 0, 0))
        with mock.patch("Phidget22.Devices.TemperatureSensor.TemperatureSensor", return_value=sensor):
            adapter._make_sensor("bt", (PHIDID_1051, 555, 0, 0))
        sensor.setDeviceSerialNumber.assert_called_once_with(555)
        sensor.setChannel.assert_called_once_with(0)
        sensor.setHubPort.assert_not_called()
        adapter._configure_sensor(sensor, "bt", (PHIDID_1051, 555, 0, 0))
        sensor.setThermocoupleType.assert_called_once_with(ThermocoupleType.THERMOCOUPLE_TYPE_J)

    async def test_connect_picks_tc_channel_not_ambient_chip_and_reads(self, monkeypatch):
        # The board's ambient chip is TemperatureSensor channel 1; BT must bind channel 0.
        monkeypatch.setattr(PhidgetAdapter, "_discover",
                            lambda *_: {(PHIDID_1051, 555, 0, 0), (PHIDID_1051, 555, 0, 1)})
        adapter = PhidgetAdapter(device_type="1051", channel_et=None)
        sensor = _sensor(201.26, address=(PHIDID_1051, 555, 0, 0))
        with mock.patch("Phidget22.Devices.TemperatureSensor.TemperatureSensor", return_value=sensor):
            await adapter.connect()
        assert adapter._addresses == {"bt": (PHIDID_1051, 555, 0, 0)}
        sensor.setThermocoupleType.assert_called_with(ThermocoupleType.THERMOCOUPLE_TYPE_K)
        reading = await adapter.read()
        assert (reading.bt, reading.et, reading.heater, reading.extra_readings) == (201.3, -1.0, None, [])


class TestConversions:
    def test_current_4_20(self):
        assert current_percent(4.0) == 0.0
        assert current_percent(20.0) == 100.0
        assert current_percent(12.0) == 50.0
        # Cropster does not clamp: below 4 mA reads negative.
        assert current_percent(3.9) == -1.0
        assert current_percent(10.0, 0.0, 20.0) == 50.0
        # Same as the research-doc raw form (v × 0.02222 − 4) × 6.25 at v = 450 (10 mA): 37.5 → 38 (half even).
        assert current_percent(10.0) == 38.0

    def test_pressure_pa_and_valid_window(self):
        assert pressure_pa(0.5123) == 512.0
        assert pressure_pa(-0.25) == -250.0
        assert pressure_pa(49.999) == 49999.0
        assert pressure_pa(50.0) is None
        assert pressure_pa(-25.0) is None

    def test_pressure_percent(self):
        assert pressure_percent(1.0) == 50.0
        assert pressure_percent(0.0) == 0.0
        assert pressure_percent(2.0) == 100.0
        assert pressure_percent(0.2, 100.0, 300.0) == 50.0

    @pytest.mark.parametrize("choice, full", [("WC6", 0.366), ("WC7", 0.386), ("WC11", 0.506)])
    def test_diedrich_gas_wc(self, choice, full):
        assert diedrich_gas(0.196, choice) == 0.0
        assert diedrich_gas(full, choice) == 100.0

    def test_diedrich_gas_edges(self):
        assert diedrich_gas(0.95, "VOLTAGE_DIVIDER") == 100.0
        assert diedrich_gas(0.0, "VOLTAGE_DIVIDER") == 0.0
        assert diedrich_gas(0.475, "VOLTAGE_DIVIDER") == 50.0
        # Not clamped: under the 196 offset the WC scales read negative.
        assert diedrich_gas(0.1, "WC6") == -56.0

    def test_diedrich_air_states(self):
        assert diedrich_air(0.6, 0.1) == 100.0
        assert diedrich_air(0.1, 0.1) == 50.0
        assert diedrich_air(0.1, 0.6) == 0.0
        assert diedrich_air(0.6, 0.6) is None
        # "> 500 of 1000": exactly 500 is off, 501 is on.
        assert diedrich_air(0.5, 0.1) == 50.0
        assert diedrich_air(0.5006, 0.1) == 100.0


class TestAnalogChannelParams:
    @pytest.mark.parametrize("item, message", [
        ({"kind": "current_4_20", "channel": 0}, "role과 id"),
        ({"kind": "current_4_20", "channel": 0, "role": "heater", "id": "x"}, "role과 id"),
        ({"kind": "voltage", "channel": 0, "role": "heater"}, "종류"),
        ({"kind": "current_4_20", "role": "heater"}, "입력 채널"),
        ({"kind": "current_4_20", "role": "heater", "channel": 1, "hub_port": 2}, "0–0"),
        ({"kind": "current_4_20", "role": "heater", "channel": 0, "min_current": 20, "max_current": 4}, "최소값"),
        ({"kind": "pressure_pa", "role": "fan", "channel": 0}, "1136"),
        ({"kind": "diedrich_gas", "role": "heater"}, "gas_pressure"),
        ({"kind": "diedrich_air", "role": "fan", "hub_port": 0}, "hub port"),
        ({"kind": "pressure_pa", "id": "bt", "channel": 0, "sensor": "1136"}, "id"),
    ])
    def test_invalid(self, item, message):
        with pytest.raises(ValueError, match=message):
            PhidgetAdapter(analog_channels=[item])

    def test_duplicate_role_rejected(self):
        item = {"kind": "current_4_20", "role": "heater", "channel": 0}
        with pytest.raises(ValueError, match="중복"):
            PhidgetAdapter(analog_channels=[item, {**item, "channel": 1}])

    def test_defaults(self):
        adapter = PhidgetAdapter(analog_channels=[
            {"kind": "diedrich_gas", "role": "heater", "gas_pressure": "WC7"},
            {"kind": "diedrich_air", "role": "fan"},
            {"kind": "current_4_20", "id": "gas_valve", "label": "Gas valve", "hub_port": 3},
            {"kind": "pressure_percent", "id": "airflow", "channel": 2, "sensor": "1137"},
        ])
        gas, air, valve, airflow = adapter._analog_configs
        assert gas["inputs"] == (0,) and air["inputs"] == (1, 3)
        assert valve["inputs"] == (0,) and valve["range"] == (4.0, 20.0) and valve["unit"] == "%"
        assert airflow["range"] == (0.0, 2000.0) and airflow["label"] == "airflow"


class TestAnalogOpen:
    def test_hub_port_sensor_mode_and_1136_type_on_attach(self):
        adapter = PhidgetAdapter(analog_channels=[
            {"kind": "pressure_pa", "role": "fan", "hub_port": 4, "sensor": "1136", "serial_number": 777}])
        handle = mock.MagicMock()
        with mock.patch("Phidget22.Devices.VoltageRatioInput.VoltageRatioInput", return_value=handle):
            assert adapter._open_analog(adapter._analog_configs[0], 0) is handle
        handle.setDeviceSerialNumber.assert_called_once_with(777)
        handle.setHubPort.assert_called_once_with(4)
        handle.setIsHubPortDevice.assert_called_once_with(True)
        handle.setChannel.assert_called_once_with(0)
        handle.open.assert_called_once_with()
        handle.openWaitForAttachment.assert_not_called()
        handle.setOnAttachHandler.call_args.args[0](handle)
        handle.setSensorType.assert_called_once_with(VoltageRatioSensorType.SENSOR_TYPE_1136)
        assert handle._fc_configuration_error is None

    def test_1132_is_a_voltage_input_with_its_sensor_type(self):
        adapter = PhidgetAdapter(analog_channels=[{"kind": "current_4_20", "role": "heater", "channel": 2}])
        handle = mock.MagicMock()
        with mock.patch("Phidget22.Devices.VoltageInput.VoltageInput", return_value=handle):
            adapter._open_analog(adapter._analog_configs[0], 2)
        handle.setHubPort.assert_not_called()
        handle.setChannel.assert_called_once_with(2)
        handle.setOnAttachHandler.call_args.args[0](handle)
        handle.setSensorType.assert_called_once_with(VoltageSensorType.SENSOR_TYPE_1132)

    def test_attach_configuration_error_blanks_value(self):
        adapter = PhidgetAdapter(analog_channels=[
            {"kind": "pressure_pa", "role": "fan", "channel": 0, "sensor": "1138"}])
        handle = mock.MagicMock()
        handle.setSensorType.side_effect = RuntimeError("EPHIDGET_UNSUPPORTED")
        with mock.patch("Phidget22.Devices.VoltageRatioInput.VoltageRatioInput", return_value=handle):
            adapter._open_analog(adapter._analog_configs[0], 0)
        handle.setOnAttachHandler.call_args.args[0](handle)
        handle.getSensorValue.return_value = 0.5
        assert adapter._analog_value(adapter._analog_configs[0], [handle]) is None

    def test_open_failure_returns_none_and_closes(self):
        adapter = PhidgetAdapter(analog_channels=[{"kind": "diedrich_gas", "role": "heater", "gas_pressure": "WC6"}])
        handle = mock.MagicMock()
        handle.open.side_effect = RuntimeError("EPHIDGET_NOTFOUND")
        with mock.patch("Phidget22.Devices.VoltageRatioInput.VoltageRatioInput", return_value=handle):
            assert adapter._open_analog(adapter._analog_configs[0], 0) is None
        handle.close.assert_called_once()


class TestAnalogRead:
    def _adapter(self):
        return PhidgetAdapter(analog_channels=[
            {"kind": "current_4_20", "role": "heater", "channel": 0},
            {"kind": "diedrich_air", "role": "fan"},
            {"kind": "pressure_pa", "id": "drum_pressure", "label": "Drum pressure", "channel": 2, "sensor": "1136"},
        ])

    async def test_roles_and_extras(self):
        adapter = self._adapter()
        adapter._sensor_bt = _sensor(180.04)
        adapter._sensor_et = _sensor(210.0)
        heater, fan, extra = adapter._analog_configs
        adapter._analog = [
            (heater, [_handle(sensor_value=12.0)]),
            (fan, [_handle(ratio=0.9), _handle(ratio=0.0)]),
            (extra, [_handle(sensor_value=0.5123)]),
        ]
        reading = await adapter.read()
        assert (reading.bt, reading.et, reading.heater, reading.fan, reading.drum) == (180.0, 210.0, 50.0, 100.0, None)
        assert reading.extra_readings == [{"id": "drum_pressure", "label": "Drum pressure", "unit": "Pa", "value": 512.0}]

    async def test_failing_optional_inputs_keep_bt_et(self):
        adapter = self._adapter()
        adapter._sensor_bt = _sensor(180.0)
        adapter._sensor_et = _sensor(210.0)
        heater, fan, extra = adapter._analog_configs
        adapter._analog = [
            (heater, [_handle(exc=RuntimeError("EPHIDGET_NOTATTACHED"))]),
            (fan, [_handle(ratio=0.9), None]),  # Air0 input never opened
            (extra, [_handle(sensor_value=float("nan"))]),
        ]
        reading = await adapter.read()
        assert (reading.bt, reading.et, reading.heater, reading.fan) == (180.0, 210.0, None, None)
        assert reading.extra_readings[0]["value"] is None

    async def test_without_analog_params_reading_is_unchanged(self):
        adapter = PhidgetAdapter()
        adapter._sensor_bt = _sensor(180.0)
        adapter._sensor_et = _sensor(210.0)
        reading = await adapter.read()
        assert (reading.heater, reading.fan, reading.drum, reading.extra_readings) == (None, None, None, [])

    async def test_connect_survives_unopenable_input_and_disconnect_closes_handles(self, monkeypatch):
        monkeypatch.setattr(PhidgetAdapter, "_discover", lambda *_: {(89, 123, 0, 0)})
        monkeypatch.setattr(PhidgetAdapter, "_configure_sensor", lambda *_: None)
        adapter = PhidgetAdapter(channel_et=None, analog_channels=[
            {"kind": "current_4_20", "role": "heater", "channel": 0},
            {"kind": "pressure_pa", "role": "fan", "channel": 1, "sensor": "1137"},
        ])
        bt = _sensor(185.0, address=(89, 123, 0, 0))
        ratio_handle = _handle(sensor_value=0.25)
        with mock.patch.object(PhidgetAdapter, "_make_sensor", return_value=bt), \
             mock.patch("Phidget22.Devices.VoltageInput.VoltageInput", side_effect=RuntimeError("no device")), \
             mock.patch("Phidget22.Devices.VoltageRatioInput.VoltageRatioInput", return_value=ratio_handle):
            await adapter.connect()
        assert adapter.connected
        reading = await adapter.read()
        assert (reading.bt, reading.heater, reading.fan) == (185.0, None, 250.0)
        await adapter.disconnect()
        ratio_handle.close.assert_called_once()
        assert adapter._analog == []

    async def test_cancelled_connect_closes_opened_inputs(self, monkeypatch):
        monkeypatch.setattr(PhidgetAdapter, "_discover", lambda *_: {(89, 123, 0, 0)})
        monkeypatch.setattr(PhidgetAdapter, "_configure_sensor", lambda *_: None)
        adapter = PhidgetAdapter(channel_et=None, analog_channels=[
            {"kind": "pressure_pa", "role": "fan", "channel": 1, "sensor": "1137"}])
        handle = _handle(sensor_value=0.25)

        def stale(*_):
            adapter._session += 1  # a disconnect raced the attempt
            return handle

        with mock.patch.object(PhidgetAdapter, "_make_sensor", return_value=_sensor(185.0)), \
             mock.patch.object(PhidgetAdapter, "_open_analog", side_effect=stale):
            with pytest.raises(ConnectionError, match="취소"):
                await adapter.connect()
        handle.close.assert_called_once()
        assert adapter._analog == []
