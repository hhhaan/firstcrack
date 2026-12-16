"""Sensor snapshots stay bounded, private and local to one existing error event."""
import gzip
import json
from unittest.mock import MagicMock, patch

import pytest
import sentry_sdk
from sentry_sdk.transport import Transport

import config
from .conftest import FakeAdapter, make_reading
from diagnostic_capture import (
    ATTACHMENT_FILENAME, COOLDOWN_SECONDS, DiagnosticCapture, MAX_FRAMES,
    MAX_GZIP_BYTES, MAX_JSON_BYTES,
)


def payload(**changes):
    return {"bt": 150.0, "et": 200.0, "ror": 5.0,
            "stale": False, "reconnecting": False, **changes}


def decode(data):
    assert len(data) <= MAX_GZIP_BYTES
    raw = gzip.decompress(data)
    assert len(raw) <= MAX_JSON_BYTES
    return json.loads(raw)


def test_ring_evicts_by_age_and_frame_count_and_rebases_relative_time():
    ring = DiagnosticCapture()
    for i in range(400):
        ring.record(payload(), 1000 + i / 10)
    report = decode(ring.attachment("slow_sensor_read", 1039.9))
    assert report["version"] == 1
    assert report["event"] == "slow_sensor_read"
    assert len(report["frames"]) == MAX_FRAMES
    assert report["frames"][0]["t"] == 0
    times = [f["t"] for f in report["frames"]]
    assert times == sorted(times)
    assert times[-1] <= 30_000
    assert ring.attachment("reconnect_failed", 1070) is None
    assert not ring.frames


def test_thirty_second_window_retains_boundary():
    ring = DiagnosticCapture()
    for i in range(32):
        ring.record(payload(bt=i + 100), 100 + i)
    frames = decode(ring.attachment("read_failed_disconnected", 131))["frames"]
    assert len(frames) == 31
    assert frames[0]["bt"] == 101
    assert frames[-1]["t"] == 30_000


def test_stale_values_without_recent_genuine_sample_are_not_relevant():
    ring = DiagnosticCapture()
    ring.record(payload(), 0)
    ring.record(payload(stale=True), 31)
    assert ring.attachment("read_failed_disconnected", 31) is None


def test_allowlist_copies_primitives_only_and_scrubs_nonfinite_values():
    ring = DiagnosticCapture()
    source = payload(bt=151.0, et=float("nan"), ror=float("inf"),
                     host="192.168.1.1", label="private", heater=42,
                     recipe={"name": "private"}, exception=OSError("private"),
                     timestamp=123456789, user="private", settings="private")
    ring.record(source, 123456789)
    source["bt"] = 999
    ring.record(payload(bt=True, et="private", ror=10**10000,
                        stale="private", reconnecting=1), 123456790)
    frames = decode(ring.attachment("read_failed_disconnected", 123456790))["frames"]
    assert frames == [
        {"t": 0, "bt": 151.0, "et": None, "ror": None, "stale": False, "reconnecting": False},
        {"t": 1000, "bt": None, "et": None, "ror": None, "stale": False, "reconnecting": False},
    ]
    assert set(ring.frames[0][1]) == {"bt", "et", "ror", "stale", "reconnecting"}


def test_only_relevant_events_and_first_read_terminal_exception():
    ring = DiagnosticCapture()
    assert ring.attachment("first_read_failed", 0) is None
    ring.record(payload(bt=None, et=None, ror=0, reconnecting=True), 0)
    assert ring.attachment("reconnect_failed", 0) is None
    report = decode(ring.attachment("first_read_failed", 0))
    assert report["frames"] == [{"t": 0, "bt": None, "et": None, "ror": None,
                                  "stale": False, "reconnecting": True}]
    ring.record(payload(), 1)
    assert ring.attachment("control_write_failed", 1) is None
    assert ring.attachment("connect_failed", 1) is None


def test_attachment_cooldown_and_connection_reset():
    ring = DiagnosticCapture()
    ring.record(payload(), 0)
    assert ring.attachment("slow_sensor_read", 0)
    assert ring.attachment("slow_sensor_read", 1) is None
    assert ring.attachment("read_failed_disconnected", 1)
    ring.clear_frames()
    ring.record(payload(), 10)
    assert ring.attachment("slow_sensor_read", 10) is None
    ring.record(payload(), COOLDOWN_SECONDS)
    assert ring.attachment("slow_sensor_read", COOLDOWN_SECONDS)
    ring = DiagnosticCapture()
    ring.record(payload(), COOLDOWN_SECONDS + 1)
    assert ring.attachment("slow_sensor_read", COOLDOWN_SECONDS + 1)


