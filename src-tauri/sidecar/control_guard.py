"""제어 명령 검증 — /control의 신뢰 경계.

어댑터는 미지원·미연결 쓰기를 거부한다(ControlUnavailable). 형식·범위 검사는
여기서 한 번에 한다. 순수 함수만 두어 I/O 없이 테스트할 수 있게 유지한다.

거부(400)와 클램프(200)의 기준:
  - **거부**: 숫자가 아니거나 NaN/Inf, 또는 이 머신이 쓸 수 없는 role.
    무엇을 쓰라는 건지 알 수 없는 요청이다.
  - **클램프**: 범위를 벗어난 수치. 머신 한계로 잘라서 적용하고 응답의
    `applied`로 실제 값을 돌려준다. 거부하면 "최대 화력" 의도가 아무것도
    적용되지 않은 채 실패하는데, 안전상 이득 없이 실패 모드만 늘어난다.
"""

import math
from collections.abc import Mapping
from typing import Any

# control()이 받는 role. write_map에 있어야 실제로 쓰인다.
WRITABLE_ROLES = ("heater", "fan", "drum")


class ControlRangeError(ValueError):
    """요청이 형식상 잘못됨 (비수치, NaN/Inf, 미지원 role) — HTTP 400."""


class ControlUnavailable(RuntimeError):
    """지금 쓸 수 없음 (미연결, 쓰기 맵 없음) — HTTP 409."""


def parse_retry_epoch(body: dict[str, Any]) -> int | None:
    if "retry_epoch" not in body:
        return None
    value = body["retry_epoch"]
    if isinstance(value, bool) or not isinstance(value, int) or value < 0:
        raise ControlRangeError("retry_epoch must be a nonnegative integer")
    return value


def parse_command(body: Any) -> dict[str, float]:
    """요청 바디에서 쓸 role만 뽑아 float으로 정규화한다 (형식 검증만).

    role 지원 여부는 머신 상태를 알아야 하므로 manager가 판단한다.
    빈 요청은 빈 dict를 반환한다 (no-op 허용).
    """
    if not isinstance(body, dict):
        raise ControlRangeError("요청 형식이 올바르지 않습니다.")
    cmd: dict[str, float] = {}
    for role in WRITABLE_ROLES:
        raw = body.get(role)
        if raw is None:
            continue
        if isinstance(raw, bool) or not isinstance(raw, (int, float, str)):
            raise ControlRangeError(f"{role} 값이 숫자가 아닙니다: {raw!r}")
        try:
            value = float(raw)
        except (TypeError, ValueError):
            raise ControlRangeError(f"{role} 값이 숫자가 아닙니다: {raw!r}") from None
        if not math.isfinite(value):
            raise ControlRangeError(f"{role} 값이 유효하지 않습니다: {raw!r}")
        cmd[role] = value
    return cmd


def clamp_command(
    cmd: dict[str, float], write_map: dict[str, dict[str, Any]]
) -> dict[str, float]:
    """write_map의 min/max로 자른다. 어댑터도 한 번 더 자르는 심층 방어."""
    clamped: dict[str, float] = {}
    for role, value in cmd.items():
        spec = write_map.get(role, {})
        lo = spec.get("min")
        hi = spec.get("max")
        if lo is not None:
            value = max(float(lo), value)
        if hi is not None:
            value = min(float(hi), value)
        clamped[role] = value
    return clamped


# Mirrors the frontend floors (TURNAROUND_FLOOR_MS 60 s after Drop in batchTurnaround.ts,
# DISCHARGE_FLOOR_SEC 180 s after Charge in useDoorAutomation.ts). Duplicated across languages; change both together.
# Beans charged while the drum is still emptying land straight in the cooling tray.
FILL_OPEN_AFTER_DISCHARGE_SECS = 60.0
# No real roast drops within three minutes of Charge.
DISCHARGE_OPEN_AFTER_FILL_SECS = 180.0

# 문 명령(DB2.30)을 보내도 되는 S7 머신. 프런트 supportsDischargeOpen(replay.ts)과 같이 바꾼다.
# 근거: Artisan Giesen/W45A.aset, W60A.aset, W30A_PRO.aset. W30A 기본형에는 문 명령이 없다.
DOOR_COMMAND_ROASTERS = frozenset({"giesen_w45a_w60a", "giesen_w30a_pro"})
# 쿨링팬·교반기만 있는 S7 머신. Artisan Giesen/{W1A,W1E,W6A,W6E,W15A,W15E,W30A}.aset:
# setDBbool(3,0,0,x), setDBbool(3,0,1,x) 한 번씩. DB2.30 명령 워드를 쓰지 않는다.
# Sample WPE/WPG 프리셋에는 이 버튼이 없어 giesen_sample 은 넣지 않는다.
# 프런트 COOLING_BIT_ROASTERS(replay.ts)와 같이 바꾼다.
COOLING_BIT_ROASTERS = frozenset({"giesen_w1", "giesen_standard", "giesen_w15a", "giesen_w15e", "giesen_w30a"})

# action → (earlier open it must wait for, floor, rejection message)
_DOOR_OPEN_FLOORS: dict[str, tuple[str, float, str]] = {
    "fill_open": ("discharge_open", FILL_OPEN_AFTER_DISCHARGE_SECS, "자동 호퍼 열기는 배출문을 연 뒤"),
    "discharge_open": ("fill_open", DISCHARGE_OPEN_AFTER_FILL_SECS, "자동 배출문 열기는 호퍼를 연 뒤"),
}


def door_interlock(action: str, *, automatic: bool, now: float, last_opens: Mapping[str, float]) -> str | None:
    """자동 문 열기를 지금 보내면 안 되는 이유. 보내도 되면 None.

    last_opens: 이 머신에 마지막으로 쓴(도달했을 수 있는) fill_open/discharge_open의 monotonic 시각.
    """
    rule = _DOOR_OPEN_FLOORS.get(action)
    if not automatic or rule is None:
        return None
    earlier, floor, subject = rule
    last = last_opens.get(earlier)
    if last is None or now - last >= floor:
        return None
    return f"{subject} {floor:.0f}초가 지나야 합니다 ({now - last:.0f}초 경과)."
