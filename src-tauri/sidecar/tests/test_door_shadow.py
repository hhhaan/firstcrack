"""Door shadow: the sidecar judges automatic door opens beside the frontend and never writes."""

import pytest
from aiohttp.test_utils import TestClient, TestServer

from control_guard import ControlRangeError
from door_shadow import Context, DoorFacts, DoorShadow, parse_context
from main import create_app
from tests.conftest import FakeAdapter, make_reading

POLL = 0.5


def _context(*, fill: DoorFacts | None = None, discharge: DoorFacts | None = None, epoch: int = 1) -> Context:
    doors = {name: facts for name, facts in (("fill", fill), ("discharge", discharge)) if facts is not None}
    return Context(epoch=epoch, poll_s=POLL, doors=doors)


def _fill(target: float | None = 200.0, *, enabled: bool = True, age: float = 0.0, wait: str = "w1") -> DoorFacts:
    return DoorFacts(id=wait, target_bt=target, enabled=enabled, age_s=age)


def _discharge(
    target: float | None = 215.0, *, enabled: bool = True, age: float = 0.0, after_tp: bool = True, session: str = "s1"
) -> DoorFacts:
    return DoorFacts(id=session, target_bt=target, enabled=enabled, age_s=age, after_tp=after_tp)


def _feed(shadow: DoorShadow, readings: list[tuple[float, float]], *, epoch: int = 1, pid: str = "off") -> list[tuple[float, str]]:
    """Feed (read clock, BT) pairs. Returns (read clock, action) for each shadow decision."""
    return [(ts, action) for ts, bt in readings for action in shadow.observe(ts, bt, epoch=epoch, pid=pid)]


def _ramp(start: float, bts: list[float]) -> list[tuple[float, float]]:
    return [(start + index * POLL, bt) for index, bt in enumerate(bts)]


class TestHopper:
    def test_opens_after_the_floor_a_fall_below_the_target_and_a_held_rise(self):
        shadow = DoorShadow()
        shadow.set_context(_context(fill=_fill(200.0)), now=1000.0)
        # Past the first minute: two readings at the bottom, then back at the target for one second.
        readings = _ramp(1060.0, [190.0, 190.0, 200.0, 200.5, 201.0])
        assert _feed(shadow, readings) == [(1062.0, "fill_open")]

    def test_readings_in_the_first_minute_are_never_the_bottom(self):
        shadow = DoorShadow()
        shadow.set_context(_context(fill=_fill(200.0)), now=1000.0)
        # The fall happens inside the first minute; after it BT only sits above the target.
        readings = _ramp(1050.0, [190.0, 190.0]) + _ramp(1060.0, [201.0, 201.0, 201.0, 201.0])
        assert _feed(shadow, readings) == []

    def test_a_single_dip_is_not_a_bottom(self):
        shadow = DoorShadow()
        shadow.set_context(_context(fill=_fill(200.0)), now=1000.0)
        readings = _ramp(1060.0, [203.0, 150.0, 203.0, 203.0, 203.0, 203.0])
        assert _feed(shadow, readings) == []

    def test_a_wobble_across_the_target_needs_the_five_degree_rise(self):
        shadow = DoorShadow()
        shadow.set_context(_context(fill=_fill(200.0)), now=1000.0)
        readings = _ramp(1060.0, [199.0, 199.0, 200.5, 200.5, 200.5, 200.5])
        assert _feed(shadow, readings) == []
        assert _feed(shadow, _ramp(1063.0, [204.0, 204.0, 204.0])) == [(1064.0, "fill_open")]

    def test_a_gap_or_a_bad_read_restarts_the_hold(self):
        shadow = DoorShadow()
        shadow.set_context(_context(fill=_fill(200.0)), now=1000.0)
        assert _feed(shadow, _ramp(1060.0, [190.0, 190.0, 200.0, 200.0])) == []
        # 0.8 s since the last reading: more than 1.5 polling intervals.
        assert _feed(shadow, [(1062.3, 200.0), (1062.8, 200.0)]) == []
        shadow.interrupt()
        assert _feed(shadow, _ramp(1063.3, [200.0, 200.0, 200.0])) == [(1064.3, "fill_open")]

    def test_the_bottom_is_tracked_while_the_switch_is_off(self):
        shadow = DoorShadow()
        shadow.set_context(_context(fill=_fill(None, enabled=False)), now=1000.0)
        assert _feed(shadow, _ramp(1060.0, [190.0, 190.0, 200.0])) == []
        shadow.set_context(_context(fill=_fill(200.0, age=61.5)), now=1061.5)
        assert _feed(shadow, _ramp(1061.5, [200.0, 200.0, 200.0])) == [(1062.5, "fill_open")]

    def test_a_roast_pid_holds_the_hopper_and_a_wait_pid_does_not(self):
        readings = [190.0, 190.0, 200.0, 200.0, 200.0]
        for pid, opens in (("roast", False), ("wait", True)):
            shadow = DoorShadow()
            shadow.set_context(_context(fill=_fill(200.0)), now=1000.0)
            assert bool(_feed(shadow, _ramp(1060.0, readings), pid=pid)) is opens

    def test_another_connection_starts_the_bottom_over(self):
        shadow = DoorShadow()
        shadow.set_context(_context(fill=_fill(200.0)), now=1000.0)
        assert _feed(shadow, _ramp(1060.0, [190.0, 190.0])) == []
        shadow.set_context(_context(fill=_fill(200.0, age=62.0), epoch=2), now=1062.0)
        # The old connection's fall does not count on the new one.
        assert _feed(shadow, _ramp(1062.0, [201.0, 201.0, 201.0, 201.0]), epoch=2) == []

    def test_readings_from_another_epoch_than_the_frontend_named_are_ignored(self):
        shadow = DoorShadow()
        shadow.set_context(_context(fill=_fill(200.0)), now=1000.0)
        assert _feed(shadow, _ramp(1060.0, [190.0, 190.0, 200.0, 200.0, 200.0]), epoch=2) == []


