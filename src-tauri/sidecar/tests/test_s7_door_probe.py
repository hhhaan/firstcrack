"""W60A actuator traffic matches the pinned Artisan preset without extra reads."""

import logging
import asyncio
import threading
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
from aiohttp.test_utils import TestClient, TestServer
from snap7.type import Area
from snap7.util.getters import get_int
from snap7.util.setters import set_int

from adapters.s7 import S7Adapter
from control_guard import (
    DISCHARGE_OPEN_AFTER_FILL_SECS,
    FILL_OPEN_AFTER_DISCHARGE_SECS,
    ControlRangeError,
    ControlUnavailable,
    door_interlock,
)
from main import create_app


def _int_bytes(value: int) -> bytearray:
    payload = bytearray(2)
    set_int(payload, 0, value)
    return payload


def _adapter(registers: dict[tuple[int, int], bytearray]) -> S7Adapter:
    adapter = S7Adapter(host="127.0.0.1", channels=[{"role": "BT", "db": 3, "offset": 116, "type": 1}])
    plc = MagicMock()
    plc.db_write.side_effect = lambda db, offset, payload: registers.update({(db, offset): bytearray(payload)})
    plc.db_read.side_effect = lambda db, offset, size: registers.get((db, offset), bytearray(size))[:size]
    plc.read_area.side_effect = lambda area, db, offset, size: registers.get((db, offset), bytearray(size))[:size]
    plc.write_area.side_effect = lambda area, db, offset, payload: registers.update({(db, offset): bytearray(payload)})
    adapter._plc = plc
    adapter._min_interval = 0.0
    return adapter


