"""PidRunner 안전 상태기계 — 가상 시계로 tick()을 직접 돌린다 (sleep 없음)."""

import pytest

import config
from pid import PidGains
from pid_runner import FAULT, HOLDING, OFF, RUNNING, PidRunner, PvSample


class FakeMachine:
    """PV/쓰기 동작을 테스트가 직접 조종하는 가짜 머신."""

    def __init__(self, bt: float = 190.0, feedback: float | None = 60.0):
        self.t = 0.0
        self.bt: float | None = bt
        self.stale = False
        self.connected = True
        self.feedback = feedback
        self.writes: list[float] = []
        self.write_error: Exception | None = None
        self.pv_error: Exception | None = None

    def clock(self) -> float:
        return self.t

    def advance(self, seconds: float) -> None:
        self.t += seconds

    async def read_pv(self) -> PvSample:
        if self.pv_error is not None:
            raise self.pv_error
        return PvSample(bt=self.bt, ts=self.t, stale=self.stale, connected=self.connected)

    async def write_duty(self, duty: float) -> None:
        if self.write_error is not None:
            raise self.write_error
        self.writes.append(duty)

    async def read_feedback(self) -> float | None:
        return self.feedback


def make_runner(machine: FakeMachine, **kw) -> PidRunner:
    return PidRunner(
        read_pv=machine.read_pv,
        write_duty=machine.write_duty,
        read_feedback=machine.read_feedback,
        gains=PidGains(kp=20.0, ki=0.01, kd=3.0),
        clock=machine.clock,
        **kw,
    )


async def run_ticks(machine: FakeMachine, runner: PidRunner, count: int, step: float = 1.0):
    for _ in range(count):
        machine.advance(step)
        await runner.tick()


