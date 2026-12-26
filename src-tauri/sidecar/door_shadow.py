"""Door shadow: the sidecar's own judgment of the two automatic door opens. It writes nothing.

The frontend still decides and sends the open (`useDoorAutomation.ts`). This module judges the same
rules from the readings the sidecar already takes, on the sidecar read clock alone, and reports how
its decision compares with the frontend's automatic open when that arrives. The reports are the
evidence for moving the judgment here later.

The frontend supplies what only it knows: the switch and its target, the wait or roast the door
belongs to and how long ago that started, and the actual-TP fact. Readings, the read clock and the connection epoch are the sidecar's own.

Rules mirror `doorGates.ts` and `batchTurnaround.ts`. The constants are duplicated across
languages; change both together. `tests/fixtures/door_traces.json` runs through both sides.
"""

import math
from dataclasses import dataclass, field
from typing import Any

from control_guard import ControlRangeError

RISE_C = 5.0  # TURNAROUND_RISE_C
WAIT_FLOOR_S = 60.0  # TURNAROUND_FLOOR_MS
DISCHARGE_FLOOR_S = 180.0  # DISCHARGE_FLOOR_SEC
HOLD_S = 1.0  # dwellHeld
# Readings further apart than this many polling intervals restart the hold.
GAP_POLLS = 1.5
# The shadow decision and the frontend's open this close together count as the same decision.
# The frontend also holds on its receipt clock, so it may need one more reading than the shadow.
TOLERANCE_POLLS = 2.0

ACTIONS = {"fill": "fill_open", "discharge": "discharge_open"}
_SPENT_LIMIT = 64


@dataclass(frozen=True)
class DoorFacts:
    """What the frontend knows about one door."""

    id: str
    target_bt: float | None
    # Every frontend-only gate at once: the switch armed on this connection, the roast state, a writable door.
    enabled: bool
    # Seconds since the wait (hopper) or the Charge (discharge) started, when the frontend sent this.
    age_s: float
    after_tp: bool = True


@dataclass(frozen=True)
class Context:
    epoch: int
    poll_s: float
    doors: dict[str, DoorFacts]


@dataclass(frozen=True)
class _Decision:
    """The reading the shadow would have opened on, with the facts it held then."""

    ts: float
    bt: float
    facts: DoorFacts


@dataclass
class _Door:
    facts: DoorFacts
    since: float
    # Hopper only: the lowest BT two consecutive readings reached after the first minute.
    low: float = math.inf
    last_bt: float | None = None
    hold_from: float | None = None
    hold_last: float = 0.0
    # Why the last reading did not open the door. "due" while the hold runs.
    reason: str = "no_reading"
    shadow: _Decision | None = None
    # What the frontend changed after the shadow decided. A late open then answers different facts.
    changed: set[str] = field(default_factory=set)
    reported: bool = False


def _number(value: Any, name: str, *, minimum: float | None = None) -> float:
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not math.isfinite(value):
        raise ControlRangeError(f"{name} must be a finite number")
    if minimum is not None and value < minimum:
        raise ControlRangeError(f"{name} must be at least {minimum:g}")
    return float(value)


def _parse_door(raw: Any, name: str) -> DoorFacts | None:
    if raw is None:
        return None
    keys = {"id", "target_bt", "enabled", "age_s"} | ({"after_tp"} if name == "discharge" else set())
    if not isinstance(raw, dict) or set(raw) != keys:
        raise ControlRangeError(f"{name} must be null or an object with {sorted(keys)}")
    if not isinstance(raw["id"], str) or not 0 < len(raw["id"]) <= 128:
        raise ControlRangeError(f"{name}.id must be a short string")
    if not isinstance(raw["enabled"], bool) or not isinstance(raw.get("after_tp", True), bool):
        raise ControlRangeError(f"{name} flags must be booleans")
    target = raw["target_bt"]
    return DoorFacts(
        id=raw["id"],
        target_bt=None if target is None else _number(target, f"{name}.target_bt"),
        enabled=raw["enabled"],
        age_s=_number(raw["age_s"], f"{name}.age_s", minimum=0.0),
        after_tp=raw.get("after_tp", True),
    )


def parse_context(body: Any) -> Context:
    """POST /door-shadow body. Anything malformed is a 400; the shadow never guesses a fact."""
    if not isinstance(body, dict) or set(body) != {"connection_epoch", "poll_interval_ms", "fill", "discharge"}:
        raise ControlRangeError("door shadow needs connection_epoch, poll_interval_ms, fill and discharge")
    epoch = body["connection_epoch"]
    if type(epoch) is not int or epoch < 0:
        raise ControlRangeError("connection_epoch must be a nonnegative integer")
    poll_ms = _number(body["poll_interval_ms"], "poll_interval_ms")
    if poll_ms <= 0:
        raise ControlRangeError("poll_interval_ms must be positive")
    doors = {name: facts for name in ACTIONS if (facts := _parse_door(body[name], name)) is not None}
    return Context(epoch=epoch, poll_s=poll_ms / 1000.0, doors=doors)


