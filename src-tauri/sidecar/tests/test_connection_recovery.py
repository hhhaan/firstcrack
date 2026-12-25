"""Incident lifecycle observes existing I/O; a handshake is not sensor recovery."""
import asyncio
import time
from unittest.mock import AsyncMock, MagicMock, patch

import config
import pytest
from manager import SensorReadError
from tests.conftest import FakeAdapter, make_reading


@pytest.fixture
def scope():
    with patch("manager.sentry_sdk.new_scope") as new_scope, patch("slack_notify.notify_hardware_error"):
        scope = MagicMock()
        new_scope.return_value.__enter__.return_value = scope
        yield scope


def connected(manager, *outcomes):
    adapter = FakeAdapter()
    pending = iter(outcomes)

    async def read():
        outcome = next(pending)
        if isinstance(outcome, BaseException):
            raise outcome
        return outcome() if callable(outcome) else outcome

    adapter.read = AsyncMock(side_effect=read)
    manager._adapter, manager._connected = adapter, True
    manager._protocol, manager._roaster_key = "s7", "giesen_w1"
    return adapter


def incident_context(scope):
    return [args[0][1] for args in scope.set_context.call_args_list
            if args[0][0] == "connection_incident"][-1]


async def test_recovery_waits_for_fresh_valid_acquisition_and_emits_once(manager, monkeypatch, scope):
    monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0])
    # The adapter can return an old valid cache even after a new transport handshake.
    cached = make_reading()
    connected(manager, cached, SensorReadError("invalid BT"), cached, make_reading, make_reading)
    monkeypatch.setattr(config, "STALE_TOLERANCE_READS", 0)
    await manager.read_temperatures()
    failed = await manager.read_temperatures()
    incident = manager._connection_incident
    assert failed["incident_id"] == manager.status()["incident_id"] == incident.incident_id
    await manager._reconnect_task
    assert incident.reconnect_attempts == 1
    assert incident.transport_restored_at is not None
    assert (await manager.read_temperatures())["incident_id"] == incident.incident_id
    scope.capture_message.assert_not_called()
    recovered = await manager.read_temperatures()
    assert "incident_id" not in recovered
    assert "incident_id" not in manager._last_good
    assert "incident_id" not in manager.status()
    scope.capture_message.assert_called_once_with("Hardware readings recovered", level="info")
    facts = incident_context(scope)
    assert facts["incident_id"] == incident.incident_id
    assert facts["initial_reason"] == "invalid_bt"
    assert facts["duration_ms"] >= facts["transport_restored_ms"] >= 0
    assert facts["last_good_age_ms"] >= 0
    assert facts["fresh_read_validated"] is True
    assert facts["read_duration_ms"] >= 0
    assert manager._connection_incident is None
    assert not manager._connection_failures_sent
    await manager.read_temperatures()
    scope.capture_message.assert_called_once()


async def test_flapping_handshakes_and_retries_share_one_incident(manager, monkeypatch, scope):
    monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0])
    adapter = connected(manager, lambda: make_reading(bt=0), lambda: make_reading(bt=0), make_reading)
    adapter.connect = AsyncMock(side_effect=[TimeoutError(), ConnectionRefusedError(), None, None])
    first = await manager.read_temperatures()
    await manager._reconnect_task
    incident = manager._connection_incident
    assert incident.reconnect_attempts == 3
    assert incident.reconnect_failures == 2
    assert (await manager.read_temperatures())["incident_id"] == first["incident_id"]
    await manager._reconnect_task
    assert manager._connection_incident is incident
    assert incident.reconnect_attempts == 4
    scope.capture_message.assert_not_called()
    assert scope.capture_exception.call_count == 3
    await manager.read_temperatures()
    scope.capture_message.assert_called_once()
    assert incident_context(scope)["reconnect_failures"] == 2