class TestLifecycle:
    async def test_off_by_default_writes_nothing(self):
        m = FakeMachine()
        r = make_runner(m)
        assert r.state_name == OFF
        await run_ticks(m, r, 5)
        assert m.writes == []

    async def test_start_never_drops_below_current_duty(self):
        """이미 60%로 돌던 머신에서 켜도 화력 공백이 없어야 한다.

        bumpless는 "공백이 없다"는 뜻이지 "현재 duty에 묶인다"는 뜻이 아니다.
        여기서는 kp=20, 오차 5°C라 루프가 요구하는 화력이 100%다 — 머신이 주고 있는
        60%보다 크므로 즉시 올려 주는 쪽이 맞다. 예전에는 시드 역산이 i=-40을 만들고
        Ki=0.01로는 13분이 지나야 상환돼, SV 5°C 아래에서 60%로 계속 태웠다(이슈 #196).
        게인이 온건하면(kp=2) 시드 적분항이 양수라 정확한 bumpless가 유지된다 —
        `test_pid.py::TestEngageRelease::test_engage_with_seed_is_bumpless`.
        """
        m = FakeMachine(bt=195.0, feedback=60.0)
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        assert m.writes, "첫 tick에 duty를 써야 한다"
        assert m.writes[0] >= 60.0, "engage가 화력을 떨어뜨렸다"
        assert m.writes[0] == pytest.approx(100.0)  # P항이 요구하는 값 그대로

    async def test_start_without_feedback_still_runs(self):
        m = FakeMachine(feedback=None)
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        assert r.state_name == RUNNING

    async def test_stop_hold_writes_back_current_feedback(self):
        """DROP 시 hold 모드 — 머신이 보고하는 현재 duty를 유지한다."""
        m = FakeMachine(feedback=55.0)
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        m.writes.clear()
        await r.stop("drop", mode="hold")
        assert r.state_name == OFF
        assert m.writes == [55.0]

    async def test_stop_zero_turns_heater_off(self):
        m = FakeMachine(feedback=55.0)
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        m.writes.clear()
        await r.stop("drop", mode="zero")
        assert m.writes == [0.0]

    async def test_stop_write_failure_propagates_and_faults(self):
        """safe-off 쓰기 실패를 OFF(성공)로 삼키면 프런트 재시도가 죽는다(#269).

        예외가 전파돼 /pid/off가 비-200을 반환하고, 상태는 FAULT로 남아
        재시도 stop()이 다시 쓰기 경로로 들어올 수 있어야 한다.
        """
        m = FakeMachine(feedback=55.0)
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        m.writes.clear()

        m.write_error = OSError("PLC unreachable")
        with pytest.raises(OSError):
            await r.stop("drop", mode="zero")
        assert r.state_name == FAULT
        assert "쓰지 못했습니다" in (r.state()["error"] or "")
        assert m.writes == []

        # 재시도 성공 경로 — FAULT에서 stop()이 다시 쓰기를 시도해 OFF로 마감한다
        m.write_error = None
        await r.stop("drop", mode="zero")
        assert r.state_name == OFF
        assert m.writes == [0.0]
        assert r.state()["error"] is None

    async def test_stop_hold_feedback_failure_propagates(self):
        m = FakeMachine(feedback=55.0)
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)

        async def broken_feedback():
            raise OSError("read failed")

        r._read_feedback = broken_feedback
        with pytest.raises(OSError):
            await r.stop("drop", mode="hold")
        assert r.state_name == FAULT

    async def test_stop_when_already_off_is_noop(self):
        m = FakeMachine()
        r = make_runner(m)
        await r.stop("drop", mode="zero")
        assert m.writes == []

    async def test_sv_change_does_not_kick_duty(self):
        """프로덕션 경로(PidRunner가 만드는 기본 설정)에서 SV 조작이 D항을 튀게 하면 안 된다.

        SoftwarePid를 직접 만들며 sp_weight_d=0.0을 넘기는 테스트만 있으면
        기본값이 오차 미분으로 남아 있어도 통과해버린다 — 실제로 그랬다.
        """
        m = FakeMachine(bt=200.0, feedback=70.0)
        r = make_runner(m, duty_deadband=0.0, resend_every_n_ticks=1)
        await r.start(sv=200.0)
        await run_ticks(m, r, 4)
        d_before = r.state()["d"]

        await r.set_sv(210.0)  # PV는 그대로, 슬라이더만 조작
        await run_ticks(m, r, 1)

        assert d_before == 0.0
        assert r.state()["d"] == 0.0, "SV 변경만으로 D항이 움직였다 (derivative kick)"

    async def test_set_sv_requires_running(self):
        m = FakeMachine()
        r = make_runner(m)
        with pytest.raises(RuntimeError):
            await r.set_sv(210.0)


class TestEmitPolicy:
    async def test_deadband_suppresses_tiny_changes(self):
        m = FakeMachine(bt=200.0, feedback=50.0)
        r = make_runner(m, duty_deadband=5.0, resend_every_n_ticks=999)
        await r.start(sv=200.0)
        await run_ticks(m, r, 4)
        # PV가 SV와 같아 duty가 거의 변하지 않는다 → 첫 쓰기 이후 추가 쓰기 없음
        assert len(m.writes) == 1

    async def test_periodic_resend_even_without_change(self):
        m = FakeMachine(bt=200.0, feedback=50.0)
        r = make_runner(m, duty_deadband=5.0, resend_every_n_ticks=2)
        await r.start(sv=200.0)
        await run_ticks(m, r, 6)
        assert len(m.writes) > 1


