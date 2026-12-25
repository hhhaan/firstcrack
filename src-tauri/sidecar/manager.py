import asyncio
import logging
import math
import re
import time
import uuid
from collections import deque
from typing import Any
from collections.abc import Callable

import sentry_sdk

import config
import sentry_config
from adapters import make_adapter
from adapters.base import DeviceNotFound, Reading
from control_guard import ControlRangeError, ControlUnavailable, clamp_command, door_interlock
import door_shadow
import machine_capability
from roaster_registry import ROASTER_REGISTRY
from giesen_airflow import reconcile_airflow_override_units, upgrade_saved_airflow_maps
from diagnostic_capture import ATTACHMENT_FILENAME, DiagnosticCapture
from connection_environment import ConnectionEnvironment
from hardware_diagnostics import (
    ConnectionIncident, SensorReadError, exception_chain, failure_tags,
    hardware_fingerprint as _hardware_sentry_fingerprint, s7_diagnostics,
)

_log = logging.getLogger(__name__)

_REDACT_IPV4 = re.compile(r"\d{1,3}(?:\.\d{1,3}){3}")
_REDACT_HOST_PORT = re.compile(r"\[redacted\]:\d+")
# snap7/modbus often stringify host+port tuples — scrub the whole tuple, not a half-redacted pair.
_REDACT_ADDRESS_TUPLE = re.compile(
    r"\(\s*['\"]?\[redacted\]['\"]?\s*,\s*\d+\s*\)"
    r"|"
    r"\(\s*['\"]?\d{1,3}(?:\.\d{1,3}){3}['\"]?\s*,\s*\d+\s*\)"
)


def _scrub_exception_message(msg: str) -> str:
    clean = _REDACT_IPV4.sub("[redacted]", msg)
    clean = _REDACT_ADDRESS_TUPLE.sub("[redacted]", clean)
    return _REDACT_HOST_PORT.sub("[redacted]", clean)


def _scrub_hardware_exception(exc: BaseException) -> BaseException:
    """Sentry 이벤트에 IP/호스트 문자열이 실리지 않게 메시지·체인을 정리한다."""
    if not isinstance(exc, Exception):
        return exc
    msg = str(exc)
    clean = _scrub_exception_message(msg)
    if clean != msg:
        try:
            scrubbed: BaseException = type(exc)(clean)
        except Exception:
            scrubbed = Exception(clean)
        scrubbed = scrubbed.with_traceback(exc.__traceback__)
    else:
        scrubbed = exc
    if exc.__cause__ is not None:
        scrubbed.__cause__ = _scrub_hardware_exception(exc.__cause__)
    if exc.__context__ is not None and exc.__context__ is not exc.__cause__:
        scrubbed.__context__ = _scrub_hardware_exception(exc.__context__)
    return scrubbed


def _display_alpha_setting(value: Any) -> float | None:
    """Clamp a display-EMA alpha. Invalid values stay on the previous setting."""
    if (
        isinstance(value, (int, float))
        and not isinstance(value, bool)
        and (isinstance(value, int) or math.isfinite(value))
    ):
        return max(config.BT_DISPLAY_ALPHA_MIN, min(config.BT_DISPLAY_ALPHA_MAX, value))
    return None


class ConnectCancelled(Exception):
    """사용자가 /disconnect로 연결 시도를 취소했다 — 실패가 아니다.

    _error를 세우지 않는 것이 핵심이다. 취소를 연결 실패로 기록하면 UI에
    "연결 실패" 배너가 떠 사용자가 하지 않은 일에 대한 오답을 보게 된다.
    """


class SlowSensorRead(RuntimeError):
    """Reads succeed but keep outlasting the poll interval. Reported, never raised."""


def _validate_bt(bt: float) -> None:
    """BT는 필수 채널 — 물리적으로 불가능한 값이면 읽기 실패로 승격한다.

    ET는 검증하지 않는다. ET 미장착 머신에서 -1.0은 정상적인 "채널 없음" 값이라
    로스팅을 중단시킬 이유가 되지 않는다 (의도적 비대칭).
    """
    if not math.isfinite(bt) or bt <= config.BT_VALID_MIN_C or bt >= config.BT_VALID_MAX_C:
        raise SensorReadError(
            f"BT 센서 값이 유효 범위를 벗어났습니다 ({bt}). 프로브 연결과 센서 상태를 확인하세요."
        )


def _serialize_extra_readings(
    readings: list[dict[str, str | float | bool | None]],
) -> list[dict[str, str | float | bool | None]]:
    result: list[dict[str, str | float | bool | None]] = []
    for reading in readings:
        reading_id = reading.get("id")
        label = reading.get("label")
        unit = reading.get("unit")
        if not all(isinstance(value, str) for value in (reading_id, label, unit)):
            continue
        value = reading.get("value")
        if (
            isinstance(value, bool)
            or not isinstance(value, (int, float))
            or not math.isfinite(value)
        ):
            value = None
        else:
            value = float(value)
        result.append({
            "id": reading_id, "label": label, "unit": unit, "value": value,
            # Recorded with the sample; the roast screen's readout strip leaves it out.
            **({"record_only": True} if reading.get("record_only") is True else {}),
        })
    return result


def _format_connection_error(
    exc: Exception,
    protocol: str,
    params: dict[str, Any],
    first_read_failure: bool = False,
) -> str:
    """Python 예외를 사용자 친화적인 연결 오류 메시지로 변환.

    first_read_failure=True: connect()는 성공했지만 첫 read부터 실패한 경우.
    포트/소켓은 열렸으므로 원본 예외(대개 timeout/IO 오류)가 사용자에게 도움이
    안 됨 — 설정 불일치(RTU/ASCII 프레이머, Unit ID 등)를 안내한다.
    """
    msg = str(exc)
    exc_type = type(exc).__name__

    # ── 라이브러리/드라이버 미설치 ──────────────────────────────────────
    if "No module named 'snap7'" in msg:
        return "snap7 라이브러리가 설치되지 않았습니다. 설치 가이드를 확인하세요."
    if "No module named 'pymodbus'" in msg:
        return "pymodbus 라이브러리가 설치되지 않았습니다."
    if "No module named 'Phidget22'" in msg:
        return "Phidget22 SDK가 설치되지 않았습니다. phidgets.com에서 시스템 드라이버를 설치하세요."
    if "No module named 'websockets'" in msg:
        return "websockets 라이브러리가 설치되지 않았습니다."

    # ── 시리얼 포트 (MODBUS RTU, Kaleido Serial, Center 301, TC4) ─────────────
    if protocol in ("center301", "tc4") or (protocol in ("modbus", "kaleido", "phidget_modbus") and params.get("mode", "").lower() in (
        "rtu",
        "ascii",
        "serial",
    )):
        comport = params.get("comport", "")
        if "No such file or directory" in msg or "could not open port" in msg:
            return f"시리얼 포트 '{comport}'를 찾을 수 없습니다. 포트 이름과 케이블 연결을 확인하세요."
        if "Device or resource busy" in msg or "Access is denied" in msg:
            return f"시리얼 포트 '{comport}'가 다른 프로그램에서 사용 중입니다. 다른 앱을 종료 후 다시 시도하세요."
        if "Permission denied" in msg:
            return f"시리얼 포트 '{comport}' 접근 권한이 없습니다. (Linux: sudo usermod -aG dialout $USER)"

    # ── Phidget 장치 미연결 ──────────────────────────────────────────────
    if "PhidgetException" in exc_type or "EPHIDGET" in msg or "Not Attached" in msg:
        return "Phidget 장치가 감지되지 않습니다. USB 연결과 시스템 드라이버 설치를 확인하세요."
    if "Phidget" in exc_type and ("Timeout" in msg or "timed out" in msg.lower()):
        return "Phidget 장치 응답 없음. USB 케이블과 시스템 드라이버를 확인하세요."

    # ── 네트워크 연결 실패 ───────────────────────────────────────────────
    if "Connection refused" in msg:
        host = params.get("host", "")
        port = params.get("port", "")
        if protocol == "s7":
            return f"PLC({host}:{port})가 연결을 거부했습니다. 머신 전원과 S7 통신 설정을 확인하세요."
        if protocol in ("modbus", "probat_ws", "kaleido"):
            return (
                f"{host}:{port} 연결이 거부됐습니다. 머신 전원과 IP/포트를 확인하세요."
            )
        return f"연결이 거부됐습니다 ({host}:{port}). 머신 전원과 네트워크 설정을 확인하세요."

    if "timed out" in msg.lower() or exc_type in (
        "TimeoutError",
        "asyncio.TimeoutError",
    ):
        host = params.get("host", "")
        if protocol == "s7":
            return f"PLC({host}) 응답 없음. 같은 네트워크에 있는지, IP 주소가 맞는지 확인하세요."
        return f"{host} 응답 없음. 머신이 같은 네트워크에 있는지 확인하세요."

    if exc_type == "gaierror" or "nodename nor servname" in msg or "Name or service not known" in msg:
        return f"호스트({params.get('host', '')})를 찾을 수 없습니다. IP 주소를 확인하세요."

    if "Network is unreachable" in msg or "No route to host" in msg:
        return f"호스트({params.get('host', '')})에 도달할 수 없습니다. 네트워크 연결을 확인하세요."

    # ── S7 PLC 연결 확인 실패 (snap7 connected=False) ───────────────────
    if "S7 연결 실패" in msg or ("S7" in msg and "연결" in msg):
        host = params.get("host", "")
        return f"S7 PLC({host}) 연결 실패. rack/slot 값과 머신 전원을 확인하세요."

    # ── MODBUS 연결 확인 실패 ────────────────────────────────────────────
    if "MODBUS 연결 실패" in msg:
        if params.get("mode", "tcp").lower() in ("tcp", "udp"):
            return f"MODBUS {params.get('mode', 'tcp').upper()} 연결 실패 ({params.get('host')}:{params.get('port')}). IP와 포트를 확인하세요."
        return (
            f"MODBUS RTU 연결 실패 ({params.get('comport')}). 시리얼 포트를 확인하세요."
        )

    # ── 연결은 됐지만 첫 read부터 실패 (설정 불일치 의심) ──────────────────
    if first_read_failure and protocol == "modbus":
        if params.get("mode", "tcp").lower() in ("tcp", "udp"):
            return "연결됐지만 장치가 응답하지 않습니다. Unit ID와 레지스터 설정을 확인하세요."
        return (
            "포트는 열렸지만 장치가 응답하지 않습니다. "
            "연결 방식(RTU/ASCII)·Baud Rate·Unit ID를 확인하세요."
        )

    # ── fallback: 원본 메시지 ────────────────────────────────────────────
    return msg