class DoorShadow:
    def __init__(self) -> None:
        self._epoch: int | None = None
        self._poll_s = 0.0
        self._doors: dict[str, _Door] = {}
        self._last_ts = -math.inf
        # Waits and roasts that already had their one decision. The frontend attempts once per id,
        # including after a Drop undo brings the same id back.
        self._spent: set[str] = set()

    def set_context(self, context: Context, now: float) -> list[dict[str, Any]]:
        """Replace the frontend's facts. Returns a report for each shadow decision the old facts leave unanswered."""
        reports: list[dict[str, Any]] = []
        replaced = context.epoch != self._epoch
        self._epoch, self._poll_s = context.epoch, context.poll_s
        for name in ACTIONS:
            facts = context.doors.get(name)
            door = self._doors.get(name)
            if door is not None and (facts is None or facts.id != door.facts.id):
                if door.shadow is not None and not door.reported:
                    reports.append(self._report(name, door, now, opened=False))
                del self._doors[name]
                door = None
            if facts is None:
                continue
            since = now - facts.age_s
            if door is None:
                self._doors[name] = _Door(facts=facts, since=since)
                continue
            old = door.facts
            if door.shadow is not None:
                door.changed |= {key for key in ("target_bt", "enabled", "after_tp") if getattr(old, key) != getattr(facts, key)}
                if replaced:
                    door.changed.add("connection_epoch")
            if replaced or (old.target_bt, old.enabled, old.after_tp) != (facts.target_bt, facts.enabled, facts.after_tp):
                door.hold_from = None
            if replaced:
                # Another connection's readings are not this wait's evidence.
                door.low, door.last_bt = math.inf, None
            door.facts, door.since = facts, since
        return reports

    def interrupt(self) -> None:
        """A failed, stale or repeated reading: every hold starts over."""
        for door in self._doors.values():
            door.hold_from = None

    def observe(self, ts: float, bt: float, *, epoch: int) -> list[str]:
        """One new valid reading. Returns the actions the shadow would open on this reading."""
        if ts <= self._last_ts:
            self.interrupt()
            return []
        self._last_ts = ts
        if epoch != self._epoch or not 0 < self._poll_s <= 1.0:
            self.interrupt()
            return []
        gap = self._poll_s * GAP_POLLS
        decided: list[str] = []
        for name, door in self._doors.items():
            judge = self._fill_reason if name == "fill" else self._discharge_reason
            door.reason = judge(door, ts, bt)
            if door.reason != "due":
                door.hold_from = None
                continue
            if door.hold_from is None or ts - door.hold_last > gap:
                door.hold_from = ts
            door.hold_last = ts
            if door.shadow is None and not door.reported and ts - door.hold_from >= HOLD_S:
                door.shadow = _Decision(ts, bt, door.facts)
                decided.append(ACTIONS[name])
        return decided

    def note_actual(self, action: str, now: float) -> dict[str, Any] | None:
        """The frontend's automatic open arrived. Returns the comparison, once per wait or roast."""
        name = next((key for key, value in ACTIONS.items() if value == action), None)
        if name is None:
            return None
        door = self._doors.get(name)
        if door is None:
            return {"action": action, "outcome": "actual_only", "reason": "no_context"}
        if door.reported:
            return None
        return self._report(name, door, now, opened=True)

    def _fill_reason(self, door: _Door, ts: float, bt: float) -> str:
        facts = door.facts
        floor_passed = ts - door.since >= WAIT_FLOOR_S
        # The bottom is tracked with the switch off too, so arming late still finds the fall.
        if floor_passed and 0 < bt < 400:
            if door.last_bt is not None:
                door.low = min(door.low, max(door.last_bt, bt))
            door.last_bt = bt
        if facts.id in self._spent:
            return "spent"
        if not facts.enabled or facts.target_bt is None:
            return "off"
        if not 0 <= bt <= 400:
            return "bt"
        if not floor_passed:
            return "floor"
        if not door.low < facts.target_bt:
            return "fall"
        if bt < facts.target_bt or bt < door.low + RISE_C:
            return "rise"
        return "due"

    def _discharge_reason(self, door: _Door, ts: float, bt: float) -> str:
        facts = door.facts
        if facts.id in self._spent:
            return "spent"
        if not facts.enabled or facts.target_bt is None:
            return "off"
        if not facts.after_tp:
            return "tp"
        if ts - door.since < DISCHARGE_FLOOR_S:
            return "floor"
        if not 0 <= bt <= 400:
            return "bt"
        if bt < facts.target_bt:
            return "below"
        return "due"

    def _report(self, name: str, door: _Door, now: float, *, opened: bool) -> dict[str, Any]:
        """opened: the frontend's open arrived at `now`. Otherwise the wait or roast ended then."""
        door.reported = True
        if len(self._spent) >= _SPENT_LIMIT:
            self._spent.clear()
        self._spent.add(door.facts.id)
        report: dict[str, Any] = {
            "action": ACTIONS[name],
            "id": door.facts.id,
            "poll_interval_ms": round(self._poll_s * 1000),
            # The last judged reading, not the decision. Failed, repeated and other-epoch reads leave it as it was.
            "reason": door.reason,
        }
        if door.shadow is None:
            # The frontend opened and the shadow had not decided. `reason` says what held it back.
            report["outcome"] = "actual_only"
            report["target_bt"] = door.facts.target_bt
            report["hold_ms"] = None if door.hold_from is None else round((door.hold_last - door.hold_from) * 1000)
            return report
        report["target_bt"] = door.shadow.facts.target_bt
        report["shadow_bt"] = door.shadow.bt
        report["changed_after"] = sorted(door.changed)
        since_ms = round((now - door.shadow.ts) * 1000)
        if not opened:
            report["outcome"] = "shadow_only"
            report["ended_after_ms"] = since_ms
            return report
        report["delta_ms"] = since_ms
        report["outcome"] = "match" if abs(now - door.shadow.ts) <= self._poll_s * TOLERANCE_POLLS else "apart"
        return report
