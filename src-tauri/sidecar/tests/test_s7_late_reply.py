"""A reply that arrives after its request timed out must not be read as the next value (FC-H).

`LatePlc` follows the driver's rules on the wire: replies come in request order, snap7 hands the next
one to whoever asks, and python-snap7 returns a zero-filled buffer of the requested size.
"""

import asyncio
import struct
import time
from collections import deque
from unittest.mock import patch

import pytest

import config
from adapters.base import ReplyTimedOut
from adapters.s7 import S7Adapter
from tests.conftest import FakeAdapter, make_reading
from manager import RoasterManager
from roaster_registry import ROASTER_REGISTRY

TIMEOUT = RuntimeError("b' ISO : An error occurred during recv TCP : Connection timed out'")


class LatePlc:
    def __init__(self) -> None:
        self.memory = {2: bytearray(120), 3: bytearray(120)}
        struct.pack_into(">ff", self.memory[3], 112, 201.9, 108.3)  # ET, BT
        for offset, value in ((10, 220), (14, 56), (16, 140), (18, 50), (48, 55), (52, 138), (54, 45)):
            struct.pack_into(">h", self.memory[2], offset, value)
        self.wire: deque[bytes] = deque()
        self.requests: list[tuple] = []
        self.late_request: int | None = None  # which request from now on is answered too late
        self.refuse: set[tuple[int, int, int]] = set()

    def set_param(self, *_):
        return 0

    def connect(self, *_):
        self.wire.clear()

    def disconnect(self):
        return 0

    def destroy(self):
        pass

    def get_connected(self):
        return True  # snap7 keeps saying so after a timeout

    def get_cpu_state(self):
        return "S7CpuStatusRun"

    def _is_late(self) -> bool:
        if self.late_request is None:
            return False
        self.late_request -= 1
        if self.late_request:
            return False
        self.late_request = None
        return True

    def db_read(self, db, offset, size):
        self.requests.append(("read", db, offset, size))
        if (db, offset, size) in self.refuse:
            raise RuntimeError("b'CPU : Address out of range'")
        self.wire.append(bytes(self.memory[db][offset:offset + size]))
        if self._is_late():
            raise TIMEOUT
        reply = self.wire.popleft()[:size]
        return bytearray(reply + bytes(size - len(reply)))

    def read_area(self, _area, db, offset, size):
        return self.db_read(db, offset, size)

    def db_write(self, db, offset, payload):
        self.requests.append(("write", db, offset, bytes(payload)))
        self.memory[db][offset:offset + len(payload)] = payload
        self.wire.append(b"")
        if self._is_late():
            time.sleep(config.S7_RECV_TIMEOUT_MS / 1000)
            return 0x000A274C  # returned, never raised
        self.wire.popleft()
        return 0

    def write_area(self, _area, db, offset, payload):
        return self.db_write(db, offset, payload)


@pytest.fixture
async def machine(monkeypatch):
    monkeypatch.setattr("adapters.s7._probe_tcp", lambda *a, **k: None)
    monkeypatch.setattr(config, "S7_RECV_TIMEOUT_MS", 50)
    plc = LatePlc()
    adapter = S7Adapter(**ROASTER_REGISTRY["giesen_w45a_w60a"]["default_params"])
    adapter._min_interval = 0.0
    with patch("snap7.client.Client", return_value=plc):
        await adapter.connect()
        plc.requests.clear()
        yield adapter, plc


async def _reconnect(adapter) -> None:
    await adapter.disconnect()
    await adapter.connect()


async def test_late_reply_never_becomes_another_value(machine):
    adapter, plc = machine
    plc.late_request = 1  # the BT/ET block

    for _ in range(4):
        with pytest.raises(ReplyTimedOut, match="timed out"):
            await adapter.read()

    assert plc.requests == [("read", 3, 112, 8)]  # nothing more on that connection
    await _reconnect(adapter)
    reading = await adapter.read()
    assert (reading.bt, reading.et, reading.heater, reading.fan, reading.drum) == (108.3, 201.9, 55, 138, 50)


async def test_late_optional_channel_keeps_bt_then_drops_the_connection(machine):
    adapter, plc = machine
    plc.late_request = 5  # air temperature setpoint, the last request

    reading = await adapter.read()
    assert (reading.bt, reading.et) == (108.3, 201.9)
    assert next(r for r in reading.extra_readings if r["id"] == "temperature_setpoint")["value"] is None

    with pytest.raises(ReplyTimedOut):
        await adapter.read()
    assert len(plc.requests) == 5


async def test_refused_block_is_answered_so_the_connection_stays(machine):
    adapter, plc = machine
    plc.refuse.add((3, 112, 8))
    reading = await adapter.read()
    assert (reading.bt, reading.et) == (108.3, 201.9)


async def test_late_write_reply_fails_the_command(machine):
    adapter, plc = machine
    plc.late_request = 1
    with pytest.raises(ReplyTimedOut):
        await adapter.control(heater=40)
    assert [r[0] for r in plc.requests] == ["write"]  # no readback of the wrong reply