class TestHolding:
    async def test_stale_pv_enters_holding_and_stops_writing(self):
        m = FakeMachine()
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        m.writes.clear()

        m.stale = True
        await run_ticks(m, r, 2)
        assert r.state_name == HOLDING
        assert m.writes == [], "PV를 못 믿는 동안은 쓰지 않는다"

    async def test_missing_bt_enters_holding(self):
        m = FakeMachine()
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        m.bt = None
        await run_ticks(m, r, 1)
        assert r.state_name == HOLDING

    async def test_recovers_to_running_when_pv_returns(self):
        m = FakeMachine()
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        m.stale = True
        await run_ticks(m, r, 2)
        assert r.state_name == HOLDING
        m.stale = False
        await run_ticks(m, r, 1)
        assert r.state_name == RUNNING

    async def test_hold_recovery_does_not_dump_integral(self):
        """공백 4초 뒤 복귀해도 duty가 한 번에 튀지 않아야 한다."""
        m = FakeMachine(bt=195.0, feedback=50.0)
        r = make_runner(m, duty_deadband=0.0, resend_every_n_ticks=1)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        before = m.writes[-1]

        m.stale = True
        await run_ticks(m, r, 4)  # 4초 HOLD (타임아웃 5초 미만)
        m.stale = False
        await run_ticks(m, r, 1)
        after = m.writes[-1]
        assert abs(after - before) < 10.0

    async def test_hold_timeout_faults_and_forces_heater_off(self):
        m = FakeMachine()
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        m.writes.clear()

        m.stale = True
        await run_ticks(m, r, int(config.PID_HOLD_TIMEOUT_S) + 3)
        assert r.state_name == FAULT
        assert m.writes == [0.0]


class TestFault:
    async def test_over_max_bt_faults_immediately(self):
        m = FakeMachine()
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        m.writes.clear()

        m.bt = config.SAFETY_MAX_BT_C + 1.0
        await run_ticks(m, r, 1)
        assert r.state_name == FAULT
        assert m.writes == [0.0]
        assert "안전 상한" in (r.state()["error"] or "")

    async def test_disconnect_faults_without_writing(self):
        """연결이 없으면 쓸 경로도 없다 — 헛된 쓰기를 시도하지 않는다."""
        m = FakeMachine()
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        m.writes.clear()

        m.connected = False
        await run_ticks(m, r, 1)
        assert r.state_name == FAULT
        assert m.writes == []

    async def test_two_write_failures_do_not_fault(self):
        m = FakeMachine(bt=190.0, feedback=50.0)
        r = make_runner(m, duty_deadband=0.0, resend_every_n_ticks=1)
        await r.start(sv=200.0)
        await run_ticks(m, r, 1)
        m.write_error = OSError("PLC busy")
        await run_ticks(m, r, 2)
        assert r.state_name == RUNNING

    async def test_three_consecutive_write_failures_fault(self):
        m = FakeMachine(bt=190.0, feedback=50.0)
        r = make_runner(m, duty_deadband=0.0, resend_every_n_ticks=1)
        await r.start(sv=200.0)
        await run_ticks(m, r, 1)
        m.write_error = OSError("cable pulled")
        await run_ticks(m, r, config.PID_WRITE_FAIL_LIMIT + 1)
        assert r.state_name == FAULT

    async def test_pv_read_exception_faults(self):
        m = FakeMachine()
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        m.pv_error = OSError("adapter gone")
        await run_ticks(m, r, 1)
        assert r.state_name == FAULT

    async def test_failed_safe_off_is_surfaced_in_error(self):
        """화력을 못 껐는데 원래 사유만 보이면 조작자가 꺼진 줄 안다."""
        m = FakeMachine()
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)

        m.write_error = OSError("PLC unreachable")
        m.bt = config.SAFETY_MAX_BT_C + 1.0
        await run_ticks(m, r, 1)

        assert r.state_name == FAULT
        error = r.state()["error"] or ""
        assert "안전 상한" in error, "원래 fault 사유가 남아 있어야 한다"
        assert "끄지 못했습니다" in error, "정지 실패도 함께 알려야 한다"

    async def test_successful_safe_off_keeps_original_error(self):
        m = FakeMachine()
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        m.bt = config.SAFETY_MAX_BT_C + 1.0
        await run_ticks(m, r, 1)
        assert "끄지 못했습니다" not in (r.state()["error"] or "")

    async def test_fault_ticks_are_noop(self):
        m = FakeMachine()
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        m.connected = False
        await run_ticks(m, r, 1)
        assert r.state_name == FAULT
        m.connected = True
        m.writes.clear()
        await run_ticks(m, r, 5)
        assert m.writes == [], "FAULT는 사용자가 명시적으로 해제해야 한다"

    async def test_restart_clears_fault(self):
        m = FakeMachine()
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        m.connected = False
        await run_ticks(m, r, 1)
        assert r.state_name == FAULT

        m.connected = True
        await r.start(sv=200.0)
        assert r.state_name == RUNNING
        assert r.state()["error"] is None