class TestDischarge:
    def test_opens_after_tp_and_the_floor_with_bt_held_at_the_target(self):
        shadow = DoorShadow()
        shadow.set_context(_context(discharge=_discharge(215.0)), now=1000.0)
        assert _feed(shadow, _ramp(1179.0, [216.0, 216.0])) == []
        assert _feed(shadow, _ramp(1180.0, [215.0, 215.5, 216.0])) == [(1181.0, "discharge_open")]

    @pytest.mark.parametrize(
        "facts,pid",
        [
            (_discharge(215.0, after_tp=False), "off"),
            (_discharge(215.0, enabled=False), "off"),
            (_discharge(None), "off"),
            (_discharge(215.0), "roast"),
            (_discharge(215.0), "wait"),
        ],
    )
    def test_never_opens_without_tp_the_switch_a_target_or_with_pid_on(self, facts, pid):
        shadow = DoorShadow()
        shadow.set_context(_context(discharge=facts), now=1000.0)
        assert _feed(shadow, _ramp(1200.0, [216.0] * 6), pid=pid) == []

    def test_charge_age_sets_the_floor_when_the_switch_turns_on_mid_roast(self):
        shadow = DoorShadow()
        shadow.set_context(_context(discharge=_discharge(215.0, age=400.0)), now=1000.0)
        assert _feed(shadow, _ramp(1000.5, [216.0, 216.0, 216.0])) == [(1001.5, "discharge_open")]

    def test_a_changed_fact_restarts_the_hold(self):
        shadow = DoorShadow()
        shadow.set_context(_context(discharge=_discharge(215.0, age=400.0)), now=1000.0)
        assert _feed(shadow, _ramp(1000.5, [216.0, 216.0])) == []
        shadow.set_context(_context(discharge=_discharge(214.0, age=401.2)), now=1001.2)
        assert _feed(shadow, _ramp(1001.5, [216.0, 216.0])) == []
        assert _feed(shadow, [(1002.5, 216.0)]) == [(1002.5, "discharge_open")]

    def test_decides_once_per_roast(self):
        shadow = DoorShadow()
        shadow.set_context(_context(discharge=_discharge(215.0, age=400.0)), now=1000.0)
        assert len(_feed(shadow, _ramp(1000.5, [216.0] * 10))) == 1