def test_serialization_and_compressed_size_limits_fail_closed(monkeypatch):
    ring = DiagnosticCapture()
    ring.record(payload(), 0)
    monkeypatch.setattr("diagnostic_capture.MAX_JSON_BYTES", 1)
    assert ring.attachment("slow_sensor_read", 0) is None
    monkeypatch.setattr("diagnostic_capture.MAX_JSON_BYTES", MAX_JSON_BYTES)
    monkeypatch.setattr("diagnostic_capture.MAX_GZIP_BYTES", 1)
    assert ring.attachment("slow_sensor_read", 0) is None


@pytest.fixture(autouse=True)
def no_notification_network():
    with patch("slack_notify.notify_hardware_error"):
        yield


class RecordingTransport(Transport):
    def __init__(self, options):
        super().__init__(options)
        self.envelopes = []

    def capture_envelope(self, envelope):
        self.envelopes.append(envelope)


async def test_real_sdk_attachment_only_on_existing_event_and_never_leaks(manager):
    client = sentry_sdk.Client(
        dsn="https://public@example.invalid/1", transport=RecordingTransport,
        default_integrations=False, send_client_reports=False,
    )
    manager._record_diagnostic(payload())
    with sentry_sdk.new_scope() as scope:
        scope.set_client(client)
        manager._capture_hardware_error(OSError("synthetic"), "read_failed_disconnected")
        manager._capture_hardware_error(OSError("synthetic2"), "read_failed_disconnected")
        manager._capture_hardware_error(OSError("synthetic3"), "control_write_failed")
        scope.capture_message("unrelated")
    envelopes = client.transport.envelopes
    # The repeated read_failed_disconnected falls inside the duplicate window and is not sent.
    assert len(envelopes) == 3
    assert [len(e.items) for e in envelopes] == [2, 1, 1]
    attachment = envelopes[0].items[1]
    assert attachment.headers["filename"] == ATTACHMENT_FILENAME
    assert attachment.headers["content_type"] == "application/gzip"
    assert decode(attachment.payload.get_bytes())["event"] == "read_failed_disconnected"
    client.close()


async def test_stale_and_terminal_frames_exist_before_error_capture(manager, monkeypatch):
    monkeypatch.setattr(config, "STALE_TOLERANCE_READS", 1)
    manager._adapter = FakeAdapter([make_reading()])
    manager._connected = True
    scope = MagicMock()
    with patch("manager.sentry_sdk.new_scope") as new_scope:
        new_scope.return_value.__enter__.return_value = scope
        await manager.read_temperatures()
        stale = await manager.read_temperatures()
        terminal = await manager.read_temperatures()
    assert stale["stale"] is True
    assert terminal["bt"] is None
    frames = decode(scope.add_attachment.call_args.kwargs["bytes"])["frames"]
    assert len(frames) == 3
    assert frames[0]["bt"] == 150.0
    assert frames[1]["stale"] is True
    assert frames[-1]["bt"] is None
    assert frames[-1]["ror"] is None
    assert frames[-1]["reconnecting"] is True
    assert scope.capture_exception.call_count == 1


async def test_failed_first_read_attaches_terminal_frame(manager):
    manager._adapter = FakeAdapter()
    manager._connected = True
    scope = MagicMock()
    with patch("manager.sentry_sdk.new_scope") as new_scope:
        new_scope.return_value.__enter__.return_value = scope
        result = await manager.read_temperatures()
    report = decode(scope.add_attachment.call_args.kwargs["bytes"])
    assert report["event"] == "first_read_failed"
    assert len(report["frames"]) == 1
    assert report["frames"][0]["bt"] is result["bt"] is None


async def test_record_and_attachment_errors_do_not_change_read_or_report(manager, monkeypatch):
    manager._adapter = FakeAdapter([make_reading()])
    manager._connected = True
    monkeypatch.setattr(manager._diagnostics, "record", MagicMock(side_effect=RuntimeError("synthetic")))
    assert (await manager.read_temperatures())["bt"] == 150
    monkeypatch.setattr(manager._diagnostics, "attachment", MagicMock(side_effect=RuntimeError("synthetic")))
    scope = MagicMock()
    with patch("manager.sentry_sdk.new_scope") as new_scope:
        new_scope.return_value.__enter__.return_value = scope
        manager._capture_hardware_error(OSError("synthetic"), "slow_sensor_read")
    scope.capture_exception.assert_called_once()
    scope.add_attachment.assert_not_called()


