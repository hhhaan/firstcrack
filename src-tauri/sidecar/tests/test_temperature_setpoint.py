"""Manual USB drum heat-limit SV must never enter the heater control path."""
from unittest.mock import AsyncMock, MagicMock

import pytest
from aiohttp.test_utils import TestClient, TestServer

from adapters.modbus import ModbusAdapter
from main import create_app
from roaster_registry import ROASTER_REGISTRY


@pytest.fixture
async def client(monkeypatch):
    monkeypatch.delenv("SIDECAR_TOKEN", raising=False)
    async with TestClient(TestServer(create_app())) as result:
        yield result


def connect_usb(manager):
    key = "coffeetech_ghibli_usb"
    params = ROASTER_REGISTRY[key]["default_params"]
    adapter = ModbusAdapter(**params)
    adapter._client = AsyncMock()
    adapter._client.connected = True
    adapter._client.close = MagicMock()
    adapter._client.write_register.return_value = MagicMock(isError=lambda: False)
    manager._adapter = adapter
    manager._roaster_key = key
    manager._protocol = "modbus"
    manager._connected = True
    manager._merged_params = dict(params)
    return adapter


async def test_usb_readings_keep_active_extra_channels_and_drive_precision(client):
    adapter = connect_usb(client.app["manager"])
    adapter._client.read_input_registers.side_effect = lambda address, *, count, device_id: MagicMock(
        isError=lambda: False, registers=[1500 if device_id == 11 else 2000],
    )
    adapter._client.read_holding_registers.side_effect = lambda address, *, count, device_id: MagicMock(
        isError=lambda: False, registers=[{12: 2105, 1: 4501, 2: 5002}[device_id]],
    )
    response = await client.get("/temperatures")
    assert response.status == 200
    reading = await response.json()
    assert (reading["bt"], reading["et"], reading["heater"], reading["fan"], reading["drum"]) == (150, 200, None, 50.02, 45.01)
    assert reading["extra_readings"] == [
        {"id": "temperature_setpoint", "label": "Drum heat limit (SV)", "unit": "°C", "value": 210.5}
    ]
    assert [(call.args, call.kwargs) for call in adapter._client.read_input_registers.await_args_list] == [
        ((0,), {"count": 1, "device_id": unit_id}) for unit_id in (11, 12)
    ]
    adapter._client.write_register.assert_not_awaited()


async def test_explicit_sv_uses_trusted_registry_without_heater_state(client):
    manager = client.app["manager"]
    adapter = connect_usb(manager)
    manager._merged_params["temperature_setpoint_control"] = {
        "register": 999, "unit_id": 99, "min": -100, "max": 9999, "div": 0,
    }
    status = await (await client.get("/status")).json()
    assert status["control"]["temperature_setpoint"] == {"min": 0, "max": 480, "unit": "C"}
    assert status["control"]["limits"] == {}
    adapter._client.write_register.assert_not_awaited()

    response = await client.post("/temperature-setpoint", json={"sv": 210.5, "connection_epoch": manager._connection_epoch})
    assert response.status == 200
    assert await response.json() == {"ok": True, "sv": 210.5}
    adapter._client.write_register.assert_awaited_once_with(5, 2105, device_id=12)
    assert manager.last_applied() == {}
    assert manager.pid_capability()["supported"] is False

    response = await client.post("/control", json={"heater": 0})
    assert response.status == 409
    assert adapter._client.write_register.await_count == 1


@pytest.mark.parametrize("body", [None, [], {}, {"sv": True, "connection_epoch": 0}, {"sv": "nan", "connection_epoch": 0}, {"sv": 200}, {"sv": 200, "connection_epoch": True}, {"sv": 481, "connection_epoch": 0}, {"sv": -1, "connection_epoch": 0}])
async def test_invalid_sv_never_writes(client, body):
    adapter = connect_usb(client.app["manager"])
    response = await client.post("/temperature-setpoint", json=body)
    assert response.status == 400
    adapter._client.write_register.assert_not_awaited()