class TestComparison:
    def _decided(self) -> DoorShadow:
        shadow = DoorShadow()
        shadow.set_context(_context(discharge=_discharge(215.0, age=400.0)), now=1000.0)
        assert _feed(shadow, _ramp(1000.5, [216.0, 216.0, 216.0])) == [(1001.5, "discharge_open")]
        return shadow

    def test_an_open_within_two_polls_is_a_match(self):
        report = self._decided().note_actual("discharge_open", now=1001.8)
        assert report == {
            "action": "discharge_open",
            "id": "s1",
            "target_bt": 215.0,
            "poll_interval_ms": 500,
            "reason": "due",
            "shadow_bt": 216.0,
            "delta_ms": 300,
            "outcome": "match",
        }

    def test_an_open_further_away_is_apart(self):
        report = self._decided().note_actual("discharge_open", now=1004.0)
        assert (report["outcome"], report["delta_ms"]) == ("apart", 2500)

    def test_an_open_the_shadow_had_not_decided_says_what_held_it_back(self):
        shadow = DoorShadow()
        shadow.set_context(_context(discharge=_discharge(215.0, age=400.0, after_tp=False)), now=1000.0)
        _feed(shadow, _ramp(1000.5, [216.0, 216.0]))
        report = shadow.note_actual("discharge_open", now=1001.2)
        assert (report["outcome"], report["reason"], report["hold_ms"]) == ("actual_only", "tp", None)
        # The comparison is made once; a later shadow decision is not another one.
        shadow.set_context(_context(discharge=_discharge(215.0, age=402.0)), now=1002.0)
        assert _feed(shadow, _ramp(1002.5, [216.0] * 4)) == []
        assert shadow.note_actual("discharge_open", now=1005.0) is None

    def test_an_open_with_no_facts_from_the_frontend_is_reported(self):
        report = DoorShadow().note_actual("fill_open", now=1.0)
        assert report == {"action": "fill_open", "outcome": "actual_only", "reason": "no_context"}

    def test_a_shadow_decision_the_frontend_never_matched_is_reported_when_the_roast_ends(self):
        shadow = self._decided()
        assert shadow.set_context(_context(discharge=_discharge(215.0, age=402.0)), now=1002.0) == []
        reports = shadow.set_context(_context(), now=1010.0)
        assert [(report["outcome"], report["id"]) for report in reports] == [("shadow_only", "s1")]

    def test_a_roast_that_comes_back_after_its_decision_is_not_judged_again(self):
        shadow = self._decided()
        shadow.note_actual("discharge_open", now=1001.6)
        shadow.set_context(_context(), now=1010.0)
        # Drop undo: the same session returns with BT still above the target.
        shadow.set_context(_context(discharge=_discharge(215.0, age=420.0)), now=1020.0)
        assert _feed(shadow, _ramp(1020.5, [216.0] * 6)) == []
        assert shadow.set_context(_context(), now=1030.0) == []

    def test_other_door_actions_are_not_compared(self):
        assert self._decided().note_actual("fill_close", now=1001.6) is None


class TestParse:
    BODY = {
        "connection_epoch": 3,
        "poll_interval_ms": 500,
        "fill": {"id": "w1", "target_bt": 200, "enabled": True, "age_s": 12.5},
        "discharge": {"id": "s1", "target_bt": None, "enabled": False, "age_s": 0, "after_tp": False},
    }

    def test_reads_both_doors(self):
        context = parse_context(self.BODY)
        assert (context.epoch, context.poll_s) == (3, 0.5)
        assert context.doors["fill"] == DoorFacts(id="w1", target_bt=200.0, enabled=True, age_s=12.5)
        assert context.doors["discharge"] == DoorFacts(id="s1", target_bt=None, enabled=False, age_s=0.0, after_tp=False)

    def test_null_doors_are_absent(self):
        assert parse_context({**self.BODY, "fill": None, "discharge": None}).doors == {}

    @pytest.mark.parametrize(
        "change",
        [
            {"connection_epoch": True},
            {"connection_epoch": -1},
            {"poll_interval_ms": 0},
            {"poll_interval_ms": "500"},
            {"fill": {"id": "w1", "target_bt": 200, "enabled": True}},
            {"fill": {"id": "", "target_bt": 200, "enabled": True, "age_s": 0}},
            {"fill": {"id": "w1", "target_bt": float("nan"), "enabled": True, "age_s": 0}},
            {"fill": {"id": "w1", "target_bt": 200, "enabled": 1, "age_s": 0}},
            {"fill": {"id": "w1", "target_bt": 200, "enabled": True, "age_s": -1}},
            {"fill": {"id": "w1", "target_bt": 200, "enabled": True, "age_s": 0, "after_tp": True}},
            {"discharge": {"id": "s1", "target_bt": 215, "enabled": True, "age_s": 0}},
            {"extra": 1},
        ],
    )
    def test_a_malformed_body_is_refused(self, change):
        with pytest.raises(ControlRangeError):
            parse_context({**self.BODY, **change})

    def test_a_missing_door_key_is_refused(self):
        body = dict(self.BODY)
        del body["discharge"]
        with pytest.raises(ControlRangeError):
            parse_context(body)