async def test_stale_after_handshake_keeps_threshold_against_pre_handshake_cache(manager, monkeypatch, scope):
    monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0])
    monkeypatch.setattr(config, "STALE_TOLERANCE_READS", 0)
    cached = []
    connected(manager, make_reading, TimeoutError(), TimeoutError(), lambda: cached[0], make_reading)
    await manager.read_temperatures()
    await manager.read_temperatures()
    incident = manager._connection_incident
    await manager._reconnect_task
    restored = incident.transport_restored_at
    cached.append(make_reading(ts=(incident.last_good_timestamp + restored) / 2))
    monkeypatch.setattr(config, "STALE_TOLERANCE_READS", 3)
    assert (await manager.read_temperatures())["stale"] is True
    assert incident.transport_restored_at == restored
    assert "incident_id" in await manager.read_temperatures()
    scope.capture_message.assert_not_called()
    await manager.read_temperatures()
    scope.capture_message.assert_called_once()


async def test_changed_stage_is_reported_once_per_group_and_new_incident_can_repeat(manager, scope, monkeypatch):
    import sentry_config
    now = [0.0]
    monkeypatch.setattr(sentry_config.DUPLICATES, "_clock", lambda: now[0])
    manager._protocol = "s7"
    for _ in range(2):
        for stage in ("tcp_probe", "connect"):
            error = TimeoutError()
            error.s7_diagnostics = {"stage": stage}
            manager._begin_connection_incident(error, "reconnect_failed")
            manager._capture_hardware_error(error, "reconnect_failed", once=True)
    assert scope.capture_exception.call_count == 2
    old_id = manager._connection_incident.incident_id
    connected(manager, make_reading)
    await manager.read_temperatures()
    manager._begin_connection_incident(error, "reconnect_failed")
    manager._capture_hardware_error(error, "reconnect_failed", once=True)
    assert manager._connection_incident.incident_id != old_id
    # A flapping link opens a new incident within the duplicate window: no second issue event.
    assert scope.capture_exception.call_count == 2
    connected(manager, make_reading)
    await manager.read_temperatures()
    now[0] = sentry_config.DUPLICATE_WINDOW_S
    manager._begin_connection_incident(error, "reconnect_failed")
    manager._capture_hardware_error(error, "reconnect_failed", once=True)
    assert scope.capture_exception.call_count == 3


async def test_three_stale_reads_share_id_without_extra_issues_or_attachment_fields(manager, scope):
    connected(manager, make_reading, TimeoutError(), TimeoutError(), TimeoutError(), make_reading)
    await manager.read_temperatures()
    stale = [await manager.read_temperatures() for _ in range(3)]
    assert all(payload["stale"] for payload in stale)
    assert len({payload["incident_id"] for payload in stale}) == 1
    assert manager.status()["incident_id"] == stale[0]["incident_id"]
    assert all("incident_id" not in frame for _, frame in manager._diagnostics.frames)
    assert "incident_id" not in manager._last_good
    assert "incident_id" not in await manager.read_temperatures()
    scope.capture_message.assert_not_called()
    scope.capture_exception.assert_not_called()


async def test_manual_disconnect_and_new_machine_clear_incident_and_timing(manager, scope):
    connected(manager, make_reading)
    manager._begin_connection_incident(TimeoutError(), "read_failed_disconnected")
    manager._connect_duration_ms = 100
    manager._read_duration_ms = 50
    await manager.disconnect()
    assert manager._connection_incident is None
    assert manager._connect_duration_ms is None
    assert manager._read_duration_ms is None
    assert "incident_id" not in manager.status()
    connected(manager, make_reading)
    await manager.read_temperatures()
    scope.capture_message.assert_not_called()


async def test_slack_executor_keeps_original_machine_and_incident_snapshot(manager, scope):
    connected(manager)
    error = TimeoutError()
    manager._begin_connection_incident(error, "read_failed_disconnected")
    incident_id = manager._connection_incident.incident_id
    with patch("manager.asyncio.get_running_loop") as loop, patch("slack_notify.notify_hardware_error") as slack:
        manager._capture_hardware_error(error, "read_failed_disconnected", once=True)
        callback = loop.return_value.run_in_executor.call_args.args[1]
        manager._protocol, manager._roaster_key = "virtual", "virtual"
        manager._connection_incident = None
        callback()
    notification = slack.call_args.kwargs
    assert notification["protocol"] == "s7"
    assert notification["roaster"] == "giesen_w1"
    assert notification["diagnostics"]["incident_id"] == incident_id
    assert notification["diagnostics"]["failure_reason"] == "timeout"