class TestStateReport:
    async def test_state_exposes_terms_and_duty(self):
        m = FakeMachine(bt=190.0, feedback=50.0)
        r = make_runner(m)
        await r.start(sv=200.0)
        await run_ticks(m, r, 2)
        s = r.state()
        assert s["state"] == RUNNING
        assert s["sv"] == 200.0
        assert s["pv"] == 190.0
        assert s["duty"] is not None
        assert {"p", "i", "d", "error"} <= set(s)

    async def test_state_is_off_before_start(self):
        r = make_runner(FakeMachine())
        assert r.state()["state"] == OFF
        assert r.state()["sv"] is None

    async def test_state_reports_until(self):
        m = FakeMachine()
        r = make_runner(m)
        await r.start(sv=200.0)
        assert r.state()["until"] == "drop"
        await r.start(sv=200.0, until="charge")
        assert r.state()["until"] == "charge"


class TestChargeRelease:
    """대기 PID를 Charge에서 놓을 때 남기는 화력 — 콩이 들어간 순간의 화력이어야 한다."""

    async def _steady_then_bean_drop(self, m: FakeMachine, r: PidRunner) -> tuple[float, float]:
        await r.start(sv=200.0, until="charge")
        m.bt = 199.0
        await run_ticks(m, r, 5)
        before = m.writes[-1]
        m.bt = 150.0
        await run_ticks(m, r, 7)
        return before, 7.0

    async def test_late_charge_writes_duty_from_before_the_beans(self):
        m = FakeMachine(feedback=40.0)
        r = make_runner(m, duty_deadband=0.0, resend_every_n_ticks=1)
        before, since_beans = await self._steady_then_bean_drop(m, r)
        assert m.writes[-1] == pytest.approx(100.0)
        assert before < 100.0

        await r.stop("charge", mode="charge", charge_age_s=since_beans)
        assert r.state_name == OFF
        assert m.writes[-1] == pytest.approx(before)

    async def test_zero_age_writes_latest_duty(self):
        m = FakeMachine(feedback=40.0)
        r = make_runner(m, duty_deadband=0.0, resend_every_n_ticks=1)
        await self._steady_then_bean_drop(m, r)
        latest = m.writes[-1]
        await r.stop("charge", mode="charge", charge_age_s=0.0)
        assert m.writes[-1] == pytest.approx(latest)

    @pytest.mark.parametrize("first_write_succeeds", [False, True])
    async def test_failed_write_does_not_become_charge_duty(self, first_write_succeeds):
        m = FakeMachine(bt=200.0, feedback=40.0)
        r = make_runner(m, duty_deadband=0.0, resend_every_n_ticks=1)
        await r.start(sv=200.0, until="charge")
        if first_write_succeeds:
            await run_ticks(m, r, 1)
            assert m.writes == [40.0]

        m.bt = 150.0
        m.write_error = OSError("PLC busy")
        await run_ticks(m, r, 1)
        m.write_error = None
        await r.stop("charge", mode="charge")
        assert m.writes == ([40.0, 40.0] if first_write_succeeds else [40.0])

    async def test_deadband_skipped_duty_does_not_become_charge_duty(self):
        m = FakeMachine(bt=200.0, feedback=40.0)
        r = make_runner(m, duty_deadband=5.0, resend_every_n_ticks=999)
        await r.start(sv=200.0, until="charge")
        await run_ticks(m, r, 1)
        m.bt = 199.9
        await run_ticks(m, r, 1)
        assert m.writes == [40.0]

        await r.stop("charge", mode="charge")
        assert m.writes == [40.0, 40.0]

    async def test_charge_uses_write_completion_time(self):
        m = FakeMachine(bt=200.0, feedback=40.0)

        async def delayed_write(duty: float) -> None:
            m.advance(3.0)
            await m.write_duty(duty)

        r = PidRunner(
            read_pv=m.read_pv,
            write_duty=delayed_write,
            read_feedback=m.read_feedback,
            gains=PidGains(kp=20.0, ki=0.01, kd=3.0),
            clock=m.clock,
            duty_deadband=0.0,
            resend_every_n_ticks=1,
        )
        await r.start(sv=200.0, until="charge")
        await run_ticks(m, r, 1)  # 40 applied at t=4
        m.bt = 150.0
        await run_ticks(m, r, 1)  # 100 applied at t=8
        assert m.writes == [40.0, 100.0]

        await r.stop("charge", mode="charge", charge_age_s=2.0)  # Charge at t=6
        assert m.writes[-1] == 40.0

    async def test_engaged_after_the_beans_writes_engage_feedback(self):
        m = FakeMachine(bt=150.0, feedback=35.0)
        r = make_runner(m, duty_deadband=0.0, resend_every_n_ticks=1)
        await r.start(sv=200.0, until="charge")
        await run_ticks(m, r, 3)
        m.feedback = 100.0
        await r.stop("charge", mode="charge", charge_age_s=10.0)
        assert m.writes[-1] == 35.0

    async def test_no_seed_falls_back_to_hold(self):
        m = FakeMachine(bt=150.0, feedback=None)
        r = make_runner(m, duty_deadband=0.0, resend_every_n_ticks=1)
        await r.start(sv=200.0, until="charge")
        await run_ticks(m, r, 3)
        m.feedback = 55.0
        m.writes.clear()
        await r.stop("charge", mode="charge", charge_age_s=10.0)
        assert m.writes == [55.0]

    async def test_after_safety_fault_writes_zero(self):
        m = FakeMachine(feedback=40.0)
        r = make_runner(m, duty_deadband=0.0, resend_every_n_ticks=1)
        await r.start(sv=200.0, until="charge")
        await run_ticks(m, r, 3)
        m.bt = config.SAFETY_MAX_BT_C + 1.0
        await run_ticks(m, r, 1)
        assert r.state_name == FAULT
        m.writes.clear()

        await r.stop("charge", mode="charge", charge_age_s=0.0)
        assert r.state_name == OFF
        assert m.writes == [0.0]

    async def test_failed_release_faults_and_retry_writes_same_value(self):
        m = FakeMachine(feedback=40.0)
        r = make_runner(m, duty_deadband=0.0, resend_every_n_ticks=1)
        before, since_beans = await self._steady_then_bean_drop(m, r)

        m.write_error = OSError("PLC unreachable")
        with pytest.raises(OSError):
            await r.stop("charge", mode="charge", charge_age_s=since_beans)
        assert r.state_name == FAULT

        m.write_error = None
        await run_ticks(m, r, 5)
        m.writes.clear()
        await r.stop("charge", mode="charge", charge_age_s=since_beans + 5.0)
        assert r.state_name == OFF
        assert m.writes == [pytest.approx(before)]

    async def test_runs_until_charge_only_while_live(self):
        m = FakeMachine()
        r = make_runner(m)
        await r.start(sv=200.0)
        assert r.runs_until_charge is False
        await r.start(sv=200.0, until="charge")
        assert r.runs_until_charge is True
        await r.stop("user", mode="zero")
        assert r.runs_until_charge is False
