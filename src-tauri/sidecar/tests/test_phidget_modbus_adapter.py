"""Phidget BT/ET + Modbus feedback on one machine: merge, Modbus degradation, lifecycle."""

import asyncio
import logging
import time

import pytest

import config
from adapters import phidget_modbus
from adapters.base import Reading
from adapters.phidget_modbus import PhidgetModbusAdapter
from control_guard import ControlUnavailable
from manager import _validate_connect_params

REGS = {
    "fan": {"register": 8451, "func": 3, "unit_id": 6, "div": 2, "unit": "Hz"},
    "drum": {"register": 8451, "func": 3, "unit_id": 5, "div": 2, "unit": "Hz"},
    "gas": {"register": 0, "func": 3, "unit_id": 1, "div": 1, "label": "Gas", "unit": "daPa"},
}
GAS_BLANK = {"id": "gas", "label": "Gas", "unit": "daPa", "value": None}


class FakePhidget:
    instances: list["FakePhidget"] = []

    def __init__(self, **params):
        self.params = params
        self.reading = Reading(bt=180.0, et=210.0, heater=None, fan=None, drum=None, timestamp=1.0, et_timestamp=1.5)
        self.read_exc: Exception | None = None
        self.connect_exc: Exception | None = None
        self.connected = False
        self.disconnects = 0
        FakePhidget.instances.append(self)

    async def connect(self):
        if self.connect_exc is not None:
            raise self.connect_exc
        self.connected = True

    async def read(self):
        if self.read_exc is not None:
            raise self.read_exc
        return self.reading

    async def disconnect(self):
        self.disconnects += 1
        self.connected = False


class FakeModbus:
    def __init__(self, **params):
        self.params = params
        self.connected = False
        self.connects = 0
        self.disconnects = 0
        self.connect_exc: Exception | None = None
        self.connect_gate: asyncio.Event | None = None
        self.read_exc: Exception | None = None
        self.read_gate: asyncio.Event | None = None
        self.values = {"fan": 30.0, "drum": 45.5, "gas": 12.0, "et": -1.0}

    async def connect(self):
        self.connects += 1
        self.connected = True  # bound before the handshake ends, as ModbusAdapter does
        if self.connect_gate is not None:
            await self.connect_gate.wait()
        if self.connect_exc is not None:
            raise self.connect_exc

    async def read(self):
        if self.read_gate is not None:
            await self.read_gate.wait()
        if self.read_exc is not None:
            raise self.read_exc
        return Reading(
            bt=-1.0, et=self.values["et"], heater=None, fan=self.values["fan"], drum=self.values["drum"],
            timestamp=2.0, extra_readings=[{**GAS_BLANK, "value": self.values["gas"]}],
        )

    async def disconnect(self):
        self.disconnects += 1
        self.connected = False


@pytest.fixture(autouse=True)
def fakes(monkeypatch):
    FakePhidget.instances = []
    monkeypatch.setattr(phidget_modbus, "PhidgetAdapter", FakePhidget)
    monkeypatch.setattr(phidget_modbus, "ModbusAdapter", FakeModbus)
    monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0.0])
    monkeypatch.setattr(phidget_modbus, "_MODBUS_READ_BUDGET_S", 0.05)


def make(**overrides) -> PhidgetModbusAdapter:
    params = {"device_type": "1048", "channel_bt": 0, "channel_et": 1, "mode": "rtu",
              "comport": "/dev/ttyUSB0", "modbus_registers": REGS, **overrides}
    return PhidgetModbusAdapter(**params)


async def settle(adapter: PhidgetModbusAdapter) -> None:
    task = adapter._reconnect_task
    if task is not None:
        await asyncio.wait_for(task, 1)


