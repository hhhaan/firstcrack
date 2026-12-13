"""Opt-in alerts expose only bounded, fixed hardware diagnostics."""

import json
from unittest.mock import MagicMock

import pytest

import slack_notify as alerts


@pytest.fixture(autouse=True)
def no_external_requests(monkeypatch):
    monkeypatch.setattr(alerts, "_WEBHOOK", "")
    monkeypatch.setattr(alerts.urllib.request, "urlopen", MagicMock(
        side_effect=AssertionError("external request forbidden"),
    ))


def notify(**changes):
    args = dict(event="connect_failed", roaster="giesen_w6a", protocol="s7",
                exc=OSError("private user https://secret.invalid token=secret /dev/private"))
    args.update(changes)
    alerts.notify_hardware_error(**args)


def test_payload_excludes_exception_identifiers_and_unrecognized_fields(monkeypatch):
    post = MagicMock()
    monkeypatch.setattr(alerts, "post_slack", post)
    model = next(iter(alerts._MODELS))
    notify(roaster=model, diagnostics={
        "failure_stage": "tcp_probe", "failure_reason": "connection_refused",
        "incident_id": "a" * 32, "reconnect_attempts": 5, "reconnect_failures": 4,
        "duration_ms": 123.75, "last_good_age_ms": 100, "transport_restored_ms": 50,
        "connect_duration_ms": 25, "read_duration_ms": 20,
        "initial_event": "first_read_failed", "initial_stage": "read", "initial_reason": "timeout",
        "host": "private-host", "url": "https://secret.invalid", "label": "private user",
        "exception": "secret", "settings": {"secret": "secret"},
    })
    text = post.call_args.args[0]
    assert f"roaster: `{model}`" in text
    assert "protocol: `s7`" in text
    assert "failure_stage: `tcp_probe`" in text
    assert "failure_reason: `connection_refused`" in text
    assert "incident_id: `" + "a" * 32 + "`" in text
    assert "reconnect_attempts: `5`" in text
    assert "duration_ms: `123`" in text
    assert "read_duration_ms: `20`" in text
    assert "initial_event: `first_read_failed`" in text
    assert "initial_stage: `read`" in text
    assert "initial_reason: `timeout`" in text
    for private in ("private", "secret", "https://", "/dev/", "OSError", "settings"):
        assert private not in text


def test_unknown_strings_and_nonprimitive_metrics_fail_closed(monkeypatch):
    post = MagicMock()
    monkeypatch.setattr(alerts, "post_slack", post)
    notify(event="private-event", roaster="private-host", protocol="private-url", diagnostics={
        "failure_stage": "private-stage", "failure_reason": "private-reason",
        "incident_id": "private-user", "duration_ms": float("inf"),
        "reconnect_attempts": True, "reconnect_failures": "private-retries",
        "last_good_age_ms": -1, "transport_restored_ms": 10**10000,
        "connect_duration_ms": float("nan"), "read_duration_ms": {"private": 1},
        "initial_event": "private-event", "initial_stage": ["private"],
        "initial_reason": {"private": 1},
    })
    assert post.call_args.args[0] == (
        "*Sidecar hardware error*\n"
        "• event: `hardware_error`\n"
        "• roaster: `unknown`\n"
        "• protocol: `unknown`\n"
        "• failure_stage: `unknown`\n"
        "• failure_reason: `io_error`\n"
        "• initial_event: `unknown`\n"
        "• initial_stage: `unknown`\n"
        "• initial_reason: `unknown`"
    )


@pytest.mark.parametrize("exc, reason", [
    (TimeoutError("private"), "timeout"),
    (ConnectionRefusedError("private"), "connection_refused"),
    (ConnectionResetError("private"), "connection_reset"),
    (RuntimeError("private"), "unknown"),
])
def test_fallback_uses_fixed_exception_categories(monkeypatch, exc, reason):
    post = MagicMock()
    monkeypatch.setattr(alerts, "post_slack", post)
    notify(exc=exc)
    assert f"failure_reason: `{reason}`" in post.call_args.args[0]
    assert "private" not in post.call_args.args[0]


def test_unconfigured_webhook_never_opens_network():
    assert alerts.post_slack("fixed alert") is False
    alerts.urllib.request.urlopen.assert_not_called()


def test_webhook_request_and_failure_log_never_include_exception(monkeypatch, caplog):
    monkeypatch.setattr(alerts, "_WEBHOOK", "https://example.invalid/private-webhook")
    response = MagicMock()
    response.__enter__.return_value.status = 200
    open_request = MagicMock(return_value=response)
    monkeypatch.setattr(alerts.urllib.request, "urlopen", open_request)
    notify(exc=RuntimeError("private-exception"))
    request = open_request.call_args.args[0]
    assert request.method == "POST"
    assert "private-exception" not in json.loads(request.data)["text"]
    assert open_request.call_args.kwargs["timeout"] == 5
    open_request.side_effect = OSError("https://secret.invalid/private-webhook token=private")
    assert alerts.post_slack("fixed alert") is False
    assert "slack_notify_failed" in caplog.text
    assert "private" not in caplog.text
    assert "secret" not in caplog.text
    assert all(record.exc_info is None for record in caplog.records)


def test_malformed_webhook_is_best_effort_and_logs_no_url(monkeypatch, caplog):
    monkeypatch.setattr(alerts, "_WEBHOOK", "private-secret")
    assert alerts.post_slack("fixed alert") is False
    assert "private-secret" not in caplog.text
    alerts.urllib.request.urlopen.assert_not_called()


def test_exception_text_is_never_evaluated(monkeypatch):
    class PrivateException(Exception):
        def __str__(self):
            raise AssertionError("exception text must not be evaluated")

    post = MagicMock()
    monkeypatch.setattr(alerts, "post_slack", post)
    notify(exc=PrivateException())
    assert "failure_reason: `unknown`" in post.call_args.args[0]
