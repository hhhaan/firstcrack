"""
사이드카 Sentry 단일 통합 지점.

프론트엔드(`src/shared/lib/sentry.ts`)·Rust(`src-tauri/src/sentry_config.rs`)와 같은
프로젝트 하나를 쓰고 `runtime` 태그로만 갈린다. 정책도 셋이 동일하다:

- 자동 활성은 **패키징/Tauri spawn**일 때만. 맨손으로 띄운 venv 사이드카는 꺼져 있다.
  스모크 테스트는 `SIDECAR_SENTRY_SMOKE=1|true`로 명시 opt-in한다.
- `SIDECAR_DISABLE_SENTRY`는 하드 오프 — frozen/smoke보다 우선한다 (pytest 보호막).
- release는 앱 버전 기준 `first-crack@<semver>`. crate/패키지 이름을 쓰면
  프론트와 릴리스가 갈라져 이슈가 두 곳에 쌓인다.
- 조치 가능한 오류만 이슈로 남긴다. 예상된 4xx(401 토큰 불일치 포함)·취소·정상 종료는 버린다.
- snap7 라이브러리의 recv timeout ERROR 로그는 버린다. 같은 사고는 manager가
  `read_failed_disconnected` 등으로 분류해 capture_exception한다.
- 비밀·연결 대상·로컬 경로는 before_send/before_breadcrumb 한 곳에서만 지운다.
- 같은 fingerprint는 DUPLICATE_WINDOW_S(10분)에 한 번만 보낸다. 버린 횟수는 다음에 나가는
  같은 fingerprint 이벤트의 extra `duplicates_suppressed`에 붙는다 (#1314).
"""
from __future__ import annotations

import asyncio
import os
import re
import sys
import threading
import time
from collections import OrderedDict
from typing import Any, Callable, Mapping, Sequence

import sentry_sdk
from sentry_sdk.integrations.aiohttp import AioHttpIntegration
from sentry_sdk.integrations.asyncio import AsyncioIntegration

# DSN은 클라이언트 공개값 (프론트/Rust도 동일하게 하드코딩) — 빌드 시크릿 의존 제거
# 기존 DSN (나중에 되돌릴 예정): "https://a7ad70395dfd0d01e1a94e04fdf4e0e1@o4511400846884864.ingest.us.sentry.io/4511400857042944"
SENTRY_DSN = (
    "https://6f481b2630095f691ca8bc2464ef5a46@o4512570121191424.ingest.us.sentry.io/4512570137182208"
)

REDACTED = "[redacted]"
MAX_DEPTH = 5

_TRUTHY = frozenset({"1", "true"})
_SEMVER = re.compile(r"\d+\.\d+\.\d+(?:[-+][0-9A-Za-z.\-]+)?")

_SENSITIVE_KEY = re.compile(r"password|token|secret|authorization|cookie", re.I)
_REDACTED_KEYS = frozenset({"host", "port", "comport", "serial", "address", "path", "query_string"})

# URL 쿼리는 통째로. 문자열/JSON 구분자에서 멈춰야 뒤따르는 본문이 함께 잘리지 않는다.
_URL_QUERY = re.compile(r"(https?://[^\s?]+)\?[^\s\"'<>)\]},;]*", re.I)
# `key=value` / `"key": "value"` 형태. Bearer/Basic 접두는 값에 포함해 함께 지운다.
# 키 앞을 고정하지 않아 `SIDECAR_TOKEN=…`처럼 접두사가 붙은 형태도 잡힌다.
_SENSITIVE_ASSIGNMENT = re.compile(
    r"(password|token|secret|authorization|cookie|host|port|comport|serial|address|path)"
    r"([\"']?\s*[=:]\s*[\"']?)(?:(?:bearer|basic|token)\s+)?[^\s\"',;)}\]&]+",
    re.I,
)
# 사용자 홈 아래 경로는 계정명이 그대로 PII다.
_HOME_PATH = re.compile(r"(?:/Users/|/home/|[A-Za-z]:\\Users\\)[^\s\"',;)}\]]+")
_DEVICE_UUID = re.compile(
    r"(\b(?:address|device)(?: with)?(?: address)?\s+[\"']?)"
    r"[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}\b",
    re.I,
)
_IP_ENDPOINT = re.compile(
    r"(?<![\w.])(?:\d{1,3}\.){3}\d{1,3}(?::\d+)?"
    r"|\[[0-9a-fA-F:]+\](?::\d+)?"
    r"|(?<![\w:])(?:[0-9a-fA-F]{0,4}:){2,7}[0-9a-fA-F]{0,4}(?![\w:])"
)


# 같은 fingerprint 이벤트를 다시 보내기까지의 간격. Sentry는 이벤트 수로 과금한다 (#1314).
DUPLICATE_WINDOW_S = 600.0
_DUPLICATE_MAX_KEYS = 512
_DIGITS = re.compile(r"\d+")