@pytest.mark.parametrize("failure", [False, True])
async def test_previous_epoch_read_cannot_finish_or_mutate_incident(manager, scope, failure):
    started, release = asyncio.Event(), asyncio.Event()
    adapter = connected(manager)

    async def read():
        started.set()
        await release.wait()
        if failure:
            raise TimeoutError()
        return make_reading()

    adapter.read = read
    task = asyncio.create_task(manager.read_temperatures())
    await started.wait()
    manager._connection_epoch += 1
    manager._begin_connection_incident(TimeoutError(), "read_failed_disconnected")
    release.set()
    assert (await task)["bt"] is None
    assert manager._consecutive_errors == 0
    assert manager._last_good is None
    scope.capture_message.assert_not_called()
    scope.capture_exception.assert_not_called()


async def test_long_outage_escalates_once_without_slack_and_recovers(manager, scope):
    connected(manager, make_reading)
    manager._begin_connection_incident(TimeoutError(), "read_failed_disconnected", time.monotonic() - 61)
    incident = manager._connection_incident
    incident.reconnect_attempts, incident.reconnect_failures = 10, 9
    incident.failure_reported = True
    with patch("slack_notify.notify_hardware_error") as slack:
        manager._record_prolonged_connection()
        manager._record_prolonged_connection()
        slack.assert_not_called()
    scope.capture_message.assert_called_once_with(
        "Hardware readings unavailable for at least 60 seconds", level="warning",
    )
    facts = incident_context(scope)
    assert facts["duration_ms"] >= 60000
    assert facts["reconnect_attempts"] == 10
    await manager.read_temperatures()
    assert scope.capture_message.call_count == 2
    assert incident_context(scope)["incident_id"] == incident.incident_id


async def test_cached_stream_escalates_only_reported_outages_once(manager, scope):
    cached = make_reading(ts=time.monotonic() - 120)
    connected(manager, cached, cached, cached, cached)
    await manager.read_temperatures()
    manager._begin_connection_incident(TimeoutError(), "read_failed_disconnected", time.monotonic() - 61)
    incident = manager._connection_incident
    incident.transport_restored_at = time.monotonic() - 60
    await manager.read_temperatures()
    scope.capture_message.assert_not_called()
    incident.failure_reported = True
    with patch("slack_notify.notify_hardware_error") as slack:
        await manager.read_temperatures()
        await manager.read_temperatures()
        slack.assert_not_called()
    scope.capture_message.assert_called_once_with(
        "Hardware readings unavailable for at least 60 seconds", level="warning",
    )
    assert manager._connection_incident is incident


async def test_failed_retry_triggers_single_long_outage_escalation(manager, monkeypatch, scope):
    monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0])
    adapter = connected(manager)
    manager._connected = False
    manager._begin_connection_incident(TimeoutError(), "first_read_failed", time.monotonic() - 61)
    adapter.connect = AsyncMock(side_effect=[TimeoutError(), TimeoutError(), None])
    await manager._reconnect_loop()
    scope.capture_message.assert_called_once_with(
        "Hardware readings unavailable for at least 60 seconds", level="warning",
    )
    scope.capture_exception.assert_called_once()
    assert manager._connection_incident.reconnect_attempts == 3
    assert manager._connection_incident.reconnect_failures == 2


async def test_telemetry_failure_does_not_break_read_or_reconnect(manager, monkeypatch, scope):
    monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0])
    adapter = connected(manager, lambda: make_reading(bt=0), make_reading)
    adapter.connect = AsyncMock(side_effect=[TimeoutError(), None])
    with patch("manager.failure_tags", side_effect=RuntimeError("telemetry unavailable")):
        await manager.read_temperatures()
        await manager._reconnect_task
    assert adapter.connect.await_count == 2
    manager._begin_connection_incident(TimeoutError(), "first_read_failed")
    manager._connection_incident.failure_reported = True
    scope.capture_message.side_effect = RuntimeError("telemetry unavailable")
    assert (await manager.read_temperatures())["bt"] == 150
    assert manager._connection_incident is None