class TestDoorProbe:
    @pytest.mark.parametrize("command", [1, 2, 5])
    async def test_replay_guard_is_rechecked_after_io_lock_before_physical_write(self, command):
        adapter = _adapter({})
        waiting = threading.Event()
        release = threading.Event()
        current = True

        class DelayedLock:
            def acquire(self, **_kwargs):
                waiting.set()
                release.wait(2)
                return True

            def release(self):
                pass

        adapter._io_lock = DelayedLock()
        pending = asyncio.create_task(adapter.door_probe(command, is_current=lambda: current))
        await asyncio.to_thread(waiting.wait, 2)
        current = False
        release.set()
        with pytest.raises(ConnectionError):
            await pending
        adapter._plc.write_area.assert_not_called()

    async def test_cancelled_replay_does_not_write_after_lock_is_released(self):
        adapter = _adapter({})
        adapter._io_lock.acquire()
        pending = asyncio.create_task(adapter.door_probe(5, is_current=lambda: True))
        await asyncio.sleep(0)
        pending.cancel()
        with pytest.raises(asyncio.CancelledError):
            await pending
        adapter._io_lock.release()
        await asyncio.to_thread(lambda: None)
        adapter._plc.write_area.assert_not_called()

    async def test_read_does_not_write(self):
        registers = {(2, 30): _int_bytes(6), (2, 82): bytearray([1 << 6])}
        adapter = _adapter(registers)
        result = await adapter.door_probe(None)
        adapter._plc.db_write.assert_not_called()
        assert result["wrote"] is None
        assert result["command_before"] == 6
        assert result["command_after"] == 6
        assert result["command_held"] is None
        assert result["discharge_open_before"] is True
        assert result["discharge_open_after"] is True

    # Artisan 5be39f640bced5e1e555d645f864daeae66ac11f, W60A.aset:113.
    @pytest.mark.parametrize("method,value,expected", [
        ("door_probe", 1, [(2, 30, b"\x00\x01")]),
        ("door_probe", 2, [(2, 30, b"\x00\x02")]),
        ("door_probe", 5, [(2, 30, b"\x00\x05")]),
        ("door_probe", 6, [(2, 30, b"\x00\x06")]),
        ("cooling_fan_probe", True, [(2, 30, b"\x00\x08"), (3, 0, b"\xa5"), (2, 30, b"\x00\x00")]),
        ("cooling_fan_probe", False, [(2, 30, b"\x00\x0a"), (3, 0, b"\xa4"), (2, 30, b"\x00\x00")]),
        ("stirrer_probe", True, [(2, 30, b"\x00\x07"), (2, 83, b"\xa6"), (2, 30, b"\x00\x00")]),
        ("stirrer_probe", False, [(2, 30, b"\x00\x09"), (2, 83, b"\xa4"), (2, 30, b"\x00\x00")]),
    ])
    async def test_exact_artisan_io_and_unobserved_feedback(self, method, value, expected):
        adapter = _adapter({(3, 0): bytearray(b"\xa5"), (2, 83): bytearray(b"\xa6")})
        result = await getattr(adapter, method)(value)
        calls = [(c[0], c.args) for c in adapter._plc.mock_calls]
        traffic = []
        for db, offset, payload in expected:
            traffic.extend([
                ("read_area", (Area.DB, db, offset, len(payload))),
                ("write_area", (Area.DB, db, offset, bytearray(payload))),
            ])
        assert calls == traffic
        assert result["wrote"] == int.from_bytes(expected[0][2], "big")
        assert result["command_before"] == 0
        for key in ("command_after", "command_held", "discharge_open_before", "discharge_open_after"):
            assert result[key] is None
        for key in ("cool_fan_after", "cool_fan_held", "stirrer_after", "stirrer_held"):
            assert result.get(key) is None

    # Artisan c86685ae9, W30A.aset:113 — one bit, no DB2.30 command word.
    @pytest.mark.parametrize("action,payload", [
        ("cooling_on", b"\xa5"), ("cooling_off", b"\xa4"), ("stirrer_on", b"\xa6"), ("stirrer_off", b"\xa4"),
    ])
    @pytest.mark.parametrize("roaster", ["giesen_w1", "giesen_standard", "giesen_w15e", "giesen_w30a"])
    async def test_classic_cooling_and_stirrer_write_one_db3_bit(self, roaster, action, payload):
        from manager import RoasterManager

        adapter = _adapter({(3, 0): bytearray(b"\xa4")})
        manager = RoasterManager()
        manager._connected, manager._protocol, manager._roaster_key = True, "s7", roaster
        manager._adapter = adapter
        with patch("manager.sentry_sdk"):
            result = await manager.door_probe(action)
        assert [(c[0], c.args) for c in adapter._plc.mock_calls] == [
            ("read_area", (Area.DB, 3, 0, 1)),
            ("write_area", (Area.DB, 3, 0, bytearray(payload))),
        ]
        assert result["wrote"] is None and result["command_before"] is None

    @pytest.mark.parametrize("roaster", ["giesen_w1", "giesen_standard", "giesen_w15e", "giesen_w30a"])
    @pytest.mark.parametrize("action", ["read", "fill_open", "fill_close", "discharge_open", "discharge_close"])
    async def test_classic_refuses_doors_and_read(self, roaster, action):
        from manager import RoasterManager

        adapter = _adapter({})
        manager = RoasterManager()
        manager._connected, manager._protocol, manager._roaster_key = True, "s7", roaster
        manager._adapter = adapter
        with pytest.raises(ControlUnavailable):
            await manager.door_probe(action)
        assert adapter._plc.mock_calls == []

    @pytest.mark.parametrize("roaster", ["giesen_w45a_w60a", "giesen_w30a_pro"])
    @pytest.mark.parametrize("action,expected", [
        ("cooling_on", [(2, 30, b"\x00\x08"), (3, 0, b"\xa5"), (2, 30, b"\x00\x00")]),
        ("stirrer_on", [(2, 30, b"\x00\x07"), (2, 83, b"\xa6"), (2, 30, b"\x00\x00")]),
    ])
    async def test_w60a_keeps_the_command_word_sequence_through_the_manager(self, roaster, action, expected):
        from manager import RoasterManager

        adapter = _adapter({(3, 0): bytearray(b"\xa4"), (2, 83): bytearray(b"\xa4")})
        manager = RoasterManager()
        manager._connected, manager._protocol, manager._roaster_key = True, "s7", roaster
        manager._adapter = adapter
        with patch("manager.sentry_sdk"):
            await manager.door_probe(action)
        writes = [c.args[1:] for c in adapter._plc.mock_calls if c[0] == "write_area"]
        assert writes == [(db, offset, bytearray(payload)) for db, offset, payload in expected]

    async def test_write_uses_the_same_buffer_read_by_artisan(self):
        command = _int_bytes(7)
        adapter = _adapter({})
        adapter._plc.read_area.return_value = command
        adapter._plc.read_area.side_effect = None
        await adapter.door_probe(5)
        assert adapter._plc.write_area.call_args.args[3] is command
        assert get_int(command, 0) == 5

    async def test_locks_each_rmw_and_allows_polling_between_commands(self):
        adapter = _adapter({})
        lock = threading.Lock()
        acquisitions = []
        releases = []

        class ObservedLock:
            def acquire(self, timeout):
                acquisitions.append(len(adapter._plc.mock_calls))
                return lock.acquire(timeout=timeout)

            def release(self):
                releases.append(len(adapter._plc.mock_calls))
                lock.release()

        adapter._io_lock = ObservedLock()
        read = adapter._plc.read_area.side_effect
        write = adapter._plc.write_area.side_effect

        def checked_read(*args):
            assert lock.locked()
            return read(*args)

        def checked_write(*args):
            assert lock.locked()
            write(*args)

        adapter._plc.read_area.side_effect = checked_read
        adapter._plc.write_area.side_effect = checked_write
        await adapter.stirrer_probe(True)
        assert acquisitions == [0, 2, 4]
        assert releases == [2, 4, 6]
        assert not lock.locked()

    @pytest.mark.parametrize("latency,spacing", [(0.0, 0.04), (0.06, 0.06)])
    async def test_request_start_spacing_includes_rmw_reads(self, monkeypatch, latency, spacing):
        adapter = _adapter({})
        adapter._min_interval = 0.04
        now = [100.0]
        starts = []
        monkeypatch.setattr("adapters.s7.time.monotonic", lambda: now[0])
        monkeypatch.setattr("adapters.s7.time.sleep", lambda seconds: now.__setitem__(0, now[0] + seconds))

        def read(_area, _db, _offset, size):
            starts.append(now[0])
            now[0] += latency
            return bytearray(size)

        def write(*_args):
            starts.append(now[0])
            now[0] += latency

        adapter._plc.read_area.side_effect = read
        adapter._plc.write_area.side_effect = write
        await adapter.stirrer_probe(True)
        assert starts == pytest.approx([100 + i * spacing for i in range(6)])

    @pytest.mark.parametrize("failure_at", range(6))
    async def test_io_error_continues_artisan_tokens_but_reports_failure(self, failure_at):
        adapter = _adapter({})
        calls = []

        def io(kind, db, offset, value):
            calls.append((kind, db, offset))
            if len(calls) - 1 == failure_at:
                raise OSError("test delivery failure")
            return bytearray(value) if kind == "R" else None

        adapter._plc.read_area.side_effect = lambda area, db, offset, size: io("R", db, offset, size)
        adapter._plc.write_area.side_effect = lambda area, db, offset, data: io("W", db, offset, data)
        with pytest.raises(OSError, match="test delivery failure"):
            await adapter.stirrer_probe(True)
        # Failure in an RMW read skips only that write, not the next Artisan token.
        expected = [("R", 2, 30), ("W", 2, 30), ("R", 2, 83), ("W", 2, 83), ("R", 2, 30), ("W", 2, 30)]
        if failure_at % 2 == 0:
            expected.pop(failure_at + 1)
        assert calls == expected
        assert not adapter._io_lock.locked()

    @pytest.mark.parametrize("change_at", [1, 2, 3, 4, 5, 6])
    async def test_session_change_stops_remaining_commands_before_io(self, change_at):
        adapter = _adapter({})
        original = adapter._plc
        replacement = MagicMock()
        waits = 0

        def throttle():
            nonlocal waits
            waits += 1
            if waits == change_at:
                adapter._session += 1
                adapter._plc = replacement

        adapter._throttle = throttle
        with pytest.raises(ConnectionError, match="connection changed"):
            await adapter.stirrer_probe(True)
        assert len(original.mock_calls) == change_at - 1
        assert replacement.mock_calls == []
        assert not adapter._io_lock.locked()

    @pytest.mark.parametrize("change_at", range(6))
    async def test_session_change_during_native_io_aborts_old_and_new_client(self, change_at):
        adapter = _adapter({})
        original = adapter._plc
        replacement = MagicMock()
        calls = 0

        def io(_area, _db, _offset, value):
            nonlocal calls
            if calls == change_at:
                adapter._session += 1
                adapter._plc = replacement
            calls += 1
            return bytearray(value) if isinstance(value, int) else None

        original.read_area.side_effect = io
        original.write_area.side_effect = io
        with pytest.raises(ConnectionError, match="connection changed"):
            await adapter.stirrer_probe(True)
        assert calls == change_at + 1
        assert replacement.mock_calls == []
        assert not adapter._io_lock.locked()

    async def test_short_read_does_not_write_invalid_buffer(self):
        adapter = _adapter({})
        adapter._plc.read_area.side_effect = lambda *args: bytearray()
        with pytest.raises(IOError, match="returned 0 bytes"):
            await adapter.door_probe(1)
        adapter._plc.write_area.assert_not_called()

    async def test_virtual_machine_keeps_the_command(self):
        from adapters.virtual import VirtualMachineAdapter

        adapter = VirtualMachineAdapter()
        await adapter.connect()
        opened = await adapter.door_probe(5)
        assert opened["command_after"] is None
        assert opened["command_held"] is None
        assert opened["discharge_open_after"] is None
        read = await adapter.door_probe(None)
        assert read["command_before"] == 5
        assert read["wrote"] is None
        assert read["discharge_open_after"] is True
        cooled = await adapter.cooling_fan_probe(True)
        assert cooled["command_after"] is None
        assert cooled["cool_fan_after"] is None
        assert cooled["cool_fan_held"] is None
        stirred = await adapter.stirrer_probe(True)
        assert stirred["wrote"] == 7
        assert stirred["command_after"] is None
        assert stirred["stirrer_after"] is None
        fan = await adapter.cooling_fan_probe(None)
        assert fan["cool_fan_after"] is True

    async def test_manager_accepts_the_virtual_machine(self):
        from manager import RoasterManager

        manager = RoasterManager()
        manager._connected = True
        manager._protocol = "virtual"
        manager._roaster_key = "virtual"

        async def fake(write: int | None, **_kwargs) -> dict:
            return {
                "wrote": write,
                "command_before": 0,
                "command_after": write or 0,
                "command_held": None if write is None else True,
                "discharge_open_before": False,
                "discharge_open_after": write == 5,
            }

        manager._adapter = SimpleNamespace(door_probe=fake)
        result = await manager.door_probe("discharge_open")
        assert result["action"] == "discharge_open"
        assert result["command_held"] is True

    @pytest.mark.parametrize("roaster", ["giesen_w6a", "giesen_w30a"])
    async def test_manager_rejects_other_roasters(self, roaster):
        from manager import RoasterManager

        manager = RoasterManager()
        manager._connected = True
        manager._protocol = "s7"
        manager._roaster_key = roaster
        manager._adapter = object()
        with pytest.raises(ControlUnavailable):
            await manager.door_probe("discharge_open")

    async def test_manager_logs_and_sends_the_probe_result(self, caplog):
        from manager import RoasterManager

        manager = RoasterManager()
        manager._connected = True
        manager._protocol = "s7"
        manager._roaster_key = "giesen_w45a_w60a"

        async def fake(write: int | None, **_kwargs) -> dict:
            return {
                "wrote": write,
                "command_before": 0,
                "command_after": 0,
                "command_held": False,
                "discharge_open_before": False,
                "discharge_open_after": False,
            }

        manager._adapter = SimpleNamespace(door_probe=fake)
        scope = MagicMock()
        with (
            caplog.at_level(logging.INFO, logger="manager"),
            patch("manager.sentry_sdk.new_scope") as new_scope,
            patch("manager.sentry_sdk.add_breadcrumb") as breadcrumb,
        ):
            new_scope.return_value.__enter__.return_value = scope
            await manager.door_probe("discharge_open")
        assert "action=discharge_open" in caplog.text
        assert "command 0->0" in caplog.text
        assert "held=False" in caplog.text
        scope.set_context.assert_called_once()
        assert scope.set_context.call_args.args[0] == "door_probe"
        scope.capture_message.assert_called_once_with("w60a door probe", level="warning")
        assert breadcrumb.call_args.kwargs["data"]["discharge_open_after"] is False

    async def test_manager_rejects_unknown_action(self):
        from manager import RoasterManager

        manager = RoasterManager()
        with pytest.raises(ControlRangeError):
            await manager.door_probe("drop")