@pytest.fixture
async def client(monkeypatch):
    monkeypatch.delenv("SIDECAR_TOKEN", raising=False)
    async with TestClient(TestServer(create_app())) as test_client:
        yield test_client


def _connect(manager, readings, clock: list[float]) -> FakeAdapter:
    adapter = FakeAdapter(readings)
    manager._adapter = adapter
    manager._connected = True
    manager._protocol = "s7"
    manager._roaster_key = "giesen_w45a_w60a"
    manager._connection_epoch = 2
    manager._door_clock = lambda: clock[0]
    return adapter


class TestSidecarWiring:
    DISCHARGE = {
        "connection_epoch": 2,
        "poll_interval_ms": 500,
        "fill": None,
        "discharge": {"id": "s1", "target_bt": 215, "enabled": True, "age_s": 400, "after_tp": True},
    }

    async def test_route_accepts_facts_and_refuses_a_malformed_body(self, client):
        assert (await client.post("/door-shadow", json=self.DISCHARGE)).status == 200
        assert (await client.post("/door-shadow", json={"connection_epoch": 2})).status == 400
        assert (await client.post("/door-shadow", data="not json")).status == 400

    async def test_readings_reach_the_shadow_and_it_writes_nothing(self, client, caplog):
        manager = client.server.app["manager"]
        clock = [1000.0]
        adapter = _connect(manager, [make_reading(bt=216.0, ts=1000.5 + index * 0.5) for index in range(3)], clock)
        assert (await client.post("/door-shadow", json=self.DISCHARGE)).status == 200
        with caplog.at_level("INFO"):
            for _ in range(3):
                assert (await client.get("/temperatures")).status == 200
        assert "door shadow would open action=discharge_open" in caplog.text
        assert adapter.control_calls == []
        assert manager._door_opens == {}

    async def test_the_frontends_automatic_open_is_compared_even_when_it_is_refused(self, client, caplog):
        manager = client.server.app["manager"]
        clock = [1000.0]
        _connect(manager, [make_reading(bt=216.0, ts=1000.5 + index * 0.5) for index in range(3)], clock)
        await client.post("/door-shadow", json=self.DISCHARGE)
        for _ in range(3):
            await client.get("/temperatures")
        clock[0] = 1001.7
        with caplog.at_level("INFO"):
            # The fake adapter has no door command, so the open itself is refused.
            response = await client.post(
                "/door-probe", json={"action": "discharge_open", "connection_epoch": 2, "automatic": True}
            )
        assert response.status == 409
        assert "'outcome': 'match'" in caplog.text
        assert "'delta_ms': 200" in caplog.text

    async def test_a_manual_open_is_not_compared(self, client, caplog):
        manager = client.server.app["manager"]
        _connect(manager, [], [1000.0])
        await client.post("/door-shadow", json=self.DISCHARGE)
        with caplog.at_level("INFO"):
            await client.post("/door-probe", json={"action": "discharge_open"})
        assert "door shadow" not in caplog.text

    async def test_a_stale_read_restarts_the_hold(self, client):
        manager = client.server.app["manager"]
        readings = [make_reading(bt=216.0, ts=1000.5), make_reading(bt=216.0, ts=1001.0)]
        _connect(manager, readings, [1000.0])
        await client.post("/door-shadow", json=self.DISCHARGE)
        for _ in range(3):
            await client.get("/temperatures")
        # The third read failed and held the last value: the hold it interrupted is gone.
        assert manager._door_shadow._doors["discharge"].hold_from is None

    async def test_a_shadow_fault_never_reaches_the_read_path(self, client, monkeypatch):
        manager = client.server.app["manager"]
        _connect(manager, [make_reading(bt=216.0, ts=1000.5)], [1000.0])
        await client.post("/door-shadow", json=self.DISCHARGE)
        broken = manager._door_shadow
        monkeypatch.setattr(broken, "observe", lambda *args, **kwargs: 1 / 0)
        # Even when reporting the fault fails too.
        monkeypatch.setattr("manager.sentry_sdk.capture_exception", lambda *args, **kwargs: 1 / 0)
        response = await client.get("/temperatures")
        assert (await response.json())["bt_raw"] == 216.0
        assert manager._door_shadow is not broken