async def test_cancel_in_flight_reconnect_clears_incident_without_recovery(manager, monkeypatch, scope):
    monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0])
    adapter = connected(manager, lambda: make_reading(bt=0))
    adapter._connect_gate = asyncio.Event()
    await manager.read_temperatures()
    await asyncio.wait_for(adapter.connect_started.wait(), timeout=1)
    await asyncio.wait_for(manager.disconnect(), timeout=1)
    assert manager._connection_incident is None
    assert not manager._connection_failures_sent
    scope.capture_message.assert_not_called()


async def test_repeated_outages_within_window_send_one_failure_and_one_recovery(manager, monkeypatch, scope):
    """FC-A: a link that drops and recovers every few seconds must not send an event per cycle."""
    import slack_notify

    monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0])
    monkeypatch.setattr(config, "STALE_TOLERANCE_READS", 0)
    cycles = 5
    outcomes = [make_reading]
    for _ in range(cycles):
        outcomes += [SensorReadError("no response"), make_reading]
    connected(manager, *outcomes)
    await manager.read_temperatures()
    for _ in range(cycles):
        await manager.read_temperatures()
        await manager._reconnect_task
        await manager.read_temperatures()
        assert manager._connection_incident is None
    assert scope.capture_exception.call_count == 1
    scope.capture_message.assert_called_once_with("Hardware readings recovered", level="info")
    assert slack_notify.notify_hardware_error.call_count <= 1


async def test_device_not_found_before_charge_is_a_warning(manager, scope):
    from adapters.base import DeviceNotFound

    manager._protocol = "aillio_r1"
    manager._capture_hardware_error(DeviceNotFound("Aillio R1 not found."), "connect_failed")
    scope.set_level.assert_called_with("warning")
    scope.set_tag.assert_any_call("roast_active", "false")


async def test_device_not_found_after_charge_stays_an_error(manager, scope):
    from adapters.base import DeviceNotFound

    manager._protocol = "aillio_r1"
    await manager.start_roast()
    manager._capture_hardware_error(DeviceNotFound("Aillio R1 not found."), "reconnect_failed")
    scope.set_level.assert_called_with("error")
    scope.set_tag.assert_any_call("roast_active", "true")


async def test_usb_drop_during_reads_stays_an_error_before_charge(manager, scope):
    manager._protocol = "aillio_r1"
    manager._capture_hardware_error(OSError(19, "No such device"), "read_failed_disconnected")
    scope.set_level.assert_called_with("error")


async def test_phidget_sensor_detach_before_charge_is_a_warning(manager, scope):
    from hardware_diagnostics import SensorDetached

    manager._protocol = "phidget"
    exc = SensorDetached("Phidget 1046 센서가 분리되었습니다.")
    manager._begin_connection_incident(exc, "read_failed_disconnected")
    manager._capture_hardware_error(exc, "read_failed_disconnected")
    scope.set_level.assert_called_with("warning")
    scope.set_tag.assert_any_call("roast_active", "false")


async def test_phidget_sensor_detach_during_roast_stays_an_error(manager, scope):
    from hardware_diagnostics import SensorDetached

    manager._protocol = "phidget"
    await manager.start_roast()
    exc = SensorDetached("Phidget 1046 센서가 분리되었습니다.")
    manager._begin_connection_incident(exc, "read_failed_disconnected")
    manager._capture_hardware_error(exc, "read_failed_disconnected")
    scope.set_level.assert_called_with("error")
    # The reconnect timeouts that follow while the roast record is broken stay errors too.
    manager._capture_hardware_error(TimeoutError("PhidgetException 0x03 (Timed Out)"), "reconnect_failed")
    scope.set_level.assert_called_with("error")
    scope.set_tag.assert_any_call("roast_active", "true")


async def test_detach_after_drop_and_reset_is_a_warning_again(manager, scope):
    from hardware_diagnostics import SensorDetached

    manager._protocol = "phidget"
    await manager.start_roast()
    await manager.reset_roast()
    manager._capture_hardware_error(SensorDetached("Phidget 1046 센서가 분리되었습니다."), "read_failed_disconnected")
    scope.set_level.assert_called_with("warning")


