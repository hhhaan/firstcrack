"""Optional, privacy-safe Slack alerts for critical sidecar failures.

SLACK_WEBHOOK_URL is opt-in. No-op when unset; never raises to callers.
Only fixed classifications, preset names, bounded metrics and transient incident IDs
leave the process. Exception text and connection/user identifiers stay out.
"""

from __future__ import annotations

import json
import logging
import math
import os
import re
import urllib.request

from hardware_diagnostics import FAILURE_REASONS, FAILURE_STAGES
from roaster_registry import PROTOCOL_FORM_FIELDS, ROASTER_REGISTRY

_log = logging.getLogger(__name__)
_WEBHOOK = os.environ.get("SLACK_WEBHOOK_URL", "").strip()
_EVENTS = frozenset({
    "hardware_error", "connect_failed", "first_read_failed", "read_failed_disconnected",
    "reconnect_failed", "reset_failed", "slow_sensor_read", "et_read_failed", "control_write_failed",
    "temperature_setpoint_write_failed", "door_probe",
})
_MODELS = frozenset(ROASTER_REGISTRY)
_PROTOCOLS = frozenset(PROTOCOL_FORM_FIELDS) | frozenset(
    preset["protocol"] for preset in ROASTER_REGISTRY.values()
)
_METRICS = {
    "duration_ms": 86_400_000,
    "last_good_age_ms": 86_400_000,
    "transport_restored_ms": 86_400_000,
    "connect_duration_ms": 86_400_000,
    "read_duration_ms": 86_400_000,
    "reconnect_attempts": 1_000_000,
    "reconnect_failures": 1_000_000,
}


def _allowed(value: object, choices: frozenset[str], fallback: str = "unknown") -> str:
    return value if type(value) is str and value in choices else fallback


def _failure_reason(exc: BaseException) -> str:
    # Class identity is safe; exception messages and custom class names are not.
    if isinstance(exc, TimeoutError):
        return "timeout"
    if isinstance(exc, ConnectionRefusedError):
        return "connection_refused"
    if isinstance(exc, ConnectionResetError):
        return "connection_reset"
    if isinstance(exc, OSError):
        return "io_error"
    return "unknown"


def post_slack(text: str) -> bool:
    if not _WEBHOOK:
        return False
    try:
        req = urllib.request.Request(
            _WEBHOOK,
            data=json.dumps({"text": text}).encode("utf-8"),
            headers={"Content-Type": "application/json"},
            method="POST",
        )
        with urllib.request.urlopen(req, timeout=5) as resp:
            return 200 <= resp.status < 300
    except Exception:
        # URL/network exceptions can contain the webhook secret or target address.
        _log.warning("slack_notify_failed")
        return False


def notify_hardware_error(
    *,
    event: str,
    roaster: str | None,
    protocol: str | None,
    exc: BaseException,
    diagnostics: dict[str, object] | None = None,
) -> None:
    try:
        details = diagnostics if type(diagnostics) is dict else {}
        event = _allowed(event, _EVENTS, "hardware_error")
        stage = _allowed(details.get("failure_stage"), FAILURE_STAGES)
        reason = _allowed(details.get("failure_reason"), FAILURE_REASONS, _failure_reason(exc))
        fields: dict[str, str | int] = {
            "event": event,
            "roaster": _allowed(roaster, _MODELS),
            "protocol": _allowed(protocol, _PROTOCOLS),
            "failure_stage": stage,
            "failure_reason": reason,
        }
        incident = details.get("incident_id")
        if type(incident) is str and re.fullmatch(r"[a-f0-9]{32}", incident):
            fields["incident_id"] = incident
        for name, choices in (
            ("initial_event", _EVENTS), ("initial_stage", FAILURE_STAGES),
            ("initial_reason", FAILURE_REASONS),
        ):
            if name in details:
                fields[name] = _allowed(details[name], choices)
        for name, maximum in _METRICS.items():
            value = details.get(name)
            if type(value) in (int, float) and 0 <= value <= maximum and math.isfinite(value):
                fields[name] = int(value)
        msg = "*Sidecar hardware error*\n" + "\n".join(
            f"• {name}: `{value}`" for name, value in fields.items()
        )
        post_slack(msg)
    except Exception:
        _log.warning("slack_notify_failed")
