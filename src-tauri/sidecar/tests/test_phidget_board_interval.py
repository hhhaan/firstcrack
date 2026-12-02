"""1046_0/0B interval belongs to the board, unlike 1046_1 channel intervals."""
from unittest import mock

import pytest

from adapters.phidget import PhidgetAdapter


def _bridge(address, version):
    sensor = mock.MagicMock()
    for method, result in zip(("getDeviceID", "getDeviceSerialNumber", "getHubPort", "getChannel"), address):
        getattr(sensor, method).return_value = result
    sensor.getDeviceVersion.return_value = version
    sensor.getMinDataInterval.return_value = 8 if version < 200 else 1
    return sensor


@pytest.mark.parametrize("version", [100, 102, 199])
@pytest.mark.parametrize("serial", [None, 123])
@pytest.mark.parametrize("intervals", [(100, 256), (31, 24)])
def test_conflicting_legacy_intervals_rejected_before_any_board_write(version, serial, intervals):
    adapter = PhidgetAdapter(device_type="1046", serial_number=serial,
                             bt_data_interval=intervals[0], et_data_interval=intervals[1])
    addresses = adapter._resolve_addresses({(24, 123, 0, 0), (24, 123, 0, 1)})
    sensor = _bridge(addresses["bt"], version)

    with pytest.raises(ValueError, match="BT와 ET의 측정 간격.*같게 설정"):
        adapter._configure_sensor(sensor, "bt", addresses["bt"], addresses)

    sensor.setDataInterval.assert_not_called()
    sensor.setBridgeGain.assert_not_called()
    sensor.setBridgeEnabled.assert_not_called()


@pytest.mark.parametrize("requested,actual", [(1, 8), (8, 8), (31, 24), (1000, 1000)])
def test_equal_legacy_intervals_keep_shared_setting_on_reattach(requested, actual):
    adapter = PhidgetAdapter(device_type="1046", bt_data_interval=requested, et_data_interval=requested)
    addresses = adapter._resolve_addresses({(24, 123, 0, 0), (24, 123, 0, 1)})
    board = {"interval": 256}
    sensors = {}
    for role, address in addresses.items():
        sensor = _bridge(address, 102)
        sensor.setDataInterval.side_effect = lambda interval: board.update(interval=interval)
        with mock.patch("Phidget22.Devices.VoltageRatioInput.VoltageRatioInput", return_value=sensor):
            sensors[role] = adapter._make_sensor(role, address, addresses)

    for role in ("bt", "et", "et", "bt"):
        sensor = sensors[role]
        sensor.setOnAttachHandler.call_args.args[0](sensor)
        assert sensor._fc_configuration_error is None
        assert board["interval"] == actual

    for sensor in sensors.values():
        assert sensor.setDataInterval.call_args_list == [mock.call(actual)] * 2


@pytest.mark.parametrize("version", [200, 201])
def test_modern_board_keeps_independent_channel_intervals(version):
    adapter = PhidgetAdapter(device_type="1046", bt_data_interval=31, et_data_interval=256)
    addresses = adapter._resolve_addresses({(24, 123, 0, 0), (24, 123, 0, 1)})
    for role, address in addresses.items():
        sensor = _bridge(address, version)
        adapter._configure_sensor(sensor, role, address, addresses)
        sensor.setDataInterval.assert_called_once_with(31 if role == "bt" else 256)


def test_different_legacy_boards_keep_independent_intervals():
    adapter = PhidgetAdapter(device_type="1046", bt_data_interval=31, et_data_interval=256,
                             bt_serial_number=123, et_serial_number=456)
    addresses = adapter._resolve_addresses({(24, 123, 0, 0), (24, 456, 0, 1)})
    for role, address in addresses.items():
        sensor = _bridge(address, 102)
        adapter._configure_sensor(sensor, role, address, addresses)
        sensor.setDataInterval.assert_called_once_with(24 if role == "bt" else 256)


def test_disabled_et_does_not_constrain_legacy_interval():
    adapter = PhidgetAdapter(device_type="1046", channel_et=None, bt_data_interval=31, et_data_interval=256)
    addresses = adapter._resolve_addresses({(24, 123, 0, 0), (24, 123, 0, 1)})
    sensor = _bridge(addresses["bt"], 102)
    adapter._configure_sensor(sensor, "bt", addresses["bt"], addresses)
    sensor.setDataInterval.assert_called_once_with(24)


async def test_connect_surfaces_legacy_interval_error_and_closes_handle():
    adapter = PhidgetAdapter(device_type="1046", bt_data_interval=100, et_data_interval=256)
    sensor = _bridge((24, 123, 0, 0), 102)
    sensor.openWaitForAttachment.side_effect = lambda _timeout: sensor.setOnAttachHandler.call_args.args[0](sensor)
    with mock.patch.object(adapter, "_discover", return_value={(24, 123, 0, 0), (24, 123, 0, 1)}), \
            mock.patch("Phidget22.Devices.VoltageRatioInput.VoltageRatioInput", return_value=sensor):
        with pytest.raises(ValueError, match="BT와 ET의 측정 간격.*같게 설정"):
            await adapter.connect()

    assert not adapter.connected
    sensor.setDataInterval.assert_not_called()
    sensor.close.assert_called_once()