@pytest.fixture
async def client(monkeypatch):
    monkeypatch.delenv("SIDECAR_TOKEN", raising=False)
    app = create_app()
    async with TestClient(TestServer(app)) as test_client:
        yield test_client


class TestDoorProbeRoute:
    @pytest.mark.parametrize("action", ["fill_open", "fill_close", "discharge_open"])
    @pytest.mark.parametrize("epoch", [None, True, -1, 1.5, "1"])
    async def test_invalid_replay_epoch_is_400(self, client, action, epoch):
        response = await client.post("/door-probe", json={"action": action, "connection_epoch": epoch})
        assert response.status == 400

    @pytest.mark.parametrize("action", ["fill_open", "fill_close", "discharge_open"])
    async def test_stale_replay_epoch_is_rejected_without_a_write(self, client, action):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        manager._adapter = adapter
        manager._connected = True
        manager._protocol = "s7"
        manager._roaster_key = "giesen_w45a_w60a"
        manager._connection_epoch = 2
        response = await client.post("/door-probe", json={"action": action, "connection_epoch": 1})
        assert response.status == 409
        adapter._plc.write_area.assert_not_called()

    @pytest.mark.parametrize("roaster", ["giesen_w45a_w60a", "giesen_w30a_pro"])
    @pytest.mark.parametrize("action,command", [("fill_open", 1), ("fill_close", 2), ("discharge_open", 5)])
    async def test_matching_replay_epoch_delivers_exactly_one_command(self, client, roaster, action, command):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        manager._adapter = adapter
        manager._connected = True
        manager._protocol = "s7"
        manager._roaster_key = roaster
        manager._connection_epoch = 2
        response = await client.post("/door-probe", json={"action": action, "connection_epoch": 2})
        assert response.status == 200
        assert (await response.json())["wrote"] == command
        adapter._plc.write_area.assert_called_once()

    @pytest.mark.parametrize("action", ["fill_open", "fill_close", "discharge_open"])
    @pytest.mark.parametrize("state,until", [("off", "drop"), ("running", "charge"), ("holding", "charge"), ("running", "drop"), ("fault", "charge")])
    async def test_replay_door_pid_ownership(self, client, action, state, until):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        manager._adapter = adapter
        manager._connected = True
        manager._protocol = "s7"
        manager._roaster_key = "giesen_w45a_w60a"
        manager._connection_epoch = 2
        manager._pid = SimpleNamespace(
            state=lambda: {"state": state, "until": until},
            runs_until_charge=until == "charge" and state in ("running", "holding"),
        )
        response = await client.post("/door-probe", json={"action": action, "connection_epoch": 2})
        allowed = state == "off" or (action != "discharge_open" and state in ("running", "holding") and until == "charge")
        assert response.status == (200 if allowed else 409)
        assert adapter._plc.write_area.call_count == int(allowed)
        manager._pid = None

    async def test_replay_hopper_checks_pid_again_under_io_lock(self, client):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        manager._adapter = adapter
        manager._connected = True
        manager._protocol = "s7"
        manager._roaster_key = "giesen_w45a_w60a"
        manager._connection_epoch = 2
        waiting = threading.Event()
        release = threading.Event()

        class DelayedLock:
            def acquire(self, **_kwargs):
                waiting.set()
                release.wait(2)
                return True

            def release(self):
                pass

        adapter._io_lock = DelayedLock()
        pending = asyncio.create_task(client.post("/door-probe", json={"action": "fill_open", "connection_epoch": 2}))
        await asyncio.to_thread(waiting.wait, 2)
        manager._pid = SimpleNamespace(state=lambda: {"state": "running"}, runs_until_charge=False)
        release.set()
        response = await pending
        assert response.status == 409
        adapter._plc.write_area.assert_not_called()
        manager._pid = None

    async def test_returns_the_probe(self, client):
        seen: dict[str, str] = {}

        async def fake(action: str) -> dict:
            seen["action"] = action
            return {"action": action, "wrote": 5, "command_held": True}

        client.server.app["manager"].door_probe = fake
        response = await client.post("/door-probe", json={"action": "discharge_open"})
        assert response.status == 200
        assert seen["action"] == "discharge_open"
        assert (await response.json())["command_held"] is True

    async def test_partial_delivery_runs_remaining_tokens_and_returns_502(self, client):
        adapter = _adapter({})
        store = adapter._plc.write_area.side_effect

        def write(area, db, offset, payload):
            if offset == 83:
                raise OSError("test bit write failure")
            store(area, db, offset, payload)

        adapter._plc.write_area.side_effect = write
        manager = client.server.app["manager"]
        manager._adapter = adapter
        manager._connected = True
        manager._protocol = "s7"
        manager._roaster_key = "giesen_w45a_w60a"
        manager._capture_hardware_error = MagicMock()
        response = await client.post("/door-probe", json={"action": "stirrer_on"})
        assert response.status == 502
        assert adapter._plc.write_area.call_args.args[1:] == (2, 30, bytearray(2))
        assert adapter._plc.write_area.call_count == 3
        manager._capture_hardware_error.assert_called_once()

    async def test_missing_action_is_400(self, client):
        response = await client.post("/door-probe", json={})
        assert response.status == 400