async def test_merges_phidget_temps_with_modbus_feedback_and_extras():
    adapter = make(channel_it=2, it_thermocouple_type="J", it_label="Inlet")
    await adapter.connect()
    phidget, it = FakePhidget.instances
    it.reading = Reading(bt=150.0, et=-1.0, heater=None, fan=None, drum=None, timestamp=1.0)
    assert (it.params["channel_bt"], it.params["channel_et"], it.params["bt_thermocouple_type"]) == (2, None, "J")
    assert "it_label" not in it.params and "bt_label" not in it.params
    assert phidget.params["comport"] == "/dev/ttyUSB0" and adapter._modbus.params["modbus_registers"] is REGS

    reading = await adapter.read()

    assert (reading.bt, reading.et, reading.timestamp, reading.et_timestamp) == (180.0, 210.0, 1.0, 1.5)
    assert (reading.heater, reading.fan, reading.drum) == (None, 30.0, 45.5)
    assert reading.extra_readings == [
        {"id": "IT", "label": "Inlet", "unit": "°C", "value": 150.0},
        {**GAS_BLANK, "value": 12.0},
    ]
    assert adapter.connected


async def test_et_comes_from_modbus_when_the_phidget_has_no_et():
    adapter = make(channel_et=None, modbus_registers={**REGS, "ET": {"register": 18176, "func": 3, "unit_id": 5, "div": 1}})
    await adapter.connect()
    adapter._modbus.values["et"] = 205.0
    reading = await adapter.read()
    assert (reading.bt, reading.et, reading.et_timestamp) == (180.0, 205.0, 2.0)

    adapter._modbus.read_exc = IOError("no answer")
    reading = await adapter.read()
    assert (reading.bt, reading.et, reading.fan) == (180.0, -1.0, None)


async def test_modbus_failure_keeps_bt_et_logs_once_and_reconnects(caplog):
    adapter = make()
    await adapter.connect()
    modbus = adapter._modbus
    modbus.read_exc = IOError("port gone")
    modbus.connect_exc = ConnectionError("still gone")

    with caplog.at_level(logging.WARNING, logger="adapters.phidget_modbus"):
        reading = await adapter.read()
        assert (reading.bt, reading.et, reading.fan, reading.drum) == (180.0, 210.0, None, None)
        assert reading.extra_readings == [GAS_BLANK]
        await asyncio.sleep(0.01)  # a few failed reconnects, no new warnings
        assert (await adapter.read()).bt == 180.0
    assert [r.message for r in caplog.records].count(
        "Modbus unavailable; BT/ET continue without its channels: port gone"
    ) == 1
    assert sum("Modbus unavailable" in r.message for r in caplog.records) == 1
    assert modbus.disconnects >= 1  # the old client is dropped before each attempt

    modbus.read_exc = None
    modbus.connect_exc = None
    await settle(adapter)
    reading = await adapter.read()
    assert (reading.fan, reading.drum) == (30.0, 45.5)
    assert adapter._modbus_failures == 0


async def test_hung_modbus_costs_bt_at_most_the_budget_and_drops_the_client():
    adapter = make()
    await adapter.connect()
    adapter._modbus.read_gate = asyncio.Event()  # never answers
    started = time.monotonic()
    reading = await adapter.read()
    assert time.monotonic() - started < 0.5
    assert (reading.bt, reading.fan) == (180.0, None)
    await asyncio.sleep(0.01)
    assert adapter._modbus.disconnects >= 1
    adapter._modbus.read_gate = None
    await settle(adapter)
    assert (await adapter.read()).fan == 30.0


async def test_silent_device_with_every_channel_blank_counts_as_failure():
    adapter = make()
    await adapter.connect()
    adapter._modbus.values.update(fan=None, drum=None, gas=None)
    adapter._modbus.connect_gate = asyncio.Event()  # hold the reconnect
    reading = await adapter.read()
    assert (reading.fan, reading.drum) == (None, None)
    assert not adapter._modbus_up and adapter._modbus_failures == 1
    await adapter.disconnect()


async def test_modbus_connect_failure_does_not_fail_connect():
    adapter = make()
    modbus = adapter._modbus
    modbus.connect_exc = ConnectionError("MODBUS 연결 실패: /dev/ttyUSB0")
    await adapter.connect()
    reading = await adapter.read()
    assert (reading.bt, reading.fan) == (180.0, None)
    modbus.connect_exc = None
    await settle(adapter)
    assert (await adapter.read()).fan == 30.0


