"""Environmental evidence is passive, bounded and contains no native identities."""
import asyncio
import errno
import json
import threading
import time
from types import SimpleNamespace
from unittest.mock import MagicMock, patch

import pytest
import sentry_sdk
import usb.core

from connection_environment import ConnectionEnvironment, _SCAN_LOCK, _scan_serial_ports
from manager import RoasterManager
from sentry_config import before_send
from tests.conftest import FakeAdapter, make_reading
from tests.test_diagnostic_capture import RecordingTransport


def test_serial_reenumeration_and_replacement_never_emit_addresses_or_serials():
    evidence = ConnectionEnvironment("modbus", {"mode": "rtu", "comport": "/private/port-A"})
    identity = (1027, 24577, "private-serial", "private-interface")
    sampled = time.monotonic()
    evidence.observe_ports(sampled, "/private/port-A", [("/private/port-A", identity)])
    evidence.observe_ports(sampled, "/private/port-A", [])
    evidence.observe_ports(sampled, "/private/port-A", [("/private/port-B", identity)])
    assert evidence.context()["serial_presence"] == "port_changed"
    evidence.observe_ports(sampled, "/private/port-A", [("/private/port-A", (7, 8, "replacement", None))])
    facts = evidence.context()
    assert facts["serial_presence"] == "selected_device_changed"
    assert [event["event"] for event in facts["serial_history"]] == [
        "selected_present", "selected_missing", "port_changed", "selected_device_changed",
    ]
    assert "private" not in json.dumps(facts)
    assert "replacement" not in json.dumps(facts)


@pytest.mark.parametrize("identity", [None, (1, 2, "duplicate", None)])
def test_missing_or_ambiguous_identity_never_guesses_a_move(identity):
    evidence = ConnectionEnvironment("tc4", {"comport": "COM1"})
    ports = [("COM1", identity), ("COM2", identity)]
    evidence.observe_ports(time.monotonic(), "COM1", ports)
    evidence.observe_ports(time.monotonic(), "COM1", ports[1:])
    assert evidence.context()["serial_presence"] == ("selected_missing" if identity is None else "identity_ambiguous")


@pytest.mark.parametrize("protocol,mode,transport,scan", [
    ("virtual", "rtu", "virtual", False), ("s7", "rtu", "tcp", False),
    ("modbus", "udp", "udp", False), ("modbus", "tcp", "tcp", False),
    ("modbus", "ascii", "serial", True), ("modbus", "rtu", "serial", True),
    ("santoker_rx", "ble", "ble", False), ("santoker_rx", "tcp", "tcp", False),
    ("kaleido", "Serial", "serial", True), ("kaleido", "TCP", "tcp", False),
    ("phidget_modbus", "rtu", "mixed", True), ("phidget_modbus", "tcp", "mixed", False),
    ("aillio_r2", "rtu", "usb", False), ("phidget", "rtu", "usb", False),
])
def test_only_actual_serial_transports_scan(protocol, mode, transport, scan):
    evidence = ConnectionEnvironment(protocol, {"mode": mode, "comport": "COM1"})
    assert evidence.transport == transport
    assert bool(evidence._selected) is scan


def test_remote_phidget_is_network_not_usb():
    assert ConnectionEnvironment("phidget", {"server_host": "private"}).transport == "tcp"


def test_scan_is_metadata_only_resolves_aliases_and_fails_closed(tmp_path):
    port = tmp_path / "device"
    port.touch()
    alias = tmp_path / "alias"
    alias.symlink_to(port)
    info = SimpleNamespace(device=str(port), vid=1, pid=2, serial_number="private", interface=None)
    with patch("serial.tools.list_ports.comports", return_value=[info]), patch("serial.Serial") as opened:
        sampled, selected, ports = _scan_serial_ports(str(alias))
    assert sampled <= time.monotonic()
    assert selected == ports[0][0] == str(port)
    opened.assert_not_called()
    with patch("serial.tools.list_ports.comports", side_effect=RuntimeError("private device path")):
        assert _scan_serial_ports(str(port))[1:] == (None, [])
    with _SCAN_LOCK:
        assert _scan_serial_ports(str(port)) is None


async def test_background_scan_consumed_immediately_and_stays_off_event_loop(monkeypatch):
    evidence = ConnectionEnvironment("tc4", {"comport": "COM1"})
    main_thread = threading.get_ident()
    calls = []

    def scan(_selected):
        calls.append(threading.get_ident())
        return time.monotonic() - 3, "COM1", []

    monkeypatch.setattr("connection_environment._scan_serial_ports", scan)
    task = asyncio.create_task(evidence.monitor())
    try:
        async def observed():
            while evidence.context()["serial_presence"] == "not_observed":
                await asyncio.sleep(0)
        await asyncio.wait_for(observed(), timeout=0.5)
        assert evidence.context()["serial_sample_age_ms"] >= 3000
        assert calls and all(thread != main_thread for thread in calls)
    finally:
        task.cancel()
        await asyncio.gather(task, return_exceptions=True)