async def test_reconnect_timeout_while_detached_sensor_stays_out_is_a_warning(manager, scope):
    from hardware_diagnostics import SensorDetached

    manager._protocol = "phidget"
    manager._begin_connection_incident(SensorDetached("Phidget 1046 센서가 분리되었습니다."),
                                       "read_failed_disconnected")
    manager._capture_hardware_error(TimeoutError("PhidgetException 0x03 (Timed Out)"), "reconnect_failed")
    scope.set_level.assert_called_with("warning")
    # Any other reconnect failure in the same outage is still an error.
    manager._capture_hardware_error(OSError(13, "Access is denied"), "reconnect_failed")
    scope.set_level.assert_called_with("error")


async def test_detach_before_the_first_good_read_is_a_warning(manager, scope):
    from hardware_diagnostics import SensorDetached

    manager._protocol = "phidget"
    manager._capture_hardware_error(SensorDetached("Phidget 1046 센서가 분리되었습니다."), "first_read_failed")
    scope.set_level.assert_called_with("warning")


async def test_detach_later_in_an_outage_marks_the_incident(manager, scope):
    from hardware_diagnostics import SensorDetached

    manager._protocol = "phidget"
    manager._begin_connection_incident(ValueError("invalid ratio"), "read_failed_disconnected")
    assert not manager._connection_incident.sensor_detached
    manager._begin_connection_incident(SensorDetached("Phidget 1046 센서가 분리되었습니다."),
                                       "read_failed_disconnected")
    assert manager._connection_incident.sensor_detached
    manager._capture_hardware_error(TimeoutError("PhidgetException 0x03 (Timed Out)"), "reconnect_failed")
    scope.set_level.assert_called_with("warning")


async def test_detach_during_reconnect_marks_the_open_incident(manager, monkeypatch, scope):
    from hardware_diagnostics import SensorDetached

    monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0])
    adapter = connected(manager)
    manager._protocol = "phidget"
    manager._connected = False
    manager._begin_connection_incident(ValueError("invalid ratio"), "read_failed_disconnected")
    incident = manager._connection_incident
    adapter.connect = AsyncMock(side_effect=[
        SensorDetached("Phidget 1046 센서가 분리되었습니다."),
        TimeoutError("PhidgetException 0x03 (Timed Out)"),
        None,
    ])
    await manager._reconnect_loop()
    assert incident.sensor_detached
    assert scope.set_level.call_args_list and all(
        call.args[0] == "warning" for call in scope.set_level.call_args_list)


async def test_reconnect_timeout_after_a_plain_disconnect_stays_an_error(manager, scope):
    manager._protocol = "phidget"
    manager._begin_connection_incident(ConnectionError("Phidget 1046 센서가 분리되었습니다."),
                                       "read_failed_disconnected")
    manager._capture_hardware_error(ConnectionError("Phidget 1046 센서가 분리되었습니다."),
                                    "read_failed_disconnected")
    scope.set_level.assert_called_with("error")
    manager._capture_hardware_error(TimeoutError("PhidgetException 0x03 (Timed Out)"), "reconnect_failed")
    scope.set_level.assert_called_with("error")


async def test_new_connection_clears_charge_state(manager, monkeypatch):
    monkeypatch.setattr("manager.make_adapter", lambda protocol, params: FakeAdapter())
    await manager.start_roast()
    assert manager._roast_active
    await manager.connect("virtual", {})
    assert not manager._roast_active
    await manager.start_roast()
    await manager.disconnect()
    assert not manager._roast_active


async def test_reset_after_drop_returns_to_before_charge(manager, scope):
    from adapters.base import DeviceNotFound

    manager._protocol = "aillio_r1"
    await manager.start_roast()
    await manager.reset_roast()
    assert not manager._roast_active
    manager._capture_hardware_error(DeviceNotFound("Aillio R1 not found."), "reconnect_failed")
    scope.set_level.assert_called_with("warning")