@pytest.mark.parametrize("late_request, sent, stirrer", [
    (1, [], 0),  # reading the command word
    (2, [(2, 30, b"\x00\x07")], 0),  # writing the command
    (3, [(2, 30, b"\x00\x07")], 0),  # reading the stirrer byte
    (4, [(2, 30, b"\x00\x07"), (2, 83, b"\x82")], 2),  # writing the stirrer bit
    (5, [(2, 30, b"\x00\x07"), (2, 83, b"\x82")], 2),  # ending the command word
])
async def test_a_late_reply_anywhere_still_ends_the_command_word(machine, late_request, sent, stirrer):
    adapter, plc = machine
    plc.memory[2][30:32] = b"\x00\x07"  # left from an earlier command
    plc.memory[2][83] = 0b1000_0000
    plc.late_request = late_request

    with pytest.raises(ReplyTimedOut):
        await adapter.stirrer_probe(True)

    assert [r[1:] for r in plc.requests if r[0] == "write"] == [*sent, (2, 30, b"\x00\x00")]
    assert plc.memory[2][30:32] == b"\x00\x00"
    assert plc.memory[2][83] == 0b1000_0000 | stirrer


async def test_disconnect_after_a_late_reply_hands_remote_control_back(machine):
    adapter, plc = machine
    adapter._control_session = {"db": 2, "offset": 100, "bit": 0, "value": True, "release": False}
    plc.memory[2][100] = 0b1000_0000  # another bit of the same byte
    await adapter.control(drum=50)
    assert plc.memory[2][100] == 0b1000_0001
    plc.late_request = 1
    with pytest.raises(ReplyTimedOut):
        await adapter.read()

    await adapter.disconnect()  # the user, before any automatic reconnect

    assert plc.memory[2][100] == 0b1000_0000


async def test_disconnect_after_a_late_reply_does_not_reopen_without_a_claim(machine):
    adapter, plc = machine
    adapter._control_session = {"db": 2, "offset": 100, "bit": 0, "value": True, "release": False}
    plc.late_request = 1
    with pytest.raises(ReplyTimedOut):
        await adapter.read()
    plc.requests.clear()
    connects = []
    plc.connect = lambda *address: connects.append(address)  # teardown swallows errors, so count calls
    await adapter.disconnect()
    assert connects == []
    assert plc.requests == []


async def test_a_claim_that_was_never_sent_is_not_released(machine):
    adapter, plc = machine
    adapter._control_session = {"db": 2, "offset": 100, "bit": 0, "value": True, "release": False}
    plc.memory[2][100] = 0b1000_0001  # remote control was on before the app
    plc.late_request = 1  # the read before the claim
    with pytest.raises(ReplyTimedOut):
        await adapter.control(drum=50)
    assert [r[0] for r in plc.requests] == ["read"]
    connects = []
    plc.connect = lambda *address: connects.append(address)

    await adapter.disconnect()

    assert connects == []
    assert plc.memory[2][100] == 0b1000_0001


async def test_a_claim_whose_reply_was_lost_is_released(machine):
    adapter, plc = machine
    adapter._control_session = {"db": 2, "offset": 100, "bit": 0, "value": True, "release": False}
    plc.late_request = 2  # the claim itself
    with pytest.raises(ReplyTimedOut):
        await adapter.control(drum=50)
    assert plc.memory[2][100] == 1

    await adapter.disconnect()

    assert plc.memory[2][100] == 0


async def test_disconnect_during_the_read_before_a_claim_stops_the_claim(machine):
    adapter, plc = machine
    adapter._control_session = {"db": 2, "offset": 100, "bit": 0, "value": True, "release": False}
    read = plc.db_read

    def disconnected_meanwhile(*args):
        adapter._session += 1
        return read(*args)

    plc.db_read = disconnected_meanwhile
    with pytest.raises(ConnectionError):
        await adapter.control(drum=50)
    assert [r[0] for r in plc.requests] == ["read"]
    assert adapter._control_session_held is False


async def test_a_claim_marked_just_after_disconnect_took_the_flag_is_released(machine):
    adapter, plc = machine
    adapter._control_session = {"db": 2, "offset": 100, "bit": 0, "value": True, "release": False}
    loop = asyncio.get_running_loop()
    disconnects = []
    claims = []

    class DisconnectBetweenCheckAndMark(S7Adapter):
        @property
        def _control_session_held(self):
            return self.__dict__["_held"]

        @_control_session_held.setter
        def _control_session_held(self, value):
            if value and not disconnects:
                asyncio.run_coroutine_threadsafe(start_disconnect(), loop).result(2)
                claims.append(self._plc)
            self.__dict__["_held"] = value

    async def start_disconnect():
        disconnects.append(asyncio.ensure_future(adapter.disconnect()))
        await asyncio.sleep(0)

    adapter.__class__ = DisconnectBetweenCheckAndMark
    adapter.__dict__["_held"] = False
    with pytest.raises(ConnectionError):
        await adapter.control(drum=50)
    await disconnects[0]

    assert claims == [None]  # the disconnect had already taken the flag
    assert [r[3] for r in plc.requests if r[:3] == ("write", 2, 100)] == [b"\x01", b"\x00"]
    assert plc.memory[2][100] == 0
    assert adapter._control_session_held is False


@pytest.mark.parametrize("error, reconnects", [
    (ReplyTimedOut("S7 reply timed out"), True),
    (RuntimeError("CPU : Address out of range"), False),
])
async def test_manager_reconnects_at_once_only_after_a_late_reply(error, reconnects):
    manager = RoasterManager()
    adapter = FakeAdapter([make_reading(bt=150.0)])
    manager._adapter, manager._protocol, manager._connected = adapter, "s7", True
    await manager.read_temperatures()

    async def fail():
        raise error

    adapter.read = fail
    payload = await manager.read_temperatures()
    try:
        assert payload["reconnecting"] is reconnects
        assert payload["stale"] is not reconnects
        assert payload["bt"] == (None if reconnects else 150.0)
    finally:
        await manager.disconnect()