async def test_cancelled_scan_does_not_queue_workers_or_leave_unhandled_errors():
    started, release = threading.Event(), threading.Event()
    def native_scan():
        started.set()
        release.wait(2)
        raise RuntimeError("private native exception after cancellation")
    evidence = ConnectionEnvironment("tc4", {"comport": "COM1"})
    with patch("serial.tools.list_ports.comports", side_effect=native_scan):
        task = asyncio.create_task(evidence.monitor())
        try:
            assert await asyncio.to_thread(started.wait, 1)
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)
            assert _scan_serial_ports("COM1") is None
        finally:
            release.set()
            async def finished():
                while _SCAN_LOCK.locked():
                    await asyncio.sleep(0)
            await asyncio.wait_for(finished(), 1)


def test_scheduler_gap_and_wall_clock_correction_do_not_claim_os_sleep(monkeypatch):
    clock = SimpleNamespace(monotonic=lambda: 100, time=lambda: 1000)
    monkeypatch.setattr("connection_environment.time", clock)
    evidence = ConnectionEnvironment("s7")
    clock.monotonic = lambda: 112
    clock.time = lambda: 1012
    evidence.observe_clock()
    clock.monotonic = lambda: 114
    clock.time = lambda: 1114
    facts = evidence.context()
    assert [event["event"] for event in facts["clock_gaps"]] == ["scheduler_gap", "wall_clock_divergence"]
    assert "sleep" not in json.dumps(facts)


def test_passive_io_and_usb_causes_are_bounded_and_never_infer_detach():
    evidence = ConnectionEnvironment("aillio_r2")
    wrapped = ConnectionError("private device")
    wrapped.__cause__ = usb.core.USBError("private serial", errno=errno.ENODEV, error_code=-4)
    for _ in range(100):
        evidence.note_io("read", 0.25)
        evidence.note_io("connect", 5, TimeoutError("private host"))
    evidence.note_io("read", 0.1, wrapped)
    facts = evidence.context()
    assert len(facts["adapter_io"]) == 20
    assert facts["adapter_io"][-2]["outcome"] == "timeout"
    assert facts["adapter_io"][-2]["duration_ms"] == 5000
    assert facts["usb_failures"][-1]["reason"] == "device_unavailable"
    assert "private" not in json.dumps(facts)
    assert "detach" not in json.dumps(facts)
    evidence.note_io("read", 0.1, wrapped)
    assert len(evidence.context()["usb_failures"]) == 1
    evidence.note_io("read", 0.1)
    evidence.note_io("read", 0.1, wrapped)
    assert len(evidence.context()["usb_failures"]) == 2


async def test_real_sentry_scrubber_preserves_flat_history_on_all_incident_events(manager):
    manager._protocol = "tc4"
    manager._environment = ConnectionEnvironment("tc4", {"comport": "private"})
    manager._environment.observe_ports(time.monotonic(), "private", [])
    manager._environment.note_io("read", 5, TimeoutError())
    manager._begin_connection_incident(TimeoutError(), "first_read_failed", time.monotonic() - 61)
    client = sentry_sdk.Client(
        dsn="https://public@example.invalid/1", transport=RecordingTransport,
        default_integrations=False, send_client_reports=False, before_send=before_send,
    )
    with patch("slack_notify.notify_hardware_error"), sentry_sdk.new_scope() as scope:
        scope.set_client(client)
        manager._capture_hardware_error(TimeoutError(), "first_read_failed", once=True)
        manager._record_prolonged_connection()
        manager._record_connection_recovery(make_reading())
    events = [item.payload.json for envelope in client.transport.envelopes for item in envelope.items if item.headers["type"] == "event"]
    assert len(events) == 3
    for event in events:
        facts = event["contexts"]["connection_environment"]
        assert facts["serial_history"][0]["event"] == "selected_missing"
        assert facts["adapter_io"][0]["outcome"] == "timeout"
        assert "private" not in json.dumps(facts)
    client.close()


async def test_failed_connect_stops_monitor_and_new_machine_discards_old_context(manager):
    failed = FakeAdapter(connect_exc=TimeoutError())
    with patch("manager.make_adapter", return_value=failed), patch("slack_notify.notify_hardware_error"):
        await manager.connect("giesen_w45a_w60a", {})
    assert manager._environment_task is None
    assert manager._environment.context()["adapter_io"][-1]["outcome"] == "timeout"
    old = manager._environment
    with patch("manager.make_adapter", return_value=FakeAdapter()):
        await manager.connect("virtual", {})
    assert manager._environment is not old
    assert manager._environment.context()["transport"] == "virtual"
    assert len(manager._environment.context()["adapter_io"]) == 1
    await manager.disconnect()
    assert manager._environment_task is None


async def test_disconnect_invalidates_connection_before_waiting_for_diagnostics(manager):
    manager._adapter, manager._connected = FakeAdapter(), True
    initial_epoch = manager._connection_epoch
    stopped, release = asyncio.Event(), asyncio.Event()
    async def stop_monitor():
        stopped.set()
        await release.wait()
    with patch.object(manager, "_stop_environment_monitor", side_effect=stop_monitor):
        task = asyncio.create_task(manager.disconnect())
        await stopped.wait()
        assert manager._connected is False
        assert manager._connection_epoch == initial_epoch + 1
        release.set()
        await task