_EMPTY_MODBUS_SERIAL_MSG = (
    "Modbus 시리얼 연결에는 Serial Port가 필요합니다. 기기 설정에서 포트를 입력하세요."
)


def _validate_connect_params(protocol: str, params: dict[str, Any]) -> None:
    """어댑터 생성 전에 Modbus RTU/ASCII 시리얼 포트를 검증한다 (#771-7)."""
    if protocol not in ("modbus", "phidget_modbus"):
        return
    mode = str(params.get("mode", "tcp")).lower()
    if mode not in ("rtu", "ascii"):
        return
    comport = params.get("comport")
    if not isinstance(comport, str) or not comport.strip():
        raise ValueError(_EMPTY_MODBUS_SERIAL_MSG)


_MAP_KEYS = ("write_map", "channels")
_REGISTRY_ONLY_KEYS = ("connect_writes", "disconnect_writes", "watchdog", "version_channels")


def _has_real_map(value: Any) -> bool:
    """클라이언트가 레지스트리 맵을 교체할 실제 맵을 보냈는지."""
    if isinstance(value, dict):
        return len(value) > 0
    if isinstance(value, (list, tuple)):
        return len(value) > 0
    return False


def _merge_connect_params(
    defaults: dict[str, Any], params: dict[str, Any]
) -> dict[str, Any]:
    """레지스트리 default_params 위에 클라이언트 파라미터를 얹는다.

    빈 write_map/channels 는 저장된 커스텀이 아니라 '없음'이다. 얕은 merge가
    알려진 머신의 주소 맵을 통째로 지우지 않게 레지스트리 값을 유지한다 (#270).
    """
    superseded = defaults.get("superseded_bt")
    if superseded and (
        params.get("bt_db", superseded["db"]), params.get("bt_offset", superseded["offset"])
    ) == (superseded["db"], superseded["offset"]):
        # 저장된 옛 기본 주소만 버린다. 직접 고친 주소는 그대로 쓴다.
        params = {k: v for k, v in params.items() if k not in ("bt_db", "bt_offset")}
    merged = {**defaults, **params}
    # Trusted registry-only: saved or imported params cannot add PLC handshake writes.
    for key in _REGISTRY_ONLY_KEYS:
        merged.pop(key, None)
        if key in defaults:
            merged[key] = defaults[key]
    # Upgrade exact saved default heater maps; retain custom maps and other roles.
    default_heater = (defaults.get("write_map") or {}).get("heater", {})
    saved_map = params.get("write_map")
    if default_heater.get("value_offset") == 1 and isinstance(saved_map, dict):
        current_heater = {k: v for k, v in default_heater.items() if k != "verify_readback"}
        legacy_heater = {k: v for k, v in current_heater.items() if k != "value_offset"}
        legacy_heater["min"] = 1
        saved_heater = saved_map.get("heater")
        saved_without_verification = (
            {k: v for k, v in saved_heater.items() if k != "verify_readback"}
            if isinstance(saved_heater, dict) else None
        )
        if saved_without_verification == legacy_heater or (
            saved_heater == current_heater and default_heater.get("verify_readback") is True
        ):
            merged["write_map"] = {**saved_map, "heater": dict(default_heater)}
        if merged.get("write_map") == {"heater": default_heater}:
            merged["write_map"] = dict(defaults["write_map"])
    for key in _MAP_KEYS:
        if key not in params:
            continue
        if not _has_real_map(params[key]) and key in defaults:
            merged[key] = defaults[key]

    upgrade_saved_airflow_maps(defaults, merged)
    channels_before_overrides = merged.get("channels")

    # Form prefix → registry role. BT/ET stay uppercase; control roles match the adapters.
    for prefix, role in (
        ("bt", "BT"),
        ("et", "ET"),
        ("heater", "heater"),
        ("fan", "fan"),
        ("drum", "drum"),
    ):
        key = f"{prefix}_register"
        if key in params:
            value = params[key]
            if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= 65535:
                raise ValueError(f"{key} must be an integer from 0 to 65535")
            registers = merged.get("modbus_registers")
            if not isinstance(registers, dict):
                raise ValueError(f"{role} register is not available for this model")
            channel = registers.get(role)
            if not isinstance(channel, dict):
                template = registers.get("BT")
                channel = _modbus_channel_from_template(template, value)
            else:
                channel = {**channel, "register": value}
            merged["modbus_registers"] = {**registers, role: channel}

        for field, max_value in (("db", 65535), ("offset", 2147483647)):
            key = f"{prefix}_{field}"
            if key not in params:
                continue
            value = params[key]
            if isinstance(value, bool) or not isinstance(value, int) or not 0 <= value <= max_value:
                raise ValueError(f"{key} must be an integer from 0 to {max_value}")
            channels = merged.get("channels")
            if not isinstance(channels, list):
                raise ValueError(f"{role} channel is not available for this model")
            if not any(isinstance(channel, dict) and channel.get("role") == role for channel in channels):
                template = next(
                    (channel for channel in channels if isinstance(channel, dict) and channel.get("role") == "BT"),
                    {},
                )
                channels = [
                    *channels,
                    {
                        "role": role,
                        "db": template.get("db", 0),
                        "offset": template.get("offset", 0),
                        "area": 6,
                        "type": 0,
                        "div": 0,
                    },
                ]
            merged["channels"] = [
                {**channel, field: value}
                if isinstance(channel, dict) and channel.get("role") == role
                else channel
                for channel in channels
            ]
    reconcile_airflow_override_units(defaults, channels_before_overrides, merged)
    for prefix, role in (("bt", "BT"), ("et", "ET")):
        if f"{prefix}_calibration" in params:
            _apply_calibration(merged, role, merged.pop(f"{prefix}_calibration"))
    return merged


_CALIBRATION_KEYS = {"multiplier", "raw_offset", "compensation", "preserve_precision"}


def _apply_calibration(merged: dict[str, Any], role: str, calibration: Any) -> None:
    """Put an imported sensor correction on a preset's own BT or ET channel.

    The address stays the preset's. The adapter checks the numbers when it is built.
    """
    if not isinstance(calibration, dict) or not calibration.keys() <= _CALIBRATION_KEYS:
        raise ValueError(f"{role} calibration must only contain {sorted(_CALIBRATION_KEYS)}")
    registers = merged.get("modbus_registers")
    if isinstance(registers, dict) and isinstance(registers.get(role), dict):
        merged["modbus_registers"] = {**registers, role: {**registers[role], **calibration}}
        return
    channels = merged.get("channels")
    if not isinstance(channels, list) or not any(
        isinstance(channel, dict) and channel.get("role") == role for channel in channels
    ):
        raise ValueError(f"{role} calibration is not available for this model")
    merged["channels"] = [
        {**channel, **calibration} if isinstance(channel, dict) and channel.get("role") == role else channel
        for channel in channels
    ]


def _modbus_channel_from_template(template: Any, register: int) -> dict[str, Any]:
    """New read channel. Decode settings follow BT so a preset variant only needs an address."""
    channel: dict[str, Any] = {
        "register": register,
        "func": 3,
        "unit_id": 1,
        "float": False,
        "div": 0,
        "mode": "C",
    }
    if isinstance(template, dict):
        # Every decode field: a Gemma-style INT32 BT gives a signed INT32 ET with the same scale.
        for key in (
            "func", "unit_id", "float", "div", "mode", "bcd", "bcd_as_int", "int32", "signed",
            "word_order", "byte_order", "multiplier", "raw_offset",
        ):
            if key in template:
                channel[key] = template[key]
    channel["register"] = register
    return channel