class DuplicateWindow:
    """fingerprint마다 window_s에 한 번만 통과시키고, 막은 횟수를 다음 통과분에 넘긴다.

    before_send(SDK 전송 스레드)와 manager(이벤트 루프)가 함께 쓰므로 잠근다.
    키 수는 상한을 두고 가장 오래된 것부터 버린다 — 버려진 키는 다음 이벤트가 바로 나간다.
    """

    def __init__(
        self,
        window_s: float = DUPLICATE_WINDOW_S,
        max_keys: int = _DUPLICATE_MAX_KEYS,
        clock: Callable[[], float] = time.monotonic,
    ) -> None:
        self.window_s = window_s
        self._max_keys = max_keys
        self._clock = clock
        self._lock = threading.Lock()
        # key → (마지막으로 보낸 시각, 그 뒤로 막은 횟수)
        self._entries: OrderedDict[str, tuple[float, int]] = OrderedDict()

    def would_admit(self, key: str) -> bool:
        with self._lock:
            entry = self._entries.get(key)
            return entry is None or self._clock() - entry[0] >= self.window_s

    def admit(self, key: str) -> int | None:
        """통과면 직전 창에서 막은 횟수(0 이상), 막으면 None."""
        with self._lock:
            now = self._clock()
            entry = self._entries.get(key)
            if entry is not None and now - entry[0] < self.window_s:
                self._entries[key] = (entry[0], entry[1] + 1)
                return None
            self._entries[key] = (now, 0)
            self._entries.move_to_end(key)
            while len(self._entries) > self._max_keys:
                self._entries.popitem(last=False)
            return entry[1] if entry is not None else 0

    def reset(self) -> None:
        with self._lock:
            self._entries.clear()


DUPLICATES = DuplicateWindow()
# 호출부가 이미 DUPLICATES.admit()을 통과시킨 이벤트 표시. before_send가 지우고 창을 다시 세지 않는다.
ADMITTED_MARKER = "_duplicate_window_admitted"


def fingerprint_key(fingerprint: Sequence[Any]) -> str:
    return "\x1f".join(str(part) for part in fingerprint)


def duplicate_key(event: Mapping[str, Any]) -> str:
    """명시 fingerprint가 있으면 그것, 없으면 Sentry 기본 그룹핑에 가까운 값으로 키를 만든다."""
    fingerprint = event.get("fingerprint")
    if fingerprint and list(fingerprint) != ["{{ default }}"]:
        return fingerprint_key(fingerprint)
    values = (event.get("exception") or {}).get("values") or []
    if values:
        last = values[-1]
        # 포트·재시도 횟수처럼 바뀌는 숫자는 같은 사고로 본다.
        detail = _DIGITS.sub("#", str(last.get("value") or ""))[:200]
        return fingerprint_key(("exception", event.get("logger") or "", last.get("type") or "", detail))
    logentry = event.get("logentry") or {}
    message = logentry.get("message") or event.get("message") or ""
    return fingerprint_key(("message", event.get("logger") or "", _DIGITS.sub("#", str(message))[:200]))


def _env(env: Mapping[str, str] | None) -> Mapping[str, str]:
    return os.environ if env is None else env


def _is_smoke(env: Mapping[str, str] | None = None) -> bool:
    return _env(env).get("SIDECAR_SENTRY_SMOKE", "").strip().lower() in _TRUTHY


def _is_frozen(frozen: bool | None) -> bool:
    return bool(getattr(sys, "frozen", False)) if frozen is None else frozen


def is_enabled(env: Mapping[str, str] | None = None, *, frozen: bool | None = None) -> bool:
    """패키징(frozen) 또는 Tauri spawn(SIDECAR_VERSION), 아니면 명시 스모크일 때만 켠다."""
    env = _env(env)
    if env.get("SIDECAR_DISABLE_SENTRY"):
        return False
    return _is_frozen(frozen) or bool(env.get("SIDECAR_VERSION")) or _is_smoke(env)


def release_name(env: Mapping[str, str] | None = None) -> str:
    version = _env(env).get("SIDECAR_VERSION", "").strip()
    return f"first-crack@{version if _SEMVER.fullmatch(version) else 'unknown'}"


def environment_name(env: Mapping[str, str] | None = None, *, frozen: bool | None = None) -> str:
    env = _env(env)
    if _is_smoke(env):
        return "development"
    return "production" if (_is_frozen(frozen) or env.get("SIDECAR_VERSION")) else "development"


def scrub_text(value: str) -> str:
    value = _URL_QUERY.sub(rf"\1?{REDACTED}", value)
    value = _SENSITIVE_ASSIGNMENT.sub(rf"\1\2{REDACTED}", value)
    value = _HOME_PATH.sub(REDACTED, value)
    value = _DEVICE_UUID.sub(rf"\1{REDACTED}", value)
    return _IP_ENDPOINT.sub(REDACTED, value)


def scrub(value: Any, depth: int = 0) -> Any:
    if isinstance(value, str):
        return scrub_text(value)
    if isinstance(value, (list, tuple)):
        if depth >= MAX_DEPTH:
            return REDACTED
        return [scrub(item, depth + 1) for item in value]
    if not isinstance(value, dict):
        return value
    if depth >= MAX_DEPTH:
        return REDACTED
    return {
        key: REDACTED
        if _SENSITIVE_KEY.search(str(key)) or str(key).lower() in _REDACTED_KEYS
        else scrub(item, depth + 1)
        for key, item in value.items()
    }