async def test_sdk_attachment_failure_does_not_prevent_capture(manager):
    manager._record_diagnostic(payload())
    scope = MagicMock()
    scope.add_attachment.side_effect = RuntimeError("synthetic")
    with patch("manager.sentry_sdk.new_scope") as new_scope:
        new_scope.return_value.__enter__.return_value = scope
        manager._capture_hardware_error(OSError("synthetic"), "slow_sensor_read")
    scope.capture_exception.assert_called_once()


async def test_slow_read_snapshot_includes_the_triggering_sample(manager, monkeypatch):
    monkeypatch.setattr(config, "SLOW_READ_WINDOW", 1)
    monkeypatch.setattr(config, "SLOW_READ_S", -1)
    manager._adapter = FakeAdapter([make_reading(bt=123)])
    manager._connected = True
    scope = MagicMock()
    with patch("manager.sentry_sdk.new_scope") as new_scope:
        new_scope.return_value.__enter__.return_value = scope
        await manager.read_temperatures()
    report = decode(scope.add_attachment.call_args.kwargs["bytes"])
    assert report["event"] == "slow_sensor_read"
    assert report["frames"][0]["bt"] == 123


async def test_reconnect_failure_attaches_only_recent_sensor_frames_once(manager, monkeypatch):
    monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0])
    manager._record_diagnostic(payload())
    adapter = FakeAdapter(connect_exc=OSError("synthetic"))
    manager._adapter = adapter
    scope = MagicMock()
    failures = 0

    async def connect_then_recover():
        nonlocal failures
        failures += 1
        if failures <= 2:
            raise OSError("synthetic")

    adapter.connect = connect_then_recover
    with patch("manager.sentry_sdk.new_scope") as new_scope:
        new_scope.return_value.__enter__.return_value = scope
        await manager._reconnect_loop()
    scope.capture_exception.assert_called_once()
    scope.add_attachment.assert_called_once()
    report = decode(scope.add_attachment.call_args.kwargs["bytes"])
    assert report["event"] == "reconnect_failed"
    assert report["frames"][0]["bt"] == 150
    assert report["frames"][-1]["bt"] is None
    assert report["frames"][-1]["reconnecting"] is True
    assert not manager._diagnostics.frames


async def test_new_connection_failed_connect_and_disconnect_discard_prior_frames(manager):
    manager._record_diagnostic(payload(bt=222))
    with patch("manager.make_adapter", return_value=FakeAdapter(connect_exc=OSError("synthetic"))):
        await manager.connect("virtual", {})
    assert not manager._diagnostics.frames
    with patch("manager.make_adapter", return_value=FakeAdapter([make_reading(bt=100)])):
        await manager.connect("virtual", {})
    await manager.read_temperatures()
    assert [f["bt"] for _, f in manager._diagnostics.frames] == [100]
    await manager.disconnect()
    assert not manager._diagnostics.frames


async def test_reconnect_clears_ring_and_skips_previous_link_stale_values(manager, monkeypatch):
    monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0])
    manager._adapter = FakeAdapter([make_reading(bt=222)])
    manager._connected = True
    await manager.read_temperatures()
    manager._connected = False
    await manager._reconnect_loop()
    assert not manager._diagnostics.frames
    # The baseline response may hold old values; diagnostics must not record them as this link.
    assert (await manager.read_temperatures())["stale"] is True
    assert not manager._diagnostics.frames


async def test_mismatching_epoch_never_records_or_attaches(manager):
    manager._record_diagnostic(payload(bt=222))
    manager._record_diagnostic(payload(bt=999), manager._connection_epoch - 1)
    assert [f["bt"] for _, f in manager._diagnostics.frames] == [222]
    scope = MagicMock()
    with patch("manager.sentry_sdk.new_scope") as new_scope:
        new_scope.return_value.__enter__.return_value = scope
        manager._capture_hardware_error(
            OSError("synthetic"), "read_failed_disconnected",
            diagnostic_epoch=manager._connection_epoch - 1,
        )
    scope.add_attachment.assert_not_called()
    scope.capture_exception.assert_called_once()