@pytest.mark.parametrize("reason", ["disconnected", "resetting", "epoch", "custom_modbus", "coffeetech_ghibli_touch"])
async def test_unavailable_or_replaced_connection_never_writes(client, reason):
    manager = client.app["manager"]
    adapter = connect_usb(manager)
    manager._merged_params["temperature_setpoint_control"] = ROASTER_REGISTRY["coffeetech_ghibli_usb"]["temperature_setpoint_control"]
    if reason == "disconnected":
        manager._connected = False
    elif reason == "resetting":
        manager._resetting = True
    elif reason == "epoch":
        manager._connection_epoch += 1
    else:
        manager._roaster_key = reason
    response = await client.post("/temperature-setpoint", json={"sv": 200, "connection_epoch": 0})
    assert response.status == 409
    adapter._client.write_register.assert_not_awaited()


async def test_write_failure_reports_once_without_retry(client):
    manager = client.app["manager"]
    adapter = connect_usb(manager)
    adapter._client.write_register.side_effect = IOError("write failed")
    manager._capture_hardware_error = MagicMock()
    response = await client.post("/temperature-setpoint", json={"sv": 200, "connection_epoch": manager._connection_epoch})
    assert response.status == 502
    assert adapter._client.write_register.await_count == 1
    assert manager._capture_hardware_error.call_count == 1
    assert manager._capture_hardware_error.call_args.args[1] == "temperature_setpoint_write_failed"


def connect_giesen_w6a(manager):
    from adapters.s7 import S7Adapter

    key = "giesen_standard"
    params = ROASTER_REGISTRY[key]["default_params"]
    adapter = S7Adapter(**params)
    adapter._plc = MagicMock()
    adapter._plc.get_connected.return_value = True
    adapter._min_interval = 0
    manager._adapter, manager._roaster_key, manager._protocol = adapter, key, "s7"
    manager._connected = True
    manager._merged_params = dict(params)
    return adapter


async def test_giesen_w6a_air_sv_writes_db2_10_only(client):
    # Artisan Giesen/W6A.aset, W6E.aset, W15A.aset: slider setDBint(2,10,{}), 0–250.
    manager = client.app["manager"]
    adapter = connect_giesen_w6a(manager)
    status = await (await client.get("/status")).json()
    assert status["control"]["temperature_setpoint"] == {
        "min": 0, "max": 250, "unit": "C", "label": "Air temperature setpoint",
    }

    response = await client.post("/temperature-setpoint", json={"sv": 215, "connection_epoch": manager._connection_epoch})
    assert response.status == 200
    assert await response.json() == {"ok": True, "sv": 215}
    adapter._plc.db_write.assert_called_once_with(2, 10, bytearray(b"\x00\xd7"))
    assert manager.last_applied() == {}

    response = await client.post("/temperature-setpoint", json={"sv": 251, "connection_epoch": manager._connection_epoch})
    assert response.status == 400
    assert adapter._plc.db_write.call_count == 1


async def test_giesen_air_sv_is_only_on_the_w6a_key(client):
    manager = client.app["manager"]
    adapter = connect_giesen_w6a(manager)
    manager._roaster_key = "giesen_w30a"
    response = await client.post("/temperature-setpoint", json={"sv": 200, "connection_epoch": manager._connection_epoch})
    assert response.status == 409
    adapter._plc.db_write.assert_not_called()


async def test_w6a_simulator_has_the_same_air_sv_field(client):
    manager = client.app["manager"]
    assert (await client.post("/connect", json={"roaster": "virtual_giesen_standard"})).status == 200
    status = await (await client.get("/status")).json()
    assert status["control"]["temperature_setpoint"] == {
        "min": 0, "max": 250, "unit": "C", "label": "Air temperature setpoint",
    }
    response = await client.post("/temperature-setpoint", json={"sv": 215, "connection_epoch": manager._connection_epoch})
    assert response.status == 200
    reading = await (await client.get("/temperatures")).json()
    assert next(r for r in reading["extra_readings"] if r["id"] == "temperature_setpoint")["value"] == 215
    response = await client.post("/temperature-setpoint", json={"sv": 251, "connection_epoch": manager._connection_epoch})
    assert response.status == 400