class RoasterManager:
    def __init__(self) -> None:
        self._adapter: Any = None
        self._roaster_key: str = ""
        self._machine_id: str | None = None
        self._protocol: str = ""
        self._merged_params: dict[str, Any] = {}
        self._connected: bool = False
        self._error: str | None = None
        self._start_time: float = 0.0
        self._ror_window: deque[tuple[float, float]] = deque()
        self._et_ror_window: deque[tuple[float, float]] = deque()
        self._bt_ema: float | None = None
        self._et_ema: float | None = None
        self._bt_display_ema: float | None = None
        self._bt_display_alpha: float = 1.0
        self._et_display_alpha: float = 1.0
        self._ror_ema_alpha: float = 1.0
        self._et_ror_ema_alpha: float = 1.0
        self._et_display_ema: float | None = None
        self._lock: asyncio.Lock = asyncio.Lock()
        # 센서 갱신 직렬화 — 겹친 /temperatures 요청이 EMA/RoR을 두 번 밀지 않게 한다.
        self._read_lock: asyncio.Lock = asyncio.Lock()
        self._reconnect_task: asyncio.Task[None] | None = None
        # 진행 중인 adapter.connect() 핸들. connect()와 _reconnect_loop() 두 호출
        # 지점이 모두 여기 있어 취소 대상을 한 곳으로 모은다.
        self._connect_task: asyncio.Task[None] | None = None
        self._connect_cancel_requested: bool = False
        self._reconnect_attempt: int = 0
        self._ror_warmup: int = 0
        self._consecutive_errors: int = 0
        self._last_good: dict[str, Any] | None = None
        self._last_good_ts: float = 0.0
        self._connection_epoch: int = 0
        self._sensor_clock_id = uuid.uuid4().hex
        # role → 이 연결에서 마지막으로 어댑터에 쓴(클램프 후) 값. /temperatures의
        # heater_set 출처. 수동·Replay 쓰기가 전부 control()을 지나므로 여기서 잡힌다.
        # 본체 조작반에서 돌린 값은 모른다 — 세트포인트 셀 readback이 붙기 전까지.
        self._last_applied: dict[str, float] = {}
        self._control_versions = {"heater": 0, "fan": 0, "drum": 0}
        self._control_requests: dict[str, tuple[int, float]] = {}
        self._control_retry_counts: dict[str, int] = {}
        self._ror_window_secs: float = config.ROR_WINDOW_SECS
        # reset_roast 구간. control write를 막는다 (#270).
        self._resetting: bool = False
        # Charge(/start)부터 /reset(웹뷰가 Drop 직후 보냄)·연결 변경까지 True.
        # 기기 미발견 연결 실패를 로스팅 전(warning)과 로스팅 중(error)으로 나눈다.
        self._roast_active: bool = False
        # once=True 캡처가 이미 나간 event. 성공/disconnect 때 비운다.
        self._hw_alerts_sent: set[str] = set()
        self._connection_failures_sent: set[tuple[str, ...]] = set()
        self._connection_incident: ConnectionIncident | None = None
        self._last_valid_sample_timestamp: float | None = None
        self._connect_duration_ms: int | None = None
        self._read_duration_ms: int | None = None
        # Seconds each successful adapter.read() took, for slow_sensor_read. Cleared with the link.
        self._read_durations: deque[float] = deque(maxlen=config.SLOW_READ_WINDOW)
        self._environment = ConnectionEnvironment()
        self._environment_task: asyncio.Task[None] | None = None
        self._diagnostics = DiagnosticCapture()
        self._diagnostic_has_sample = False
        # fill_open/discharge_open → monotonic time of the last write that may have reached the machine.
        # Kept across reconnects: a dropped link does not empty the drum. Cleared only for another machine.
        self._door_opens: dict[str, float] = {}
        self._door_machine: tuple[str, Any] | None = None
        self._door_clock: Callable[[], float] = time.monotonic
        # Judges the automatic door opens beside the frontend and writes nothing.
        self._door_shadow = door_shadow.DoorShadow()

    def _capture_hardware_error(
        self,
        exc: Exception,
        event: str = "hardware_error",
        *,
        once: bool = False,
        diagnostic_epoch: int | None = None,
        **extra_tags: str,
    ) -> None:
        """하드웨어 에러를 Sentry/Slack에 캡처 — 프로토콜/로스터 정보 포함.

        once=True suppresses repeated events; connection failures are grouped by
        observed protocol/stage/reason until a fresh validated acquisition.
        Repeated attempts remain breadcrumbs on the same incident.
        """
        try:
            tags = {**extra_tags, **failure_tags(exc, event), "protocol": self._protocol}
            fingerprint = _hardware_sentry_fingerprint(event, tags)
            connection_failure = event in {
                "connect_failed", "first_read_failed", "read_failed_disconnected", "reconnect_failed", "reset_failed",
            }
            duplicate = (
                tuple(fingerprint) in self._connection_failures_sent
                if connection_failure else event in self._hw_alerts_sent
            )
            if connection_failure and self._connection_incident is not None:
                self._connection_incident.failure_reported = True
            if once and duplicate:
                sentry_sdk.add_breadcrumb(
                    category="hardware",
                    message=f"{event} (duplicate suppressed)",
                    level="error",
                    data={
                        "roaster": self._roaster_key,
                        "protocol": self._protocol,
                        **tags,
                        **(self._connection_incident.context() if self._connection_incident else {}),
                    },
                )
                return
            # 끊김↔복구가 반복되면 사고마다 dedupe가 초기화된다 (FC-A: 10분에 70건).
            # 사고와 무관하게 같은 fingerprint는 창 안에서 한 번만 Sentry·Slack으로 보낸다.
            suppressed = sentry_config.DUPLICATES.admit(sentry_config.fingerprint_key(fingerprint))
            if suppressed is None:
                sentry_sdk.add_breadcrumb(
                    category="hardware",
                    message=f"{event} (rate limited)",
                    level="error",
                    data={"roaster": self._roaster_key, "protocol": self._protocol, **tags},
                )
                return
            if connection_failure and self._connection_incident is not None:
                self._connection_incident.failure_sent = True
            scrubbed = _scrub_hardware_exception(exc)
            facts = {
                "protocol": self._protocol,
                "roaster": self._roaster_key,
                "event": event,
                "consecutive_errors": self._consecutive_errors,
                "reconnect_attempt": self._reconnect_attempt,
                "last_good_age_ms": None if self._last_valid_sample_timestamp is None else round(
                    max(0, time.monotonic() - self._last_valid_sample_timestamp) * 1000),
                "connect_duration_ms": self._connect_duration_ms,
                "read_duration_ms": self._read_duration_ms,
            }
            incident_facts = self._connection_incident.context() if self._connection_incident else {}
            with sentry_sdk.new_scope() as scope:
                scope.set_level(self._hardware_error_level(exc, event))
                scope.set_tag("roaster", self._roaster_key)
                scope.set_tag("protocol", self._protocol)
                scope.set_tag("event", event)
                scope.set_tag("roast_active", "true" if self._roast_active else "false")
                for key, value in tags.items():
                    scope.set_tag(key, value)
                scope.set_context("sidecar", facts)
                scope.set_extra(sentry_config.ADMITTED_MARKER, True)
                if suppressed:
                    scope.set_extra("duplicates_suppressed", suppressed)
                    scope.set_extra("duplicate_window_s", int(sentry_config.DUPLICATES.window_s))
                scope.set_context("connection_environment", self._environment.context(self._adapter))
                diagnostics = s7_diagnostics(exc)
                if diagnostics:
                    scope.set_context("s7_operation", diagnostics)
                if incident_facts:
                    scope.set_context("connection_incident", incident_facts)
                # host/comport는 남기지 않는다 — 연결 대상 자체가 식별정보이고, 어느
                # 장비에서 났는지는 roaster/protocol/mode로 이미 좁혀진다.
                if self._merged_params:
                    scope.set_tag("mode", self._merged_params.get("mode"))
                scope.fingerprint = fingerprint
                try:
                    attachment = (
                        self._diagnostics.attachment(event, time.monotonic())
                        if diagnostic_epoch is None or diagnostic_epoch == self._connection_epoch
                        else None
                    )
                    if attachment is not None:
                        scope.add_attachment(
                            bytes=attachment, filename=ATTACHMENT_FILENAME,
                            content_type="application/gzip",
                        )
                except Exception:
                    # Diagnostics must never prevent the existing hardware report.
                    pass
                scope.capture_exception(scrubbed)
            if once:
                if connection_failure:
                    self._connection_failures_sent.add(tuple(fingerprint))
                else:
                    self._hw_alerts_sent.add(event)
            try:
                from slack_notify import notify_hardware_error

                # Sync HTTP — do not block aiohttp event loop during reconnect/temp reads.
                # Snapshot before the executor runs; another machine may connect meanwhile.
                notification = dict(event=event, roaster=self._roaster_key, protocol=self._protocol,
                                    exc=exc, diagnostics={**facts, **incident_facts, **tags})
                asyncio.get_running_loop().run_in_executor(
                    None, lambda: notify_hardware_error(**notification),
                )
            except Exception:
                _log.exception("Slack hardware error notify scheduling failed (event=%s)", event)
                pass
        except Exception:
            _log.exception("_capture_hardware_error failed (event=%s)", event)
            pass

    def _hardware_error_level(self, exc: BaseException, event: str) -> str:
        """Before any Charge, a roaster that cannot be found yet is a setup problem, not a lost roast."""
        if (
            event in {"connect_failed", "reconnect_failed"}
            and not self._roast_active
            and any(isinstance(cause, DeviceNotFound) for cause in exception_chain(exc))
        ):
            return "warning"
        return "error"

    def _begin_connection_incident(self, exc: Exception, event: str, started_at: float | None = None) -> None:
        try:
            if self._connection_incident is None:
                tags = failure_tags(exc, event)
                self._connection_incident = ConnectionIncident(
                    event, tags["failure_stage"], tags["failure_reason"],
                    started_at=started_at if started_at is not None else time.monotonic(),
                    last_good_timestamp=self._last_valid_sample_timestamp,
                )
        except Exception:
            _log.warning("connection incident recording failed", exc_info=True)

    def _record_prolonged_connection(self) -> None:
        incident = self._connection_incident
        if incident is None or not incident.failure_reported or incident.prolonged_reported or time.monotonic() - incident.started_at < 60:
            return
        incident.prolonged_reported = True
        try:
            with sentry_sdk.new_scope() as scope:
                tags = {"event": "connection_prolonged", "protocol": self._protocol,
                        "roaster": self._roaster_key, "failure_stage": incident.initial_stage,
                        "failure_reason": incident.initial_reason}
                for key, value in tags.items():
                    scope.set_tag(key, value)
                scope.set_context("connection_incident", incident.context())
                scope.set_context("connection_environment", self._environment.context(self._adapter))
                scope.fingerprint = _hardware_sentry_fingerprint("connection_prolonged", tags)
                scope.capture_message("Hardware readings unavailable for at least 60 seconds", level="warning")
        except Exception:
            _log.warning("prolonged connection recording failed", exc_info=True)

    def _record_connection_recovery(self, reading: Reading) -> None:
        incident = self._connection_incident
        # Cached acquisition replies cannot close an outage, even after a successful handshake.
        if incident is None:
            return
        if not math.isfinite(reading.timestamp) or (
            incident.last_good_timestamp is not None and reading.timestamp <= incident.last_good_timestamp
        ) or reading.timestamp < (incident.transport_restored_at or incident.started_at):
            self._record_prolonged_connection()
            return
        self._connection_incident = None
        self._connection_failures_sent.clear()
        # A failure that the duplicate window kept out of Sentry has no issue to pair with.
        if not incident.failure_sent and not incident.prolonged_reported:
            return
        try:
            facts = {**incident.context(), "fresh_read_validated": True,
                     "read_duration_ms": self._read_duration_ms,
                     "connect_duration_ms": self._connect_duration_ms}
            with sentry_sdk.new_scope() as scope:
                tags = {"event": "connection_recovered", "protocol": self._protocol,
                        "roaster": self._roaster_key, "failure_stage": incident.initial_stage,
                        "failure_reason": incident.initial_reason}
                for key, value in tags.items():
                    scope.set_tag(key, value)
                scope.set_context("connection_incident", facts)
                scope.set_context("connection_environment", self._environment.context(self._adapter))
                scope.fingerprint = _hardware_sentry_fingerprint("connection_recovered", tags)
                scope.capture_message("Hardware readings recovered", level="info")
            sentry_sdk.add_breadcrumb(
                category="hardware", message="Hardware readings recovered", level="info", data=facts,
            )
        except Exception:
            _log.warning("connection recovery recording failed", exc_info=True)

    def _record_diagnostic(self, payload: dict[str, Any], epoch: int | None = None) -> None:
        try:
            if epoch is not None and epoch != self._connection_epoch:
                return
            if payload.get("stale") is True and not self._diagnostic_has_sample:
                return
            self._diagnostics.record(payload, time.monotonic())
            if payload.get("bt") is not None and payload.get("stale") is not True:
                self._diagnostic_has_sample = True
        except Exception:
            # Best effort only: sensor polling must survive diagnostic failures.
            pass

    def _note_read_duration(self, seconds: float, reading: Reading, diagnostic_epoch: int | None = None) -> None:
        """Report once per connection when reads keep outlasting the poll interval.

        Slow reads stretch the sample spacing the frontend sees; auto Charge and TP then fail
        without any read error (Trinitas T2, 2026-12-05).
        """
        self._read_durations.append(seconds)
        window = self._read_durations
        if "slow_sensor_read" in self._hw_alerts_sent or len(window) < config.SLOW_READ_WINDOW:
            return
        if sum(d > config.SLOW_READ_S for d in window) * 2 < len(window):
            return
        unanswered = sorted(
            str(item.get("id")) for item in reading.extra_readings if item.get("value") is None
        )
        median = sorted(window)[len(window) // 2]
        self._capture_hardware_error(
            SlowSensorRead(
                f"median sensor read {median:.2f}s over the last {len(window)} reads"
                f" (unanswered optional channels: {', '.join(unanswered) or 'none'})"
            ),
            "slow_sensor_read",
            once=True,
            diagnostic_epoch=diagnostic_epoch,
            unanswered_extras=",".join(unanswered) or "none",
        )

    async def _run_adapter_connect(self, adapter: Any) -> None:
        """adapter.connect() **한 줄만** 취소 가능한 태스크로 감싼다.

        connect() 전체를 감싸면 취소 시 매니저 상태가 반쪽으로 남는다. 취소 지점을
        핸드셰이크 한 줄로 좁히고 정리는 호출자(except ConnectCancelled)에 맡긴다.
        """
        task = asyncio.create_task(adapter.connect())
        self._connect_task = task
        try:
            await task
        finally:
            # 사용자 disconnect로 inner task가 취소된 경우만 ConnectCancelled.
            # 핸들러 자체 취소(소켓 끊김)는 CancelledError를 그대로 올린다.
            requested = task.cancelled() and self._connect_cancel_requested
            self._connect_task = None
            self._connect_cancel_requested = False
            if requested:
                raise ConnectCancelled

    def _cancel_pending_connect(self) -> None:
        """진행 중인 연결 시도를 락 **밖에서** 취소한다.

        _disconnect_internal의 재연결 취소는 락을 얻은 뒤에야 실행되므로,
        재연결 루프가 락을 쥔 채 connect 중이면 서로를 기다리는 데드락이 된다.
        """
        task = self._connect_task
        if task is not None and not task.done():
            self._connect_cancel_requested = True
            task.cancel()
        rt = self._reconnect_task
        if rt is not None and not rt.done():
            rt.cancel()

    async def _stop_environment_monitor(self) -> None:
        task, self._environment_task = self._environment_task, None
        if task is not None:
            task.cancel()
            await asyncio.gather(task, return_exceptions=True)

    async def connect(self, roaster_key: str, params: dict[str, Any], machine_id: str | None = None) -> None:
        async with self._lock:
            self._diagnostics = DiagnosticCapture()
            self._diagnostic_has_sample = False
            if self._adapter is not None:
                await self._disconnect_internal()
            self._connection_epoch += 1
            self._machine_id = machine_id
            self._roast_active = False

            reg = ROASTER_REGISTRY.get(roaster_key)
            if reg is None:
                raise ValueError(f"알 수 없는 로스터: {roaster_key}")

            protocol = reg["protocol"]
            merged = _merge_connect_params(reg["default_params"], params)
            _validate_connect_params(protocol, merged)
            if (roaster_key, merged.get("host")) != self._door_machine:
                self._door_opens.clear()
                self._door_machine = (roaster_key, merged.get("host"))

            self._adapter = make_adapter(protocol, merged)
            self._roaster_key = roaster_key
            self._protocol = protocol
            self._merged_params = merged
            self._environment = ConnectionEnvironment(protocol, merged)
            self._environment_task = asyncio.create_task(self._environment.monitor()) if protocol != "virtual" else None
            self._reset_probe_filters()
            self._error = None
            self._ror_warmup = config.ROR_WARMUP_READS
            # 이전 머신의 값이 stale 응답으로 새 연결에 새어나오지 않게 한다
            self._consecutive_errors = 0
            self._last_good = None
            self._last_valid_sample_timestamp = None
            self._connection_incident = None
            self._connection_failures_sent.clear()
            self._read_duration_ms = None
            connect_started = time.monotonic()

            try:
                await self._run_adapter_connect(self._adapter)
                self._connect_duration_ms = round((time.monotonic() - connect_started) * 1000)
                self._environment.note_io("connect", self._connect_duration_ms / 1000)
                self._connected = True
                self._start_time = time.monotonic()
                _log.info("연결 성공 [%s]: %s", roaster_key, protocol)
                sentry_sdk.set_tag("roaster", roaster_key)
                sentry_sdk.set_tag("protocol", protocol)
                sentry_sdk.add_breadcrumb(
                    category="hardware",
                    message=f"connected: {roaster_key} ({protocol})",
                    level="info",
                )
            # ConnectCancelled는 Exception의 하위라 반드시 아래 절보다 **위**에 온다.
            except ConnectCancelled:
                # 사용자가 취소했다 — 부분 연결만 정리하고 오류로 남기지 않는다.
                try:
                    await self._adapter.disconnect()
                except Exception:
                    _log.warning("adapter.disconnect() failed after connect cancelled [%s]", roaster_key, exc_info=True)
                    pass
                await self._stop_environment_monitor()
                self._environment = ConnectionEnvironment()
                self._adapter = None
                self._connected = False
                self._error = None
                self._roaster_key = ""
                self._protocol = ""
                self._merged_params = {}
                _log.info("연결 시도 취소됨 [%s]: %s", roaster_key, protocol)
            except Exception as exc:
                # 부분 연결(소켓/스레드) 정리 — status용 메타는 유지
                self._connect_duration_ms = round((time.monotonic() - connect_started) * 1000)
                self._environment.note_io("connect", self._connect_duration_ms / 1000, exc)
                try:
                    await self._adapter.disconnect()
                except Exception:
                    _log.warning("adapter.disconnect() failed after connect_failed [%s]", roaster_key, exc_info=True)
                    pass
                self._error = _format_connection_error(exc, protocol, merged)
                self._connected = False
                self._protocol = protocol
                self._roaster_key = roaster_key
                self._merged_params = merged
                _log.warning("연결 실패 [%s]: %s", roaster_key, exc, exc_info=True)
                self._begin_connection_incident(exc, "connect_failed", connect_started)
                self._capture_hardware_error(exc, "connect_failed", once=True)
                await self._stop_environment_monitor()

    async def disconnect(self) -> None:
        # 락을 잡기 **전에** 취소한다. connect/재연결이 핸드셰이크 내내 같은 락을
        # 쥐고 있어(Kaleido 15s, Phidget 10s), 락을 먼저 기다리면 프론트 요청이
        # 타임아웃돼 "해제 버튼이 안 먹는다"가 된다. async with는 CancelledError
        # 에서도 락을 반납하므로 취소 → 보유자 정리·반납 → disconnect 획득이 된다.
        self._cancel_pending_connect()
        async with self._lock:
            await self._disconnect_internal()
            self._machine_id = None

    async def _disconnect_internal(self) -> None:
        self._connection_epoch += 1
        # 쓰기 게이트를 첫 await보다 먼저 닫는다.
        self._connected = False
        await self._stop_environment_monitor()
        self._environment = ConnectionEnvironment()
        self._diagnostics = DiagnosticCapture()
        self._diagnostic_has_sample = False
        if self._reconnect_task is not None and not self._reconnect_task.done():
            self._reconnect_task.cancel()
            self._reconnect_task = None
        if self._adapter is not None:
            try:
                await self._adapter.disconnect()
            except Exception:
                _log.warning("adapter.disconnect() failed during _disconnect_internal [%s]", self._roaster_key, exc_info=True)
                pass
        if self._roaster_key:
            sentry_sdk.add_breadcrumb(
                category="hardware",
                message=f"disconnected: {self._roaster_key} ({self._protocol})",
                level="info",
            )
        self._adapter = None
        self._connected = False
        self._resetting = False
        self._roast_active = False
        self._last_applied = {}
        self._roaster_key = ""
        self._protocol = ""
        self._merged_params = {}
        self._hw_alerts_sent.clear()
        self._connection_failures_sent.clear()
        self._connection_incident = None
        self._last_valid_sample_timestamp = None
        self._connect_duration_ms = None
        self._read_duration_ms = None
        self._read_durations.clear()
        self._reset_probe_filters()
        self._consecutive_errors = 0
        self._last_good = None

    async def _reconnect_loop(self) -> None:
        """읽기 실패 후 백그라운드 자동 재연결.

        config.RECONNECT_BACKOFFS를 소진한 뒤에는 마지막 간격으로 무한 재시도.
        사용자가 /disconnect 하면 _disconnect_internal()이 이 태스크를 취소한다.
        """
        attempt = 0
        try:
            while True:
                delay = config.RECONNECT_BACKOFFS[
                    min(attempt, len(config.RECONNECT_BACKOFFS) - 1)
                ]
                attempt += 1
                self._reconnect_attempt = attempt
                await asyncio.sleep(delay)
                if self._connected or self._adapter is None:
                    return
                async with self._lock:
                    if self._connected or self._adapter is None:
                        return
                    try:
                        _log.info("자동 재연결 시도 (%d): %s", attempt, self._roaster_key)
                        self._connection_epoch += 1
                        connect_started = time.monotonic()
                        if self._connection_incident is not None:
                            self._connection_incident.reconnect_attempts += 1
                        try:
                            await self._adapter.disconnect()
                        except Exception:
                            _log.warning("adapter.disconnect() failed before reconnect attempt (%d) [%s]", attempt, self._roaster_key, exc_info=True)
                            pass
                        await self._run_adapter_connect(self._adapter)
                        self._connect_duration_ms = round((time.monotonic() - connect_started) * 1000)
                        self._environment.note_io("connect", self._connect_duration_ms / 1000)
                        self._connected = True
                        self._consecutive_errors = 0
                        self._error = None
                        self._diagnostics.clear_frames()
                        self._diagnostic_has_sample = False
                        self._reset_probe_filters()
                        self._ror_warmup = config.ROR_WARMUP_READS
                        if self._connection_incident is not None:
                            self._connection_incident.transport_restored_at = time.monotonic()
                        _log.info("자동 재연결 성공: %s", self._roaster_key)
                        sentry_sdk.add_breadcrumb(
                            category="hardware",
                            message=f"reconnected: {self._roaster_key} ({self._protocol}) after {attempt} attempts",
                            level="info",
                        )
                        return
                    except ConnectCancelled:
                        # 사용자가 /disconnect 했다. 여기서는 어댑터를 건드리지 않는다 —
                        # 이 절은 await 없이 끝나야 한다(이 태스크도 cancel 대상이라
                        # 다음 await에서 CancelledError가 정리 도중 꽂힌다).
                        # 어댑터 정리는 곧이어 실행될 _disconnect_internal이 맡는다.
                        return
                    except Exception as exc:
                        self._error = _format_connection_error(
                            exc, self._protocol, self._merged_params
                        )
                        _log.warning("재연결 실패 (%d): %s", attempt, exc)
                        sentry_sdk.add_breadcrumb(
                            category="hardware",
                            message=f"reconnect failed ({attempt}): {exc}",
                            level="error",
                        )
                        self._connect_duration_ms = round((time.monotonic() - connect_started) * 1000)
                        self._environment.note_io("connect", self._connect_duration_ms / 1000, exc)
                        if self._connection_incident is None:
                            self._begin_connection_incident(exc, "reconnect_failed")
                            if self._connection_incident is not None:
                                self._connection_incident.reconnect_attempts = attempt
                        if self._connection_incident is not None:
                            self._connection_incident.reconnect_failures += 1
                        # Same observed cause stays suppressed until fresh validated data.
                        self._record_diagnostic(self._null_payload(reconnecting=True))
                        self._capture_hardware_error(exc, "reconnect_failed", once=True)
                        self._record_prolonged_connection()
        finally:
            self._reconnect_attempt = 0

    def _reconnecting(self) -> bool:
        return self._reconnect_task is not None and not self._reconnect_task.done()

    def _null_payload(self, reconnecting: bool) -> dict[str, Any]:
        """연결 없음/읽기 실패 시의 빈 응답. bt=None은 프론트의 연결 끊김 신호다."""
        return {
            "bt": None,
            "bt_raw": None,
            "et": None,
            "et_raw": None,
            "ror": 0.0,
            "ror_et": 0.0,
            "heater": None,
            "fan": 0,
            "drum": 0,
            "timestamp": time.monotonic(),
            "stale": False,
            "reconnecting": reconnecting,
        }

    async def read_temperatures(self) -> dict[str, Any]:
        """센서 갱신의 단일 창구. EMA/RoR/에러 카운터/재연결을 건드리는 유일한 경로다."""
        async with self._read_lock:
            payload = await self._refresh_reading()
            if self._connection_incident is not None:
                return {**payload, "incident_id": self._connection_incident.incident_id}
            return payload

    async def _refresh_reading(self) -> dict[str, Any]:
        reconnecting = self._reconnecting()
        # await 도중 disconnect/재연결로 self._adapter가 교체될 수 있어 스냅샷을 잡는다 (H4)
        adapter = self._adapter
        epoch = self._connection_epoch
        if not self._connected or adapter is None:
            return self._null_payload(reconnecting)
        try:
            # 어댑터 hang 시 /temperatures가 무기한 pending 되지 않도록 전역 타임아웃 (H7).
            # 주의: executor 스레드에서 도는 동기 드라이버 자체는 중단되지 않는다.
            read_started = time.monotonic()
            reading = await asyncio.wait_for(adapter.read(), timeout=config.READ_TIMEOUT)
            read_seconds = time.monotonic() - read_started
            # 예외 없이 돌아온 센티넬/NaN도 실패로 승격 — 아래 except가 stale/재연결을 담당 (H1)
            _validate_bt(reading.bt)
            for role in ("heater", "fan", "drum"):
                value = getattr(reading, role)
                if value is not None and not math.isfinite(value):
                    raise ValueError(f"Non-finite {role} feedback")
        except Exception as exc:
            if self._adapter is not adapter or self._connection_epoch != epoch:
                # 읽는 도중 disconnect/재연결됨 — 사라진 어댑터의 실패는 조용히 버린다 (H4)
                return self._null_payload(self._reconnecting())
            self._read_duration_ms = round((time.monotonic() - read_started) * 1000)
            self._environment.note_io("read", self._read_duration_ms / 1000, exc)
            self._consecutive_errors += 1
            event = "first_read_failed" if self._last_good is None else "read_failed_disconnected"
            self._begin_connection_incident(exc, event, read_started)
            if (
                self._consecutive_errors <= config.STALE_TOLERANCE_READS
                and self._last_good is not None
            ):
                # fail-open: 일시 오류는 이전 값을 유지해 로스팅을 계속한다 (Artisan 방식)
                _log.warning(
                    "읽기 실패 (%d/%d) — 이전 값 유지: %s",
                    self._consecutive_errors,
                    config.STALE_TOLERANCE_READS,
                    exc,
                )
                sentry_sdk.add_breadcrumb(
                    category="hardware",
                    message=f"stale read ({self._consecutive_errors}/{config.STALE_TOLERANCE_READS}): {exc}",
                    level="warning",
                )
                self._shadow_reading(None)
                payload = {
                    **self._last_good,
                    "stale": True,
                    "bt_raw": None,
                    "et_raw": None,
                    "reconnecting": reconnecting,
                    "timestamp": time.monotonic(),
                }
                self._record_diagnostic(payload, epoch)
                return payload
            # 첫 read부터 실패(유지할 이전 값이 없음) = 연결은 됐지만 설정 불일치 의심.
            # 정상 동작 중 끊김(하드웨어/케이블 가능성)과 Sentry에서 구분 집계한다.
            first_read_failure = self._last_good is None
            event = "first_read_failed" if first_read_failure else "read_failed_disconnected"
            self._error = _format_connection_error(
                exc, self._protocol, self._merged_params, first_read_failure
            )
            self._connected = False
            # Sentry 이슈는 _capture_hardware_error가 담당한다. ERROR+exc_info는
            # LoggingIntegration이 같은 예외를 한 번 더 이슈로 만든다 (FC-1P).
            _log.warning("읽기 실패: %s", exc, exc_info=True)
            sentry_sdk.add_breadcrumb(
                category="hardware",
                message=f"{event}: {self._roaster_key} ({self._protocol}) — {exc}",
                level="error",
            )
            payload = self._null_payload(reconnecting=True)
            self._record_diagnostic(payload, epoch)
            self._capture_hardware_error(exc, event, once=True, diagnostic_epoch=epoch)
            self._record_prolonged_connection()
            if self._reconnect_task is None or self._reconnect_task.done():
                self._reconnect_task = asyncio.create_task(self._reconnect_loop())
            self._shadow_reading(None)
            return payload

        if self._adapter is not adapter or self._connection_epoch != epoch:
            # 성공 응답이 disconnect 이후에 도착 — _last_good/에러 카운터를 오염시키지 않는다 (H4)
            return self._null_payload(self._reconnecting())

        if self._consecutive_errors > 0:
            sentry_sdk.add_breadcrumb(
                category="hardware",
                message=f"read recovered: {self._roaster_key} after {self._consecutive_errors} errors",
                level="info",
            )
        self._consecutive_errors = 0
        self._read_duration_ms = round(read_seconds * 1000)
        self._environment.note_io("read", read_seconds)
        self._record_connection_recovery(reading)
        if math.isfinite(reading.timestamp) and (
            self._last_valid_sample_timestamp is None or reading.timestamp > self._last_valid_sample_timestamp
        ):
            self._last_valid_sample_timestamp = reading.timestamp

        # Cached polling replies must not give one acquisition extra EMA weight or consume warmup.
        # Warmup RoR is unknown (None), not 0: a 0 after a mid-roast reconnect reads as a RoR crash
        # and lands in the TSV as a measurement.
        warming_up = self._ror_warmup > 0
        ror = self._last_good["ror"] if self._last_good is not None else 0.0
        ror_et = self._last_good["ror_et"] if self._last_good is not None else 0.0
        if not self._ror_window or reading.timestamp > self._ror_window[-1][0]:
            self._add_to_ror_window(reading.timestamp, reading.bt)
            ror = None if warming_up else round(self._compute_ror(), 2)
            if warming_up:
                self._ror_warmup -= 1
        if math.isfinite(reading.et) and reading.et > 0:
            et_timestamp = reading.et_timestamp if reading.et_timestamp is not None else reading.timestamp
            if not self._et_ror_window or et_timestamp > self._et_ror_window[-1][0]:
                self._add_to_et_ror_window(et_timestamp, reading.et)
                ror_et = None if warming_up else round(self._compute_et_ror(), 2)
        else:
            self._et_ror_window.clear()
            self._et_ema = None
            self._et_display_ema = None
            ror_et = 0.0

        # -1.0은 프로브 없음이라 남긴다. NaN/Inf만 JSON을 깨뜨리므로 그 샘플의 원본은 뺀다.
        et_raw = reading.et if math.isfinite(reading.et) else None
        et_display = self._et_display_ema
        read_units = self.read_units()
        payload = {
            "bt_raw": reading.bt,
            "bt": round(self._bt_display_ema if self._bt_display_ema is not None else reading.bt, 1),
            "et_raw": et_raw,
            "et": round(et_display, 1) if et_display is not None else None,
            "ror": ror,
            "ror_et": ror_et,
            # None = 화력 피드백 채널 없음. 0으로 바꾸면 TSV에 "측정 0"으로 남아
            # Replay가 빈 기록을 진짜 화력 0으로 재생한다.
            "heater": self._published_control("heater", self._feedback_control("heater", reading.heater, read_units)),
            "fan": self._published_control("fan", self._feedback_control("fan", reading.fan, read_units)),
            "drum": self._published_control("drum", self._feedback_control("drum", reading.drum, read_units)),
            "timestamp": reading.timestamp,
            "sensor_clock": f"{self._sensor_clock_id}:{self._connection_epoch}",
            "processing": {
                "read_units": read_units,
                "algorithm_version": config.MEASUREMENT_ALGORITHM_VERSION,
                "temperature_unit": "C",
                "ror_unit": "C/min",
                "timestamp_clock": "sidecar-monotonic-seconds",
                "display_ema_alpha": self._bt_display_alpha,
                "et_display_ema_alpha": self._et_display_alpha,
                "ror_ema_alpha": self._ror_ema_alpha,
                "et_ror_ema_alpha": self._et_ror_ema_alpha,
                "ror_window_sec": self._ror_window_secs,
                "ror_warmup_reads": config.ROR_WARMUP_READS,
            },
            "stale": False,
            "reconnecting": reconnecting,
        }
        extra_readings = _serialize_extra_readings(reading.extra_readings)
        if extra_readings:
            payload["extra_readings"] = extra_readings
        self._shadow_reading(None if reconnecting else reading)
        self._last_good = payload
        self._last_good_ts = time.monotonic()
        self._record_diagnostic(payload, epoch)
        self._note_read_duration(read_seconds, reading, diagnostic_epoch=epoch)
        return payload

    def _feedback_control(self, role: str, value: float | None, read_units: dict[str, str]) -> float | None:
        """A filled 0 on a channel this machine does not read is not a measurement."""
        if value is None or role not in self.read_channels():
            return None
        if role in read_units:
            return value
        return round(value, 1) if role == "drum" else int(round(value))

    def _published_control(self, role: str, value: float | None) -> float | None:
        if not machine_capability.publishes_control(self._protocol, self._roaster_key, self._merged_params, role):
            return None
        return value

    def read_channels(self) -> dict[str, dict[str, Any]]:
        return machine_capability.read_channels(self._protocol, self._roaster_key, self._merged_params)

    def read_units(self) -> dict[str, str]:
        return machine_capability.read_units(self._protocol, self._roaster_key, self._merged_params)

    def last_applied(self) -> dict[str, float]:
        """이 연결에서 마지막으로 쓴 role별 값. 쓴 적 없으면 빈 dict."""
        return dict(self._last_applied)

    def write_limits(self) -> dict[str, dict[str, Any]]:
        """쓰기 가능한 role → spec. 어댑터가 아니라 병합된 연결 파라미터에서 유도한다."""
        return machine_capability.write_limits(self._protocol, self._merged_params)

    def _control_writable(self) -> bool:
        return machine_capability.control_writable(self._protocol, self._roaster_key, self._merged_params)

    async def control(
        self,
        heater: float | None = None,
        fan: float | None = None,
        drum: float | None = None,
        *,
        retry_epoch: int | None = None,
    ) -> dict[str, float]:
        """어댑터 제어 완료 후 클램프한 논리 명령값을 돌려준다.

        설정값 읽기 검증은 어댑터의 verify_readback 맵을 따른다. 실측 화력이나
        버너 동작을 확인한 응답은 아니다.

        미연결/쓰기 미지원이면 ControlUnavailable을 던진다. 조용히 성공을
        반환하면 UI가 명령이 먹은 것으로 오해한다 — 화력 제어에서는 치명적이다.
        """
        requested = {k: v for k, v in
                     (("heater", heater), ("fan", fan), ("drum", drum)) if v is not None}
        if not requested:
            return {}

        # read와 동일하게 어댑터를 스냅샷 — await 도중 disconnect되면 조용히 무시한다 (H4)
        adapter = self._adapter
        if self._resetting:
            raise ControlUnavailable("로스터 초기화 중입니다.")
        if not self._connected or adapter is None:
            raise ControlUnavailable("머신이 연결되지 않았습니다.")
        if not machine_capability.protocol_writable(self._protocol):
            raise ControlUnavailable("이 머신은 제어 쓰기를 지원하지 않습니다.")

        write_map = self.write_limits()
        if not write_map:
            raise ControlUnavailable("이 머신은 제어 쓰기를 지원하지 않습니다.")
        unsupported = [r for r in requested if r not in write_map]
        if unsupported:
            raise ControlRangeError(
                f"이 머신은 {', '.join(unsupported)} 제어를 지원하지 않습니다."
            )

        applied = clamp_command({k: float(v) for k, v in requested.items()}, write_map)
        epoch = self._connection_epoch
        retry_role = next(iter(applied)) if len(applied) == 1 else None
        retry_control = getattr(adapter, "retry_control", None)

        if retry_epoch is not None:
            if (
                retry_epoch != epoch or retry_role not in {"heater", "fan"}
                or self._control_requests.get(retry_role) != (epoch, applied[retry_role])
                or self._control_retry_counts.get(retry_role, 0) >= 2
            ):
                raise ControlUnavailable("재시도할 제어 명령의 연결 또는 제어권이 변경되었습니다.")
            spec = write_map[retry_role]
            if retry_role != "heater" and (
                not callable(retry_control)
                or spec.get("verify_readback") is not True
            ):
                raise ControlUnavailable("이 채널은 확인 후 재시도를 지원하지 않습니다.")
            self._control_retry_counts[retry_role] = self._control_retry_counts.get(retry_role, 0) + 1
        else:
            for role, value in applied.items():
                self._control_versions[role] += 1
                self._control_requests[role] = (epoch, value)
                self._control_retry_counts[role] = 0
        if retry_epoch is None:
            self._hw_alerts_sent.discard("control_write_failed")
        command_version = self._control_versions.get(retry_role)

        def retry_is_current() -> bool:
            return (
                self._adapter is adapter and self._connected and not self._resetting
                and self._connection_epoch == epoch
                and self._control_versions.get(retry_role) == command_version
            )

        try:
            if retry_epoch is not None and callable(retry_control):
                await retry_control(retry_role, applied[retry_role], retry_is_current)
            else:
                await adapter.control(**applied)
        except Exception:
            if self._adapter is not adapter:
                return {}
            self._control_breadcrumb(applied, ok=False)
            raise
        if self._adapter is not adapter or not self._connected or self._resetting or self._connection_epoch != epoch:
            return {}
        if retry_epoch is not None and not retry_is_current():
            return {}
        self._control_breadcrumb(applied, ok=True)
        self._last_applied.update(applied)
        return applied

    async def set_temperature_setpoint(self, sv: float, expected_epoch: int, request_current: Callable[[], bool]) -> float:
        """Explicit manual machine limit; never routed through heater/Replay/Drop."""
        async with self._lock:
            spec = ROASTER_REGISTRY.get(self._roaster_key, {}).get("temperature_setpoint_control")
            if (
                not self._connected or self._resetting or self._connection_epoch != expected_epoch
                or not request_current() or not spec
                or not callable(getattr(self._adapter, "set_temperature_setpoint", None))
            ):
                raise ControlUnavailable("온도 제한을 설정할 연결이 변경되었거나 지원하지 않습니다.")
            if not math.isfinite(sv) or not spec["min"] <= sv <= spec["max"]:
                raise ControlRangeError(f"온도 제한은 {spec['min']}~{spec['max']}°C 범위여야 합니다.")
            applied = round(sv, 1)
            await self._adapter.set_temperature_setpoint(applied, spec)
            return applied

    def _control_breadcrumb(self, applied: dict[str, float], *, ok: bool) -> None:
        """제어 쓰기 궤적 — 에러 이벤트에 첨부될 문맥. 값 시계열은 남기지 않는다."""
        sentry_sdk.add_breadcrumb(
            category="control",
            message="control write ok" if ok else "control write failed",
            level="info" if ok else "error",
            data={
                "roaster": self._roaster_key,
                "protocol": self._protocol,
                "roles": sorted(applied),
            },
        )

    async def enter_standby(self) -> None:
        """UI의 READY 버튼과 연동. 어댑터가 지원하면 standby 진입을 알린다."""
        async with self._lock:
            if (
                self._adapter is not None
                and self._connected
                and hasattr(self._adapter, "enter_standby")
            ):
                await self._adapter.enter_standby()

    async def start_roast(self) -> None:
        """UI의 Charge 버튼과 연동. 어댑터가 지원하면 타이머를 리셋하고, RoR 윈도우를 초기화."""
        async with self._lock:
            self._roast_active = True
            self._reset_probe_filters()
            self._ror_warmup = config.ROR_WARMUP_READS
            if self._adapter is not None and hasattr(self._adapter, "start_roast"):
                await self._adapter.start_roast()

    async def reset_roast(self) -> None:
        """배치 계산 상태를 초기화한다. 재연결을 통한 예열 복귀는 가상 머신만 한다."""
        async with self._lock:
            # 웹뷰는 Drop 직후 /reset을 보낸다. 다음 배치 예열 중 기기 미발견은 로스팅 전으로 본다.
            self._roast_active = False
            self._reset_probe_filters()
            self._ror_warmup = config.ROR_WARMUP_READS
            if self._adapter is None:
                return

            # 실제 장비 연결은 배치 경계와 무관하게 유지한다.
            if self._protocol != "virtual":
                return

            self._connection_epoch += 1
            self._door_opens.clear()
            self._last_applied = {}
            self._resetting = True
            self._connected = False
            connect_started = time.monotonic()
            try:
                try:
                    await self._adapter.disconnect()
                except Exception:
                    pass
                await self._adapter.connect()
                self._connected = True
                self._error = None
                self._consecutive_errors = 0
            except Exception as exc:
                self._connected = False
                self._error = _format_connection_error(
                    exc, self._protocol, self._merged_params
                )
                # WARNING: an ERROR log would reach Sentry first and dedupe away the tagged event.
                _log.warning("reset 재연결 실패: %s", exc, exc_info=True)
                self._connect_duration_ms = round((time.monotonic() - connect_started) * 1000)
                self._begin_connection_incident(exc, "reset_failed", connect_started)
                self._capture_hardware_error(exc, "reset_failed", once=True)
                # _refresh_reading은 _connected=False면 재연결을 안 띄운다.
                # 루프는 sleep 후 lock을 잡으므로 여기서 spawn해도 데드락 없음.
                if self._reconnect_task is None or self._reconnect_task.done():
                    self._reconnect_task = asyncio.create_task(self._reconnect_loop())
                raise
            finally:
                self._resetting = False

    def update_settings(self, settings: dict[str, Any]) -> None:
        """프론트엔드 설정 변경을 런타임에 반영."""
        for key, attr in (
            ("bt_display_ema_alpha", "_bt_display_alpha"),
            ("et_display_ema_alpha", "_et_display_alpha"),
            ("ror_ema_alpha", "_ror_ema_alpha"),
            ("et_ror_ema_alpha", "_et_ror_ema_alpha"),
        ):
            if key not in settings:
                continue
            alpha = _display_alpha_setting(settings[key])
            if alpha is not None:
                setattr(self, attr, alpha)
        if "ror_window_sec" in settings:
            try:
                v = float(settings["ror_window_sec"])
                # NaN이면 cutoff 비교가 항상 False → deque가 무한 증가한다
                if math.isfinite(v):
                    self._ror_window_secs = max(5.0, min(120.0, v))
            except (TypeError, ValueError):
                pass

    def status(self) -> dict[str, Any]:
        uptime = round(time.monotonic() - self._start_time, 1) if self._connected else 0
        reg = ROASTER_REGISTRY.get(self._roaster_key, {})
        reconnecting = self._reconnect_task is not None and not self._reconnect_task.done()
        return {
            "connected": self._connected,
            "machine_id": self._machine_id,
            "connection_epoch": self._connection_epoch,
            "reconnecting": reconnecting,
            "reconnect_attempt": self._reconnect_attempt,
            **({"incident_id": self._connection_incident.incident_id} if self._connection_incident else {}),
            "roaster": self._roaster_key,
            "display_name": reg.get("display_name", ""),
            "brand": reg.get("brand", ""),
            "capabilities": list(dict.fromkeys([*reg.get("capabilities", []), *self.read_channels()])),
            "read_units": self.read_units(),
            # 제어 능력은 레지스트리 capabilities(표시용)와 다르다 — 실제로 쓸 수 있는
            # role만 담는다. writable=false면 프론트는 제어 UI를 렌더하지 않는다.
            "control": {
                "writable": self._control_writable(),
                "limits": self.write_limits(),
                **({"temperature_setpoint": {
                    key: reg["temperature_setpoint_control"][key]
                    for key in ("min", "max", "unit", "label")
                    if key in reg["temperature_setpoint_control"]
                }} if reg.get("temperature_setpoint_control") else {}),
            },
            "uptime": uptime,
            "error": self._error,
        }

    async def door_probe(
        self, action: str, *, expected_epoch: int | None = None, automatic: bool = False,
        request_current: Callable[[], bool] | None = None,
    ) -> dict[str, Any]:
        """W45A/W60A·W30A PRO Artisan 명령/명시적 읽기. 전송 완료는 물리 동작 확인이 아니다."""
        if not automatic:
            return await self._send_door_probe(action, expected_epoch=expected_epoch, request_current=request_current)
        # Judged on arrival, recorded once the delivery is known: recording must not delay the write.
        report = self._shadow_actual(action, self._door_clock())
        machine = (self._roaster_key, self._protocol)
        # refused: nothing was written. uncertain: the write started and the command then failed.
        delivery = "refused"
        def on_write() -> None:
            nonlocal delivery
            delivery = "uncertain"
        try:
            result = await self._send_door_probe(
                action, expected_epoch=expected_epoch, automatic=True, request_current=request_current, on_write=on_write,
            )
            delivery = "sent"
            return result
        except asyncio.CancelledError:
            # The S7 worker thread outlives the cancelled call and may still write.
            on_write()
            raise
        finally:
            if report is not None:
                self._record_door_shadow({**report, "delivery": delivery}, machine)

    async def _send_door_probe(
        self, action: str, *, expected_epoch: int | None = None, automatic: bool = False,
        request_current: Callable[[], bool] | None = None, on_write: Callable[[], None] | None = None,
    ) -> dict[str, Any]:
        commands = {
            "read": None,
            "fill_open": 1,
            "fill_close": 2,
            "discharge_open": 5,
            "discharge_close": 6,
        }
        cooling = {"cooling_on": True, "cooling_off": False}
        stirrer = {"stirrer_on": True, "stirrer_off": False}
        if action not in commands and action not in cooling and action not in stirrer:
            raise ControlRangeError(
                "door probe action must be read, fill_open, fill_close, "
                "discharge_open, discharge_close, cooling_on, cooling_off, stirrer_on, or stirrer_off"
            )
        adapter = self._adapter
        epoch = self._connection_epoch
        stale = "문 명령의 연결 상태가 변경되었습니다."
        def link_current() -> bool:
            return (
                self._adapter is adapter and self._connected and not self._resetting
                and self._connection_epoch == epoch
                and (request_current is None or request_current())
            )
        def blocked() -> str | None:
            # Runs on the S7 worker thread too; read key by key, since iterating the dict races other writers.
            stamps = {name: self._door_opens.get(name) for name in ("fill_open", "discharge_open")}
            last_opens = {name: at for name, at in stamps.items() if at is not None}
            return door_interlock(action, automatic=automatic, now=self._door_clock(), last_opens=last_opens)
        # The adapter calls this under its I/O lock, with stamp=True only immediately before the write. Check and
        # stamp are atomic against a queued open, and a stamp exists exactly when the command may reach the PLC.
        def write_gate(stamp: bool) -> None:
            if reason := blocked():
                raise ControlUnavailable(reason)
            if stamp and action in ("fill_open", "discharge_open"):
                self._door_opens[action] = self._door_clock()
                if on_write is not None:
                    on_write()
        if expected_epoch is not None and (expected_epoch != epoch or action not in ("discharge_open", "fill_open", "fill_close") or not link_current()):
            raise ControlUnavailable(stale)
        supported, bit_only = machine_capability.door_action_support(self._protocol, self._roaster_key, action)
        variant = {"bit_only": True} if bit_only else {}
        if (
            not supported
            or not self._connected
            or adapter is None
            or not hasattr(adapter, "door_probe")
        ):
            raise ControlUnavailable("이 연결은 해당 문·냉각 명령을 지원하지 않습니다.")
        if reason := blocked():
            raise ControlUnavailable(reason)
        if action in cooling:
            if not hasattr(adapter, "cooling_fan_probe"):
                raise ControlUnavailable("이 연결은 쿨링팬 명령을 확인하지 않습니다.")
            result = await adapter.cooling_fan_probe(cooling[action], **variant)
        elif action in stirrer:
            if not hasattr(adapter, "stirrer_probe"):
                raise ControlUnavailable("이 연결은 교반기 명령을 확인하지 않습니다.")
            result = await adapter.stirrer_probe(stirrer[action], **variant)
        else:
            try:
                result = await adapter.door_probe(
                    commands[action], is_current=link_current if expected_epoch is not None else None, write_gate=write_gate,
                )
            except Exception as exc:
                if expected_epoch is not None and not link_current():
                    raise ControlUnavailable(stale) from exc
                raise
        if expected_epoch is not None and not link_current():
            raise ControlUnavailable(stale)
        result["action"] = action
        self._record_door_probe(action, result)
        return result

    # ── Door shadow: judges beside the frontend, never writes ──────────────

    def set_door_shadow(self, context: door_shadow.Context) -> None:
        """The frontend's facts for the shadow judgment. No machine I/O."""
        for report in self._door_shadow.set_context(context, self._door_clock()):
            self._record_door_shadow(report)

    def _shadow_reading(self, reading: Reading | None) -> None:
        """Feed the shadow one read; None is a read that is not a new valid reading."""
        try:
            if reading is None:
                self._door_shadow.interrupt()
                return
            for action in self._door_shadow.observe(
                reading.timestamp, reading.bt, epoch=self._connection_epoch
            ):
                _log.info("door shadow would open action=%s bt=%.1f", action, reading.bt)
        except Exception as exc:
            self._drop_door_shadow(exc)

    def _shadow_actual(self, action: str, arrived: float) -> dict[str, Any] | None:
        try:
            return self._door_shadow.note_actual(action, arrived)
        except Exception as exc:
            # Reported after the door command yields, so a shadow fault does not delay the write either.
            asyncio.get_running_loop().call_soon(self._drop_door_shadow, exc)
            return None

    def _drop_door_shadow(self, exc: Exception) -> None:
        """A shadow fault must never reach the read or door path. Its facts go; the next post restores them."""
        self._door_shadow = door_shadow.DoorShadow()
        try:
            _log.warning("door shadow failed (%s)", type(exc).__name__, exc_info=True)
            sentry_sdk.capture_exception(exc)
        except Exception:
            # Reporting is the last thing that could still raise into the read path.
            pass

    def _record_door_shadow(self, report: dict[str, Any], machine: tuple[str, str] | None = None) -> None:
        """One comparison per wait or roast. A match is evidence too, so every outcome is recorded.

        machine: (roaster, protocol) when the open arrived. The link may be gone by the time it is recorded.
        """
        roaster, protocol = machine or (self._roaster_key, self._protocol)
        try:
            outcome = report["outcome"]
            level = "info" if outcome == "match" else "warning"
            _log.log(logging.INFO if level == "info" else logging.WARNING, "door shadow %s", report)
            with sentry_sdk.new_scope() as scope:
                scope.set_tag("roaster", roaster)
                scope.set_tag("protocol", protocol)
                scope.set_tag("event", "door_shadow")
                scope.set_tag("action", report["action"])
                scope.set_tag("outcome", outcome)
                if "delivery" in report:
                    scope.set_tag("delivery", report["delivery"])
                scope.set_context("door_shadow", report)
                # Each comparison is separate evidence, at most a few per roast: skip the duplicate window.
                scope.set_extra(sentry_config.ADMITTED_MARKER, True)
                scope.fingerprint = ["door-shadow", report["action"], outcome]
                scope.capture_message("door shadow", level=level)
        except Exception:
            _log.exception("door shadow sentry record failed")

    def _record_door_probe(self, action: str, result: dict[str, Any]) -> None:
        """버튼 결과. 문 이동 여부는 넣지 않는다."""
        diagnostics = result.pop("diagnostics", None)
        facts = {
            "action": action,
            "wrote": result.get("wrote"),
            "command_before": result.get("command_before"),
            "command_after": result.get("command_after"),
            "command_held": result.get("command_held"),
            "discharge_open_before": result.get("discharge_open_before"),
            "discharge_open_after": result.get("discharge_open_after"),
            "cool_fan_before": result.get("cool_fan_before"),
            "cool_fan_after": result.get("cool_fan_after"),
            "cool_fan_held": result.get("cool_fan_held"),
            "stirrer_before": result.get("stirrer_before"),
            "stirrer_after": result.get("stirrer_after"),
            "stirrer_held": result.get("stirrer_held"),
        }
        held = facts["command_held"]
        fan_held = facts["cool_fan_held"]
        stirrer_held = facts["stirrer_held"]
        _log.info(
            "w60a door probe action=%s wrote=%s command %s->%s held=%s discharge_bit %s->%s cool_fan %s->%s fan_held=%s stirrer %s->%s stirrer_held=%s",
            action,
            facts["wrote"],
            facts["command_before"],
            facts["command_after"],
            held,
            facts["discharge_open_before"],
            facts["discharge_open_after"],
            facts["cool_fan_before"],
            facts["cool_fan_after"],
            fan_held,
            facts["stirrer_before"],
            facts["stirrer_after"],
            stirrer_held,
        )
        try:
            level = "warning" if held is False or fan_held is False or stirrer_held is False else "info"
            held_tag = "none" if held is None else str(bool(held)).lower()
            with sentry_sdk.new_scope() as scope:
                scope.set_tag("roaster", self._roaster_key)
                scope.set_tag("protocol", self._protocol)
                scope.set_tag("event", "door_probe")
                scope.set_tag("action", action)
                scope.set_tag("command_held", held_tag)
                scope.set_context("door_probe", facts)
                if isinstance(diagnostics, dict):
                    scope.set_context("s7_operation", diagnostics)
                scope.fingerprint = ["door-probe", action, held_tag]
                scope.capture_message("w60a door probe", level=level)
            sentry_sdk.add_breadcrumb(
                category="hardware",
                message="w60a door probe",
                level=level,
                data=facts,
            )
        except Exception:
            _log.exception("door probe sentry record failed")

    async def probe(self) -> dict[str, Any]:
        """단발 진단 읽기 — EMA/stale 처리를 우회하고 어댑터 원시 값과 소요 시간을 반환.

        실기기에서 Artisan과 값을 직접 비교(A/B)하기 위한 디버깅 전용 경로.
        """
        adapter = self._adapter
        if adapter is None:
            return {"ok": False, "error": "연결된 어댑터 없음"}
        t0 = time.monotonic()
        try:
            r = await adapter.read()
            result = {
                "ok": True,
                "raw": {
                    "bt": r.bt,
                    "et": r.et,
                    "heater": r.heater,
                    "fan": r.fan,
                    "drum": r.drum,
                },
            }
            result["elapsed_ms"] = round((time.monotonic() - t0) * 1000, 1)
            return result
        except Exception as exc:
            return {
                "ok": False,
                "elapsed_ms": round((time.monotonic() - t0) * 1000, 1),
                "error": str(exc),
            }

    def _reset_probe_filters(self) -> None:
        """프로브 EMA와 RoR 창을 비운다.

        연결, 끊김, 재연결, Charge, 리셋이 같은 필드를 지운다. RoR 웜업 횟수는
        호출자가 정한다. 끊김은 웜업을 바꾸지 않는다.
        """
        self._ror_window.clear()
        self._et_ror_window.clear()
        self._bt_ema = None
        self._et_ema = None
        self._bt_display_ema = None
        self._et_display_ema = None

    def _add_to_ror_window(self, ts: float, bt: float) -> None:
        if self._bt_ema is None:
            self._bt_ema = bt
        else:
            self._bt_ema = self._ror_ema_alpha * bt + (1.0 - self._ror_ema_alpha) * self._bt_ema
        if self._bt_display_ema is None:
            self._bt_display_ema = bt
        else:
            self._bt_display_ema = self._bt_display_alpha * bt + (1.0 - self._bt_display_alpha) * self._bt_display_ema
        self._ror_window.append((ts, self._bt_ema))
        cutoff = ts - self._ror_window_secs
        while self._ror_window and self._ror_window[0][0] < cutoff:
            self._ror_window.popleft()

    def _add_to_et_ror_window(self, ts: float, et: float) -> None:
        if self._et_ema is None:
            self._et_ema = et
        else:
            self._et_ema = self._et_ror_ema_alpha * et + (1.0 - self._et_ror_ema_alpha) * self._et_ema
        if self._et_display_ema is None:
            self._et_display_ema = et
        else:
            self._et_display_ema = self._et_display_alpha * et + (1.0 - self._et_display_alpha) * self._et_display_ema
        self._et_ror_window.append((ts, self._et_ema))
        cutoff = ts - self._ror_window_secs
        while self._et_ror_window and self._et_ror_window[0][0] < cutoff:
            self._et_ror_window.popleft()

    def _compute_ror(self) -> float:
        """BT의 최근 30초 선형 최소제곱 기울기 (°C/min)."""
        return self._least_squares_slope(self._ror_window)

    def _compute_et_ror(self) -> float:
        """ET의 최근 30초 선형 최소제곱 기울기 (°C/min)."""
        return self._least_squares_slope(self._et_ror_window)

    def _least_squares_slope(self, window: deque[tuple[float, float]]) -> float:
        if len(window) < 2:
            return 0.0
        t0 = window[0][0]
        xs = [(t - t0) / 60.0 for t, _ in window]
        ys = [v for _, v in window]
        n = len(xs)
        sx, sy = sum(xs), sum(ys)
        sxy = sum(x * y for x, y in zip(xs, ys))
        sx2 = sum(x * x for x in xs)
        denom = n * sx2 - sx * sx
        if abs(denom) < 1e-9:
            return 0.0
        return (n * sxy - sx * sy) / denom
