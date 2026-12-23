"""The door traces shared with the frontend's door automation (`doorTraces.test.ts`).

Same readings, same expected opening reading. Where the two sides differ, the trace carries
`sidecar_opens_at` and says why in `difference`.
"""

import json
from pathlib import Path

import pytest

from door_shadow import ACTIONS, Context, DoorFacts, DoorShadow

TRACES = json.loads((Path(__file__).parent / "fixtures" / "door_traces.json").read_text(encoding="utf-8"))
# Read clock when the wait or roast starts.
START = 1000.0


def _opens_at(trace: dict) -> list[float]:
    door = "fill" if trace["door"] == "hopper" else "discharge"
    facts = {"target_bt": trace["target_bt"], "switch_on": True, "after_tp": True}
    shadow = DoorShadow()

    def post(t: float) -> None:
        on = facts["switch_on"]
        target = facts["target_bt"] if on else None
        sent = DoorFacts(id="trace", target_bt=target, enabled=on, age_s=t, after_tp=facts["after_tp"])
        shadow.set_context(Context(epoch=1, poll_s=trace["poll_interval_ms"] / 1000, doors={door: sent}), now=START + t)

    post(0.0)
    opens = []
    for t, bt, *rest in trace["readings"]:
        step = rest[0] if rest else {}
        changed = {key: step[key] for key in facts if key in step}
        if changed:
            facts.update(changed)
            post(t)
        if step.get("read") == "failed":
            shadow.interrupt()
        else:
            opens += [t for action in shadow.observe(START + t, bt, epoch=1) if action == ACTIONS[door]]
    return opens


@pytest.mark.parametrize("trace", TRACES, ids=lambda trace: f"{trace['door']}: {trace['name']}")
def test_trace(trace):
    expected = trace.get("sidecar_opens_at", trace["opens_at"])
    assert _opens_at(trace) == ([] if expected is None else [expected])


def test_only_a_real_difference_is_marked_and_it_says_why():
    for trace in TRACES:
        assert ("sidecar_opens_at" in trace) == bool(trace.get("difference")), trace["name"]
        assert trace.get("sidecar_opens_at", "same") != trace["opens_at"], trace["name"]