def _w60a(manager, adapter, clock: list[float]) -> None:
    manager._adapter = adapter
    manager._connected = True
    manager._protocol = "s7"
    manager._roaster_key = "giesen_w45a_w60a"
    manager._connection_epoch = 2
    manager._door_clock = lambda: clock[0]
    manager._door_machine = ("giesen_w45a_w60a", "127.0.0.1")


AUTO_FILL = {"action": "fill_open", "connection_epoch": 2, "automatic": True}
AUTO_DISCHARGE = {"action": "discharge_open", "connection_epoch": 2, "automatic": True}


def _written_commands(adapter) -> list[int]:
    return [get_int(call.args[3], 0) for call in adapter._plc.write_area.call_args_list if call.args[1:3] == (2, 30)]


class TestDoorInterlockRule:
    @pytest.mark.parametrize(
        "action,earlier,floor",
        [("fill_open", "discharge_open", FILL_OPEN_AFTER_DISCHARGE_SECS), ("discharge_open", "fill_open", DISCHARGE_OPEN_AFTER_FILL_SECS)],
    )
    def test_automatic_open_waits_for_the_floor(self, action, earlier, floor):
        last = {earlier: 1000.0}
        assert door_interlock(action, automatic=True, now=1000.0 + floor - 0.1, last_opens=last)
        assert door_interlock(action, automatic=True, now=1000.0 + floor, last_opens=last) is None
        assert door_interlock(action, automatic=False, now=1000.0, last_opens=last) is None
        assert door_interlock(action, automatic=True, now=1000.0, last_opens={action: 1000.0}) is None

    @pytest.mark.parametrize("action", ["fill_close", "discharge_close", "read", "cooling_on"])
    def test_other_actions_are_never_blocked(self, action):
        assert door_interlock(action, automatic=True, now=0.0, last_opens={"fill_open": 0.0, "discharge_open": 0.0}) is None