def set_identity(user_id: Any, workspace_id: Any) -> None:
    """Attribute machine failures like the webview does: ids only, cleared when absent."""
    user = user_id if isinstance(user_id, str) and 0 < len(user_id) <= 64 else None
    workspace = workspace_id if isinstance(workspace_id, str) and 0 < len(workspace_id) <= 64 else None
    # Global scope: aiohttp forks an isolation scope per request, so /connect's would not reach /temperatures.
    scope = sentry_sdk.get_global_scope()
    scope.set_user({"id": user} if user else None)
    if workspace:
        scope.set_tag("workspace.id", workspace)
    else:
        scope.remove_tag("workspace.id")


def is_actionable(exc: BaseException | None) -> bool:
    """미처리 예외·5xx·재시도 소진만 이슈. 취소/정상 종료/예상된 4xx는 버린다.

    429는 예외 — 레이트 리밋은 우리가 손봐야 하는 운영 문제다.
    """
    if exc is None:
        return True
    if isinstance(exc, (asyncio.CancelledError, KeyboardInterrupt, SystemExit, GeneratorExit)):
        return False
    status = getattr(exc, "status", None)
    if not isinstance(status, int):
        status = getattr(exc, "status_code", None)
    if isinstance(status, int) and 400 <= status < 500:
        return status == 429
    return True


def _hint_exception(hint: Mapping[str, Any] | None) -> BaseException | None:
    exc_info = (hint or {}).get("exc_info")
    return exc_info[1] if exc_info else None


def before_send(event: dict[str, Any], hint: Mapping[str, Any] | None) -> dict[str, Any] | None:
    # snap7.common / pymodbus ERROR 로그는 라이브러리 내부 기록이다 (PLC recv timeout, 무응답 재시도).
    # manager가 같은 사고를 분류해 capture_exception하므로 여기서 한 번 더 이슈를 만들지 않는다.
    logger_name = str(event.get("logger") or "")
    # pymodbus ERROR 로그도 같은 이유로 버린다 (FC-3E: 응답 없는 채널 하나가 폴링 틱마다 이슈가 됐다).
    # 실제 연결·읽기 실패는 manager가 분류해 capture한다.
    if logger_name.startswith(("snap7", "pymodbus")):
        return None
    if not is_actionable(_hint_exception(hint)):
        return None
    extra = event.get("extra")
    if isinstance(extra, dict) and extra.pop(ADMITTED_MARKER, False):
        suppressed: int | None = 0
    else:
        suppressed = DUPLICATES.admit(duplicate_key(event))
    if suppressed is None:
        return None
    if suppressed:
        event.setdefault("extra", {})["duplicates_suppressed"] = suppressed
        event["extra"]["duplicate_window_s"] = int(DUPLICATES.window_s)
    if isinstance(event.get("message"), str):
        event["message"] = scrub_text(event["message"])
    for exception in (event.get("exception") or {}).get("values", []):
        if isinstance(exception.get("value"), str):
            exception["value"] = scrub_text(exception["value"])
    for key in ("extra", "contexts", "request", "breadcrumbs", "tags", "logentry"):
        if event.get(key):
            event[key] = scrub(event[key])
    if isinstance(event.get("logentry"), dict):
        # Positional values have lost their sensitive field names; formatted text retains safe detail.
        event["logentry"].pop("params", None)
    return event


def before_breadcrumb(
    crumb: dict[str, Any], hint: Mapping[str, Any] | None
) -> dict[str, Any] | None:
    if isinstance(crumb.get("message"), str):
        crumb["message"] = scrub_text(crumb["message"])
    if crumb.get("data"):
        crumb["data"] = scrub(crumb["data"])
    return crumb


def init(env: Mapping[str, str] | None = None, *, frozen: bool | None = None) -> bool:
    """활성 조건이면 SDK를 초기화한다. 초기화 여부를 반환."""
    if not is_enabled(env, frozen=frozen):
        return False

    sentry_sdk.init(
        dsn=SENTRY_DSN,
        environment=environment_name(env, frozen=frozen),
        release=release_name(env),
        traces_sample_rate=0.1,
        # 전부 탐지 정책: ERROR 로그는 이슈, INFO 이상은 breadcrumb (LoggingIntegration 기본값).
        # AsyncioIntegration 없이는 create_task로 띄운 폴링 루프의 미처리 예외가 조용히 죽는다.
        # 폴링 루프가 같은 실패를 반복해도 before_send의 DUPLICATES 창이 10분에 한 건으로 묶는다.
        integrations=[AioHttpIntegration(), AsyncioIntegration()],
        send_default_pii=False,
        include_local_variables=False,
        max_request_body_size="never",
        before_send=before_send,
        before_breadcrumb=before_breadcrumb,
    )
    sentry_sdk.set_tag("runtime", "sidecar")
    return True