async def test_phidget_read_failure_fails_the_read_but_keeps_modbus():
    adapter = make()
    await adapter.connect()
    FakePhidget.instances[0].read_exc = ConnectionError("Phidget 센서가 연결되지 않음")
    with pytest.raises(ConnectionError):
        await adapter.read()
    assert adapter._modbus_up and adapter._modbus.disconnects == 0 and adapter._reconnect_task is None


async def test_third_probe_failure_only_blanks_it():
    adapter = make(channel_it=3)
    await adapter.connect()
    FakePhidget.instances[1].read_exc = ConnectionError("detached")
    reading = await adapter.read()
    assert reading.bt == 180.0
    assert reading.extra_readings[0] == {"id": "IT", "label": "IT", "unit": "°C", "value": None}


async def test_phidget_connect_failure_fails_connect_and_closes_modbus():
    adapter = make()
    FakePhidget.instances[0].connect_exc = ConnectionError("Phidget BT 1048 채널을 찾을 수 없습니다.")
    with pytest.raises(ConnectionError):
        await adapter.connect()
    assert adapter._modbus.disconnects >= 1 and not adapter._modbus.connected and not adapter._modbus_up


async def test_disconnect_is_idempotent_and_stops_a_pending_reconnect():
    adapter = make(channel_it=2)
    await adapter.connect()
    adapter._modbus.read_exc = IOError("timeout")
    adapter._modbus.connect_gate = asyncio.Event()  # reconnect stuck in the handshake
    await adapter.read()
    await asyncio.sleep(0.01)
    task = adapter._reconnect_task
    assert task is not None and not task.done() and adapter._modbus.connected

    await adapter.disconnect()
    await adapter.disconnect()

    assert task.done() and adapter._reconnect_task is None
    assert not adapter._modbus.connected and not adapter._modbus_up
    assert [p.disconnects for p in FakePhidget.instances] == [2, 2]
    adapter._modbus.connect_gate.set()
    await asyncio.sleep(0.01)
    assert not adapter._modbus.connected


async def test_reconnect_after_disconnect_rebinds_modbus():
    adapter = make()
    await adapter.connect()
    await adapter.disconnect()
    await adapter.connect()
    assert adapter._modbus_up and (await adapter.read()).fan == 30.0


async def test_controls_are_refused():
    adapter = make()
    with pytest.raises(ControlUnavailable):
        await adapter.control(heater=50)
    with pytest.raises(ControlUnavailable):
        await adapter.control(fan=10, drum=20)


@pytest.mark.parametrize(
    "overrides,match",
    [
        ({"modbus_registers": {}}, "비어"),
        ({"modbus_registers": {"fan": None}}, "비어"),
        ({"modbus_registers": {**REGS, "BT": {"register": 0, "func": 3, "unit_id": 1}}}, "BT"),
        ({"modbus_registers": {**REGS, "ET": {"register": 0, "func": 3, "unit_id": 1}}}, "ET"),
        ({"channel_it": 0}, "BT"),
        ({"channel_it": 1}, "ET"),
        ({"channel_it": 2, "server_host": "10.0.0.9"}, "USB"),
        ({"channel_it": 2, "modbus_registers": {**REGS, "IT": {"register": 4096, "func": 3, "unit_id": 2}}}, "IT"),
    ],
)
def test_invalid_settings_fail_at_construction(overrides, match):
    with pytest.raises(ValueError, match=match):
        make(**overrides)


def test_third_probe_on_another_board_may_reuse_the_channel_number():
    make(serial_number=None, bt_serial_number=111, channel_it=0, it_serial_number=222)


def test_empty_serial_port_is_rejected_before_the_adapter():
    with pytest.raises(ValueError, match="Serial Port"):
        _validate_connect_params("phidget_modbus", {"mode": "rtu", "comport": " "})


def test_manager_publishes_modbus_feedback_units(manager):
    manager._protocol = "phidget_modbus"
    manager._merged_params = {"modbus_registers": REGS}
    assert manager.read_units() == {"fan": "Hz", "drum": "Hz"}
