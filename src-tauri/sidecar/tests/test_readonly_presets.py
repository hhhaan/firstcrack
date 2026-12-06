"""Preset connection parameters reach the factory and never grant write controls."""

from unittest.mock import AsyncMock, patch

import pytest
from aiohttp.test_utils import TestClient, TestServer

from adapters import WRITABLE_PROTOCOLS, _PROTOCOL_ADAPTER
from main import create_app
from roaster_registry import ROASTER_REGISTRY
from tests.conftest import FakeAdapter, make_reading


@pytest.fixture
async def client(monkeypatch):
    monkeypatch.delenv("SIDECAR_TOKEN", raising=False)
    async with TestClient(TestServer(create_app())) as client:
        yield client
        await client.post("/disconnect")


@pytest.mark.parametrize(
    "key,params,adapter_name",
    [
        ("aillio_r2", {}, "AillioR2Adapter"),
        ("santoker_rx", {"mode": "ble"}, "SantokerRXAdapter"),
        ("santoker_rx", {"mode": "ble", "address": "A1:B2:C3:D4:E5:F6"}, "SantokerRXAdapter"),
        ("santoker_rx", {"mode": "tcp", "host": "10.0.0.5", "port": 20001}, "SantokerRXAdapter"),
        ("mill_city_phidget_delta_back", {"comport": "/dev/ttyUSB0"}, "PhidgetModbusAdapter"),
        ("hive_data_dome", {}, "PhidgetAdapter"),
    ],
)
async def test_preset_connect_record_and_control_refusal(client, key, params, adapter_name):
    preset = ROASTER_REGISTRY[key]
    protocol = preset["protocol"]
    assert _PROTOCOL_ADAPTER[protocol].__name__ == adapter_name
    assert protocol not in WRITABLE_PROTOCOLS
    assert preset["capabilities"] == [] and preset["pid"] is None
    fake = FakeAdapter(readings=[make_reading(bt=180, et=210)])
    # A forged write map must not enable manual, Replay, or PID writes.
    write_map = {"heater": {"register": 1, "min": 0, "max": 100}}
    with patch("manager.make_adapter", return_value=fake) as factory:
        response = await client.post("/connect", json={"roaster": key, "machine_id": "m1", **params, "write_map": write_map})
    assert response.status == 200
    status = await response.json()
    assert status["connected"] and status["machine_id"] == "m1"
    assert status["control"]["writable"] is False
    assert status["control"]["pid"]["supported"] is False
    assert factory.call_args.args[0] == protocol
    for name, value in params.items():
        assert factory.call_args.args[1][name] == value
    readings = await (await client.get("/temperatures")).json()
    assert readings["bt_raw"] == 180 and readings["et_raw"] == 210
    assert (await client.post("/control", json={"heater": 50})).status == 409
    assert (await client.post("/pid/on", json={"sv": 180})).status == 409
    assert not fake.control_calls


@pytest.mark.parametrize(
    "params",
    [
        {"mode": "other"},
        {"mode": ["ble"]},
        {"mode": {"mode": "ble"}},
        {"mode": "ble", "address": 123},
        {"mode": "tcp", "host": " "},
        {"mode": "tcp", "port": 0},
        {"mode": "tcp", "port": 65536},
        {"mode": "tcp", "port": 20001.5},
        {"mode": "tcp", "port": True},
    ],
)
async def test_invalid_rx_settings_fail_before_adapter_io(client, params):
    with patch.object(_PROTOCOL_ADAPTER["santoker_rx"], "connect", new_callable=AsyncMock) as connect:
        response = await client.post("/connect", json={"roaster": "santoker_rx", **params})
    assert response.status == 400
    connect.assert_not_awaited()