class TestDoorInterlockRoute:
    @pytest.mark.parametrize(
        "earlier,action,floor,command",
        [("discharge_open", "fill_open", 60.0, 1), ("fill_open", "discharge_open", 180.0, 5)],
    )
    async def test_automatic_open_is_409_until_the_floor_passes(self, client, earlier, action, floor, command):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        clock = [1000.0]
        _w60a(manager, adapter, clock)
        assert (await client.post("/door-probe", json={"action": earlier})).status == 200
        clock[0] = 1000.0 + floor - 0.1
        rejected = await client.post("/door-probe", json={"action": action, "connection_epoch": 2, "automatic": True})
        assert rejected.status == 409
        assert f"{floor:.0f}초" in (await rejected.json())["error"]
        clock[0] = 1000.0 + floor
        allowed = await client.post("/door-probe", json={"action": action, "connection_epoch": 2, "automatic": True})
        assert allowed.status == 200
        assert _written_commands(adapter) == [{1: 5, 5: 1}[command], command]

    @pytest.mark.parametrize("earlier,action", [("discharge_open", "fill_open"), ("fill_open", "discharge_open")])
    async def test_untagged_manual_open_is_unaffected(self, client, earlier, action):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        _w60a(manager, adapter, [1000.0])
        assert (await client.post("/door-probe", json={"action": earlier, "connection_epoch": 2, "automatic": True})).status == 200
        response = await client.post("/door-probe", json={"action": action})
        assert response.status == 200
        assert adapter._plc.write_area.call_count == 2

    async def test_manual_hopper_button_sends_an_epoch_but_is_not_automatic(self, client):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        _w60a(manager, adapter, [1000.0])
        assert (await client.post("/door-probe", json={"action": "discharge_open"})).status == 200
        response = await client.post("/door-probe", json={"action": "fill_open", "connection_epoch": 2})
        assert response.status == 200
        assert _written_commands(adapter) == [5, 1]

    @pytest.mark.parametrize(
        "body",
        [
            {"action": "fill_open", "automatic": True},
            {"action": "fill_open", "connection_epoch": 2, "automatic": False},
            {"action": "fill_close", "connection_epoch": 2, "automatic": True},
        ],
    )
    async def test_automatic_flag_is_only_true_with_an_epoch_on_an_open(self, client, body):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        _w60a(manager, adapter, [1000.0])
        assert (await client.post("/door-probe", json=body)).status == 400
        assert adapter._plc.write_area.call_count == 0

    @pytest.mark.parametrize("body", [{"action": "discharge_open"}, AUTO_DISCHARGE])
    async def test_failure_before_the_write_starts_no_floor(self, client, body):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        adapter._plc.read_area.side_effect = OSError("test read failure")
        clock = [1000.0]
        _w60a(manager, adapter, clock)
        manager._capture_hardware_error = MagicMock()
        assert (await client.post("/door-probe", json=body)).status == 502
        adapter._plc.read_area.side_effect = None
        adapter._plc.read_area.return_value = bytearray(2)
        clock[0] = 1001.0
        assert (await client.post("/door-probe", json=AUTO_FILL)).status == 200

    @pytest.mark.parametrize("body", [{"action": "discharge_open"}, AUTO_DISCHARGE])
    async def test_failure_at_the_write_keeps_the_floor(self, client, body):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        store = adapter._plc.write_area.side_effect

        def write(*args):
            store(*args)
            raise TimeoutError("recv timeout after send")

        adapter._plc.write_area.side_effect = write
        clock = [1000.0]
        _w60a(manager, adapter, clock)
        manager._capture_hardware_error = MagicMock()
        assert (await client.post("/door-probe", json=body)).status == 502
        adapter._plc.write_area.side_effect = store
        clock[0] = 1001.0
        assert (await client.post("/door-probe", json=AUTO_FILL)).status == 409
        assert _written_commands(adapter) == [5]

    async def test_open_that_reached_the_write_is_never_refused_by_the_interlock(self, client):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        clock = [1000.0]
        _w60a(manager, adapter, clock)
        store = adapter._plc.write_area.side_effect

        def write(*args):
            store(*args)
            manager._door_opens["discharge_open"] = clock[0]

        adapter._plc.write_area.side_effect = write
        assert (await client.post("/door-probe", json=AUTO_FILL)).status == 200
        adapter._plc.write_area.side_effect = store
        clock[0] = 1010.0
        rejected = await client.post("/door-probe", json=AUTO_DISCHARGE)
        assert rejected.status == 409
        assert "180초" in (await rejected.json())["error"]
        assert _written_commands(adapter) == [1]

    async def test_write_error_with_an_open_landing_meanwhile_is_still_a_hardware_error(self, client):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        _w60a(manager, adapter, [1000.0])
        capture = MagicMock()
        manager._capture_hardware_error = capture

        def write(*_args):
            manager._door_opens["discharge_open"] = 1000.0
            raise OSError("write failed")

        adapter._plc.write_area.side_effect = write
        response = await client.post("/door-probe", json=AUTO_FILL)
        assert response.status == 502
        assert "초" not in (await response.json())["error"]
        assert capture.call_count == 1
        assert "fill_open" in manager._door_opens

    async def test_concurrent_failures_before_the_write_leave_no_stamp(self, client):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        adapter._plc.read_area.side_effect = OSError("down")
        clock = [1000.0]
        _w60a(manager, adapter, clock)
        manager._capture_hardware_error = MagicMock()
        responses = await asyncio.gather(*[client.post("/door-probe", json={"action": "discharge_open"}) for _ in range(2)])
        assert [r.status for r in responses] == [502, 502]
        assert manager._door_opens == {}

    async def test_request_cancelled_before_its_write_leaves_no_stamp(self, client):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        _w60a(manager, adapter, [1000.0])
        adapter._io_lock.acquire()
        pending = asyncio.create_task(manager.door_probe("discharge_open", expected_epoch=2, automatic=True))
        await asyncio.sleep(0.05)
        pending.cancel()
        with pytest.raises(asyncio.CancelledError):
            await pending
        adapter._io_lock.release()
        await asyncio.sleep(0.05)
        assert _written_commands(adapter) == []
        assert manager._door_opens == {}

    async def test_floor_survives_a_reconnect_to_the_same_machine(self, client):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        clock = [1000.0]
        _w60a(manager, adapter, clock)
        assert (await client.post("/door-probe", json=AUTO_DISCHARGE)).status == 200
        manager._connection_epoch = 3
        clock[0] = 1005.0
        response = await client.post("/door-probe", json={**AUTO_FILL, "connection_epoch": 3})
        assert response.status == 409
        assert _written_commands(adapter) == [5]

    async def test_connect_keeps_the_floor_for_the_same_machine_and_clears_it_for_another(self, client):
        manager = client.server.app["manager"]
        clock = [1000.0]
        manager._door_clock = lambda: clock[0]

        async def auto_open(action: str) -> int:
            body = {"action": action, "connection_epoch": manager._connection_epoch, "automatic": True}
            return (await client.post("/door-probe", json=body)).status

        await manager.connect("virtual", {})
        assert await auto_open("fill_open") == 200
        await manager.disconnect()
        await manager.connect("virtual", {})
        clock[0] = 1005.0
        assert await auto_open("discharge_open") == 409
        manager._door_machine = ("giesen_w45a_w60a", "192.0.2.1")
        await manager.connect("virtual", {})
        assert await auto_open("discharge_open") == 200
        await manager.disconnect()

    async def test_simulator_reset_clears_the_floor(self, client):
        manager = client.server.app["manager"]
        clock = [1000.0]
        manager._door_clock = lambda: clock[0]
        await manager.connect("virtual", {})
        body = {"action": "discharge_open", "connection_epoch": manager._connection_epoch, "automatic": True}
        assert (await client.post("/door-probe", json=body)).status == 200
        await manager.reset_roast()
        body = {"action": "fill_open", "connection_epoch": manager._connection_epoch, "automatic": True}
        assert (await client.post("/door-probe", json=body)).status == 200
        await manager.disconnect()

    async def test_real_machine_reset_keeps_the_floor(self, client):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        _w60a(manager, adapter, [1000.0])
        assert (await client.post("/door-probe", json={"action": "discharge_open"})).status == 200
        await manager.reset_roast()
        assert (await client.post("/door-probe", json=AUTO_FILL)).status == 409

    async def test_queued_automatic_open_is_rechecked_under_io_lock_before_any_read(self, client):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        _w60a(manager, adapter, [1000.0])
        parked = threading.Event()
        release = threading.Event()
        first = [True]

        class ParkFirstLock:
            def acquire(self, **_kwargs):
                if first[0]:
                    first[0] = False
                    parked.set()
                    release.wait(2)
                return True

            def release(self):
                pass

        adapter._io_lock = ParkFirstLock()
        queued = asyncio.create_task(client.post("/door-probe", json=AUTO_FILL))
        assert await asyncio.to_thread(parked.wait, 2)
        assert (await client.post("/door-probe", json={"action": "discharge_open"})).status == 200
        release.set()
        rejected = await queued
        assert rejected.status == 409
        assert "60초" in (await rejected.json())["error"]
        assert _written_commands(adapter) == [5]
        assert adapter._plc.read_area.call_count == 1

    async def test_simulator_follows_the_same_interlock(self, client):
        from adapters.virtual import VirtualMachineAdapter

        manager = client.server.app["manager"]
        adapter = VirtualMachineAdapter()
        await adapter.connect()
        clock = [1000.0]
        _w60a(manager, adapter, clock)
        manager._protocol = "virtual"
        manager._roaster_key = "virtual"
        assert (await client.post("/door-probe", json={"action": "fill_open", "connection_epoch": 2, "automatic": True})).status == 200
        clock[0] = 1179.0
        assert (await client.post("/door-probe", json={"action": "discharge_open", "connection_epoch": 2, "automatic": True})).status == 409
        assert adapter._door_command == 1
        clock[0] = 1180.0
        assert (await client.post("/door-probe", json={"action": "discharge_open", "connection_epoch": 2, "automatic": True})).status == 200
        assert adapter._door_command == 5

    async def test_open_written_before_a_failed_liveness_check_keeps_its_floor(self, client):
        manager = client.server.app["manager"]
        adapter = _adapter({})
        clock = [1000.0]
        _w60a(manager, adapter, clock)
        store = adapter._plc.write_area.side_effect

        def write(*args):
            store(*args)
            manager._pid = SimpleNamespace(state=lambda: {"state": "running"}, runs_until_charge=False)

        adapter._plc.write_area.side_effect = write
        assert (await client.post("/door-probe", json={"action": "discharge_open", "connection_epoch": 2, "automatic": True})).status == 409
        manager._pid = None
        adapter._plc.write_area.side_effect = store
        clock[0] = 1001.0
        response = await client.post("/door-probe", json={"action": "fill_open", "connection_epoch": 2, "automatic": True})
        assert response.status == 409
        assert _written_commands(adapter) == [5]
