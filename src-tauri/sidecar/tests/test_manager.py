"""Unit tests for RoasterManager."""
import asyncio
import json
import time
from collections import deque
from unittest.mock import AsyncMock, MagicMock, call, patch

import pytest

import config
from adapters.base import Reading
from manager import RoasterManager, _merge_connect_params
from roaster_registry import ROASTER_REGISTRY
from tests.conftest import FakeAdapter, make_reading


def test_supported_address_overrides_keep_other_channels_and_registry_defaults():
    modbus_defaults = ROASTER_REGISTRY["diedrich_cr"]["default_params"]
    merged = _merge_connect_params(modbus_defaults, {"bt_register": 123})
    assert merged["modbus_registers"]["BT"]["register"] == 123
    assert merged["modbus_registers"]["BT"]["func"] == modbus_defaults["modbus_registers"]["BT"]["func"]
    assert merged["modbus_registers"]["ET"] == modbus_defaults["modbus_registers"]["ET"]
    assert modbus_defaults["modbus_registers"]["BT"]["register"] == 0

    s7_defaults = ROASTER_REGISTRY["giesen_standard"]["default_params"]
    merged = _merge_connect_params(s7_defaults, {"bt_offset": 200, "et_db": 4})
    channels = {channel["role"]: channel for channel in merged["channels"]}
    defaults = {channel["role"]: channel for channel in s7_defaults["channels"]}
    assert channels["BT"] == {**defaults["BT"], "offset": 200}
    assert channels["ET"] == {**defaults["ET"], "db": 4}
    assert channels["heater"] == defaults["heater"]
    assert defaults["BT"]["offset"] != 200


@pytest.mark.parametrize("overrides", [{"bt_register": -1}, {"bt_register": True}])
def test_supported_address_overrides_reject_invalid_channels(overrides):
    defaults = ROASTER_REGISTRY["probat_probatone"]["default_params"]
    with pytest.raises(ValueError):
        _merge_connect_params(defaults, overrides)


def test_client_params_cannot_add_or_change_plc_handshake_writes():
    spoof = {"connect_writes": [{"register": 1, "and": 0, "or": 1}], "watchdog": {"read": 1, "write": 2}}
    plain = _merge_connect_params(ROASTER_REGISTRY["probat_probatone"]["default_params"], spoof)
    assert "connect_writes" not in plain and "watchdog" not in plain
    defaults = ROASTER_REGISTRY["probat_probatone_control"]["default_params"]
    control = _merge_connect_params(defaults, spoof)
    assert control["connect_writes"] == defaults["connect_writes"]
    assert control["watchdog"] == defaults["watchdog"]


def test_supported_address_override_adds_missing_channel_from_bt_template():
    defaults = ROASTER_REGISTRY["probat_probatone"]["default_params"]
    merged = _merge_connect_params(defaults, {"et_register": 3, "heater_register": 10})
    bt = defaults["modbus_registers"]["BT"]
    assert merged["modbus_registers"]["ET"]["register"] == 3
    assert merged["modbus_registers"]["ET"]["func"] == bt["func"]
    assert merged["modbus_registers"]["ET"]["div"] == bt["div"]
    assert merged["modbus_registers"]["heater"]["register"] == 10
    assert defaults["modbus_registers"]["ET"] is None


def test_supported_s7_override_adds_missing_fan_channel():
    defaults = {
        "channels": [
            {"role": "BT", "db": 3, "offset": 10, "area": 6, "type": 1, "div": 0},
        ]
    }
    merged = _merge_connect_params(defaults, {"fan_db": 9, "fan_offset": 12})
    fan = next(channel for channel in merged["channels"] if channel["role"] == "fan")
    assert fan["db"] == 9
    assert fan["offset"] == 12
    assert fan["area"] == 6
    assert defaults["channels"] == [
        {"role": "BT", "db": 3, "offset": 10, "area": 6, "type": 1, "div": 0},
    ]


# ---------------------------------------------------------------------------
# _least_squares_slope
# ---------------------------------------------------------------------------

class TestLeastSquaresSlope:
    def _slope(self, window):
        m = RoasterManager()
        return m._least_squares_slope(deque(window))

    def test_empty_returns_zero(self):
        assert self._slope([]) == 0.0

    def test_single_point_returns_zero(self):
        assert self._slope([(0.0, 150.0)]) == 0.0

    def test_constant_temp_returns_zero(self):
        pts = [(float(i), 150.0) for i in range(5)]
        assert self._slope(pts) == pytest.approx(0.0, abs=1e-6)

    def test_exact_linear_rise(self):
        # 10 °C/min = 10/60 °C/s → over 60s should give slope = 10.0
        t0 = 0.0
        pts = [(t0 + i * 6.0, 150.0 + i * 1.0) for i in range(11)]  # 6s intervals, 1°C each
        slope = self._slope(pts)
        # 1°C per 6s = 10°C/min
        assert slope == pytest.approx(10.0, rel=1e-4)

    def test_negative_slope(self):
        pts = [(float(i * 6), 200.0 - i * 1.0) for i in range(11)]
        slope = self._slope(pts)
        assert slope == pytest.approx(-10.0, rel=1e-4)

    def test_returns_per_minute_not_per_second(self):
        # Two points 60s apart with 5°C rise → slope = 5 °C/min
        pts = [(0.0, 150.0), (60.0, 155.0)]
        assert self._slope(pts) == pytest.approx(5.0, rel=1e-4)

    def test_identical_timestamps_returns_zero(self):
        pts = [(5.0, 150.0), (5.0, 160.0)]
        assert self._slope(pts) == 0.0


# ---------------------------------------------------------------------------
# status()
# ---------------------------------------------------------------------------

class TestStatus:
    async def test_initial_not_connected(self, manager):
        s = manager.status()
        assert s["connected"] is False
        assert s["roaster"] == ""
        assert s["error"] is None

    async def test_connected_true_on_transport_success(self, manager):
        """소켓 연결 성공 시 bt=0이어도 connected=True (Artisan 동작과 일치)."""
        fake = FakeAdapter(readings=[make_reading(bt=0.0)])
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        assert manager.status()["connected"] is True

    async def test_connected_true_after_positive_bt(self, manager):
        fake = FakeAdapter(readings=[make_reading(bt=150.0)])
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        assert manager.status()["connected"] is True

    async def test_disconnect_resets_connected(self, manager):
        fake = FakeAdapter(readings=[make_reading(bt=150.0)])
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        await manager.disconnect()
        assert manager.status()["connected"] is False

    async def test_reset_clears_last_applied_setpoint(self, manager):
        fake = FakeAdapter(readings=[make_reading(bt=150.0)])
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        await manager.control(heater=70)

        await manager.reset_roast()

        assert manager.last_applied() == {}

    async def test_disconnect_stops_pid_at_zero_before_teardown(self, manager):
        """#219: disconnect must write heater 0 while control() still accepts writes."""
        from pid_runner import STOP_ZERO

        fake = FakeAdapter(readings=[make_reading(bt=150.0)])
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})

        order: list[str] = []

        class _Pid:
            async def stop(self, reason: str = "user", *, mode: str = "hold") -> None:
                order.append(f"stop:{reason}:{mode}:connected={manager._connected}")
                await fake.control(heater=0.0)

        manager._pid = _Pid()
        await manager.disconnect()

        assert order == [f"stop:disconnect:{STOP_ZERO}:connected=True"]
        assert fake.control_calls[-1]["heater"] == 0.0
        assert manager._pid is None
        assert manager.status()["connected"] is False

    async def test_disconnect_continues_if_pid_stop_raises(self, manager):
        fake = FakeAdapter(readings=[make_reading(bt=150.0)])
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})

        class _Pid:
            async def stop(self, reason: str = "user", *, mode: str = "hold") -> None:
                raise RuntimeError("adapter gone")

        manager._pid = _Pid()
        await manager.disconnect()
        assert manager.status()["connected"] is False
        assert fake.disconnected is True

    async def test_error_propagated_in_status(self, manager):
        fake = FakeAdapter(connect_exc=ConnectionRefusedError("Connection refused"))
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        s = manager.status()
        assert s["connected"] is False
        assert s["error"] is not None


class TestResetWithPid:
    """/reset은 로스트 PID를 끄지만, Charge까지 도는 대기 PID는 건드리지 않는다."""

    async def _connect(self, manager, monkeypatch) -> FakeAdapter:
        monkeypatch.setattr(config, "PID_TICK_S", 0.01)
        fake = FakeAdapter(readings=[make_reading(bt=180.0) for _ in range(50)])
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        await manager.read_temperatures()
        return fake

    @staticmethod
    def _heater_writes(fake: FakeAdapter) -> list[float]:
        return [c["heater"] for c in fake.control_calls if c["heater"] is not None]

    async def test_running_wait_pid_survives_reset(self, manager, monkeypatch):
        fake = await self._connect(manager, monkeypatch)
        await manager.pid_start(200.0, until="charge")
        await asyncio.sleep(0.03)
        writes_before = len(self._heater_writes(fake))
        epoch_before = manager.status()["connection_epoch"]

        await manager.reset_roast()
        await asyncio.sleep(0.05)

        assert 0.0 not in self._heater_writes(fake)[writes_before:]
        state = manager.pid_state()
        assert state is not None
        assert state["state"] == "running"
        assert state["until"] == "charge"
        assert state["sv"] == 200.0
        assert manager.status()["connection_epoch"] == epoch_before
        await manager.disconnect()

    async def test_running_drop_pid_is_zeroed_and_dropped(self, manager, monkeypatch):
        fake = await self._connect(manager, monkeypatch)
        await manager.pid_start(200.0)
        await asyncio.sleep(0.03)
        fake.control_calls.clear()

        await manager.reset_roast()

        assert 0.0 in self._heater_writes(fake)
        assert manager.pid_state() is None
        await manager.disconnect()

    async def test_faulted_wait_pid_takes_the_drop_path(self, manager, monkeypatch):
        fake = await self._connect(manager, monkeypatch)
        await manager.pid_start(200.0, until="charge")
        monkeypatch.setattr(config, "SAFETY_MAX_BT_C", 100.0)
        await asyncio.sleep(0.05)
        assert manager.pid_state()["state"] == "fault"
        fake.control_calls.clear()

        await manager.reset_roast()

        assert 0.0 in self._heater_writes(fake)
        assert manager.pid_state() is None
        await manager.disconnect()


# ---------------------------------------------------------------------------
# connect()
# ---------------------------------------------------------------------------

class TestConnect:
    async def test_unknown_key_raises_value_error(self, manager):
        with pytest.raises(ValueError, match="알 수 없는 로스터"):
            await manager.connect("nonexistent_roaster_xyz", {})

    async def test_connect_exc_stored_not_raised(self, manager):
        fake = FakeAdapter(connect_exc=OSError("No such file or directory"))
        with patch("manager.make_adapter", return_value=fake):
            # Must NOT raise
            await manager.connect("virtual", {})
        assert manager._error is not None
        assert manager._connected is False

    async def test_second_connect_disconnects_first(self, manager):
        fake1 = FakeAdapter(readings=[make_reading(bt=150.0)])
        fake2 = FakeAdapter(readings=[make_reading(bt=160.0)])
        with patch("manager.make_adapter", return_value=fake1):
            await manager.connect("virtual", {})
        with patch("manager.make_adapter", return_value=fake2):
            await manager.connect("virtual", {})
        assert fake1.disconnected is True

    async def test_ror_window_cleared_on_reconnect(self, manager):
        fake = FakeAdapter(readings=[make_reading(bt=150.0), make_reading(bt=155.0)])
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        # Manually add to window to simulate prior data
        manager._ror_window.append((time.monotonic(), 150.0))

        fake2 = FakeAdapter(readings=[make_reading(bt=160.0)])
        with patch("manager.make_adapter", return_value=fake2):
            await manager.connect("virtual", {})
        # Window should have been cleared on reconnect (no warmup read)
        assert len(manager._ror_window) == 0


# ---------------------------------------------------------------------------
# read_temperatures()
# ---------------------------------------------------------------------------

class TestReadTemperatures:
    @pytest.mark.parametrize("missing", [-1.0, float("nan"), float("inf")])
    async def test_et_gap_clears_display_and_ror_history(self, manager, missing):
        manager._adapter = FakeAdapter(readings=[
            make_reading(bt=180.0, et=200.0, ts=10.0),
            make_reading(bt=181.0, et=210.0, ts=11.0),
            make_reading(bt=182.0, et=missing, ts=12.0),
            make_reading(bt=183.0, et=240.0, ts=13.0),
        ])
        manager._connected = True
        manager._ror_warmup = 0
        manager._et_display_alpha = 0.16
        await manager.read_temperatures()
        assert (await manager.read_temperatures())["ror_et"] != 0
        gap = await manager.read_temperatures()
        assert gap["et"] is None
        assert gap["ror_et"] == 0
        assert gap["bt"] == 182.0
        assert gap["stale"] is False
        assert manager._et_ema is None
        assert not manager._et_ror_window
        recovered = await manager.read_temperatures()
        assert recovered["et"] == 240.0
        assert recovered["ror_et"] == 0
        await manager.disconnect()

    @pytest.mark.parametrize("alpha", [0.08, 0.16, 0.32, 1.0])
    async def test_bt_smoothing_changes_display_without_changing_pid_or_ror(self, manager, alpha):
        baseline = RoasterManager()
        manager._adapter = FakeAdapter(readings=[
            make_reading(bt=200.0, et=220.0, ts=10.0),
            make_reading(bt=190.0, et=210.0, ts=11.0),
            make_reading(bt=180.0, et=200.0, ts=12.0),
        ])
        manager._connected = True
        manager._ror_warmup = 0
        await manager.read_temperatures()
        baseline._add_to_ror_window(10.0, 200.0)
        manager.update_settings({"bt_display_ema_alpha": alpha})
        assert manager._bt_display_ema == 200.0
        reading = await manager.read_temperatures()
        baseline._add_to_ror_window(11.0, 190.0)
        assert reading["bt"] == pytest.approx(round(200.0 - 10.0 * alpha, 1))
        assert reading["bt_raw"] == 190.0
        assert reading["et"] == 210.0
        assert reading["ror"] == pytest.approx(round(baseline._compute_ror(), 2))
        assert reading["processing"]["display_ema_alpha"] == alpha
        assert reading["processing"]["et_display_ema_alpha"] == 1.0
        # _pv_snapshot reuses the last sample and must retain the original control EMA.
        pv = await manager._pv_snapshot()
        assert pv.bt == 198.4
        manager.update_settings({"bt_display_ema_alpha": 0.16})
        expected = round((200.0 - 10.0 * alpha) * 0.84 + 180.0 * 0.16, 1)
        assert (await manager.read_temperatures())["bt"] == pytest.approx(expected)
        manager.update_settings({"bt_display_ema_alpha": 0.08})
        await manager.start_roast()
        assert manager._bt_display_ema is None
        assert manager._bt_pid_ema is None
        assert manager._bt_display_alpha == 0.08
        await manager.disconnect()

    @pytest.mark.parametrize("alpha", [0.08, 0.16, 0.32, 1.0])
    async def test_et_smoothing_changes_display_without_changing_ror(self, manager, alpha):
        baseline = RoasterManager()
        manager._adapter = FakeAdapter(readings=[
            make_reading(bt=200.0, et=220.0, ts=10.0),
            make_reading(bt=190.0, et=210.0, ts=11.0),
            make_reading(bt=180.0, et=200.0, ts=12.0),
        ])
        manager._connected = True
        manager._ror_warmup = 0
        await manager.read_temperatures()
        baseline._add_to_et_ror_window(10.0, 220.0)
        manager.update_settings({"et_display_ema_alpha": alpha})
        assert manager._et_display_ema == 220.0
        reading = await manager.read_temperatures()
        baseline._add_to_et_ror_window(11.0, 210.0)
        assert reading["et"] == pytest.approx(round(220.0 - 10.0 * alpha, 1))
        assert reading["et_raw"] == 210.0
        assert reading["bt"] == 190.0
        assert reading["ror_et"] == pytest.approx(round(baseline._compute_et_ror(), 2))
        assert reading["processing"]["et_display_ema_alpha"] == alpha
        assert reading["processing"]["display_ema_alpha"] == 1.0
        manager.update_settings({"et_display_ema_alpha": 0.16})
        expected = round((220.0 - 10.0 * alpha) * 0.84 + 200.0 * 0.16, 1)
        assert (await manager.read_temperatures())["et"] == pytest.approx(expected)
        manager.update_settings({"et_display_ema_alpha": 0.08})
        await manager.start_roast()
        assert manager._et_display_ema is None
        assert manager._et_display_alpha == 0.08
        await manager.disconnect()

    async def test_ror_smoothing_changes_slope_without_changing_display(self, manager):
        manager._adapter = FakeAdapter(readings=[
            make_reading(bt=200.0, et=220.0, ts=10.0),
            make_reading(bt=190.0, et=210.0, ts=11.0),
        ])
        manager._connected = True
        manager._ror_warmup = 0
        manager.update_settings({"ror_ema_alpha": 0.08, "et_ror_ema_alpha": 0.5})

        raw = RoasterManager()
        smooth = RoasterManager()
        smooth._ror_ema_alpha = 0.08
        smooth._et_ror_ema_alpha = 0.5
        for other in (raw, smooth):
            other._add_to_ror_window(10.0, 200.0)
            other._add_to_et_ror_window(10.0, 220.0)

        await manager.read_temperatures()
        reading = await manager.read_temperatures()
        for other in (raw, smooth):
            other._add_to_ror_window(11.0, 190.0)
            other._add_to_et_ror_window(11.0, 210.0)

        assert reading["bt"] == 190.0
        assert reading["et"] == 210.0
        assert reading["ror"] == pytest.approx(round(smooth._compute_ror(), 2))
        assert reading["ror_et"] == pytest.approx(round(smooth._compute_et_ror(), 2))
        assert reading["ror"] != pytest.approx(round(raw._compute_ror(), 2))
        assert reading["ror_et"] != pytest.approx(round(raw._compute_et_ror(), 2))
        assert reading["processing"]["ror_ema_alpha"] == 0.08
        assert reading["processing"]["et_ror_ema_alpha"] == 0.5
        assert reading["processing"]["display_ema_alpha"] == 1.0

    @pytest.mark.parametrize("key,attr", [
        ("bt_display_ema_alpha", "_bt_display_alpha"),
        ("et_display_ema_alpha", "_et_display_alpha"),
        ("ror_ema_alpha", "_ror_ema_alpha"),
        ("et_ror_ema_alpha", "_et_ror_ema_alpha"),
    ])
    def test_display_smoothing_settings_reject_invalid_values_and_bound_numbers(self, manager, key, attr):
        manager.update_settings({key: 0.1})
        for value in [None, True, False, "0.2", [], {}, float("nan"), float("inf")]:
            manager.update_settings({key: value})
            assert getattr(manager, attr) == 0.1
        for value, expected in [(-1, 0.08), (2, 1.0), (10**1000, 1.0)]:
            manager.update_settings({key: value})
            assert getattr(manager, attr) == expected

    async def test_returns_none_when_not_connected(self, manager):
        result = await manager.read_temperatures()
        assert result["bt"] is None
        assert result["bt_raw"] is None
        assert result["et"] is None
        assert result["et_raw"] is None
        assert result["ror"] == 0.0

    async def test_normal_read_returns_values(self, manager):
        reading = make_reading(bt=185.0, et=220.0, ts=time.monotonic())
        fake = FakeAdapter(readings=[reading, reading])
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        result = await manager.read_temperatures()
        assert result["bt"] is not None
        assert result["et"] is not None
        assert result["ror"] is None  # warmup: unknown, never a measured 0
        assert "extra_readings" not in result

    async def test_extra_readings_are_serialized_and_non_finite_values_become_null(self, manager):
        reading = make_reading(bt=185.0, et=220.0, ts=time.monotonic())
        reading.extra_readings = [
            {"id": "extra_0", "label": "Inlet", "unit": "C", "value": 201.25},
            {"id": "extra_1", "label": "Pressure", "unit": "Pa", "value": float("nan")},
        ]
        fake = FakeAdapter(readings=[reading, reading])
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})

        result = await manager.read_temperatures()

        assert result["extra_readings"] == [
            {"id": "extra_0", "label": "Inlet", "unit": "C", "value": 201.25},
            {"id": "extra_1", "label": "Pressure", "unit": "Pa", "value": None},
        ]
        json.dumps(result, allow_nan=False)

    async def test_raw_bt_is_unsmoothed_and_stale_is_flagged(self, manager):
        manager._adapter = FakeAdapter(readings=[
            make_reading(bt=200.0, et=220.0, ts=10.0),
            make_reading(bt=197.25, et=218.5, ts=11.0),
        ])
        manager._connected = True
        await manager.read_temperatures()
        manager.update_settings({"ror_window_sec": 45})
        reading = await manager.read_temperatures()
        assert reading["bt_raw"] == 197.25
        assert reading["et_raw"] == 218.5
        assert reading["bt"] == round(reading["bt_raw"], 1)
        assert reading["et"] == reading["et_raw"]
        assert reading["timestamp"] == 11.0
        assert reading["sensor_clock"].startswith(f"{manager._sensor_clock_id}:")
        assert reading["processing"] == {
            "read_units": {},
            "algorithm_version": config.MEASUREMENT_ALGORITHM_VERSION,
            "temperature_unit": "C",
            "ror_unit": "C/min",
            "timestamp_clock": "sidecar-monotonic-seconds",
            "display_ema_alpha": 1.0,
            "et_display_ema_alpha": 1.0,
            "ror_ema_alpha": 1.0,
            "et_ror_ema_alpha": 1.0,
            "ror_window_sec": 45,
            "ror_warmup_reads": config.ROR_WARMUP_READS,
        }
        stale = await manager.read_temperatures()
        assert stale["stale"] is True
        assert stale["bt_raw"] is None
        assert stale["et_raw"] is None
        assert stale["sensor_clock"] == reading["sensor_clock"]
        assert stale["processing"] == reading["processing"]

    async def test_non_finite_et_is_omitted_and_absent_probe_stays(self, manager):
        """NaN/Inf ET는 그 값만 빼고 샘플은 살린다. -1은 프로브 없음이라 남긴다."""
        manager._adapter = FakeAdapter(readings=[
            make_reading(bt=200.0, et=float("nan"), ts=10.0),
            make_reading(bt=201.0, et=210.0, ts=11.0),
            make_reading(bt=202.0, et=float("inf"), ts=12.0),
            make_reading(bt=203.0, et=-1.0, ts=13.0),
        ])
        manager._connected = True

        missing = await manager.read_temperatures()
        assert missing["bt_raw"] == 200.0
        assert missing["et_raw"] is None
        assert missing["et"] is None
        assert missing["stale"] is False
        assert manager._connected is True
        json.dumps(missing, allow_nan=False)

        good = await manager.read_temperatures()
        assert good["et_raw"] == 210.0
        assert good["et"] == 210.0

        poisoned = await manager.read_temperatures()
        assert poisoned["bt_raw"] == 202.0
        assert poisoned["et_raw"] is None
        assert poisoned["et"] is None
        assert manager._connected is True
        json.dumps(poisoned, allow_nan=False)

        absent = await manager.read_temperatures()
        assert absent["et_raw"] == -1.0
        assert absent["et"] is None
        json.dumps(absent, allow_nan=False)

    async def test_sensor_clock_changes_across_connections_and_sidecar_instances(self, manager):
        other = RoasterManager()
        assert manager._sensor_clock_id != other._sensor_clock_id
        with patch("manager.make_adapter", side_effect=lambda *_: FakeAdapter(readings=[make_reading()] * 4)):
            await manager.connect("virtual", {})
            first = await manager.read_temperatures()
            await manager.disconnect()
            await manager.connect("virtual", {})
            second = await manager.read_temperatures()
        assert first["sensor_clock"] != second["sensor_clock"]

    async def test_heater_none_is_not_reported_as_zero(self, manager):
        """화력 피드백 채널이 없는 머신은 None으로 나가야 한다.

        0으로 채우면 TSV에 '측정 0'으로 남아, 그 프로파일을 쓰기 가능한 머신에서
        Replay 레퍼런스로 쓸 때 charge 직후 화력 0이 나간다.
        """
        reading = make_reading(bt=185.0, et=220.0, ts=time.monotonic())
        reading = Reading(
            bt=reading.bt, et=reading.et, heater=None,
            fan=reading.fan, drum=reading.drum, timestamp=reading.timestamp,
        )
        fake = FakeAdapter(readings=[reading, reading])
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        result = await manager.read_temperatures()
        assert result["heater"] is None
        assert result["fan"] == int(round(reading.fan))

    async def test_heater_zero_is_preserved_as_zero(self, manager):
        """진짜 측정 0은 그대로 0 — None과 구분된다."""
        base = make_reading(bt=185.0, et=220.0, ts=time.monotonic())
        reading = Reading(
            bt=base.bt, et=base.et, heater=0.0,
            fan=base.fan, drum=base.drum, timestamp=base.timestamp,
        )
        fake = FakeAdapter(readings=[reading, reading])
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        assert (await manager.read_temperatures())["heater"] == 0

    async def test_read_failure_sets_not_connected(self, manager):
        fake = FakeAdapter(readings=[])  # no readings → read() will raise
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        assert manager._connected is True

        await manager.read_temperatures()  # RuntimeError from FakeAdapter
        assert manager._connected is False

    async def test_read_failure_spawns_reconnect_task(self, manager):
        fake = FakeAdapter(readings=[])  # no readings → read() will raise
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})

        await manager.read_temperatures()
        assert manager._reconnect_task is not None
        # Cancel immediately so teardown is clean
        manager._reconnect_task.cancel()
        try:
            await manager._reconnect_task
        except asyncio.CancelledError:
            pass

    async def test_heater_fan_drum_returned(self, manager):
        r = Reading(bt=160.0, et=210.0, heater=75.0, fan=55.0, drum=80.0, timestamp=time.monotonic())
        fake = FakeAdapter(readings=[r, r])
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        result = await manager.read_temperatures()
        assert result["heater"] == 75
        assert result["fan"] == 55
        assert result["drum"] == pytest.approx(80.0, abs=0.5)


# ---------------------------------------------------------------------------
# RoR accumulation
# ---------------------------------------------------------------------------

class TestRorAccumulation:
    async def _connected_manager(self, manager, readings):
        fake = FakeAdapter(readings=readings)
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        return manager

    async def test_ror_zero_with_single_point(self, manager):
        t = time.monotonic()
        fake = FakeAdapter(readings=[make_reading(bt=150.0, ts=t), make_reading(bt=151.0, ts=t + 1)])
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        # After warmup there's 1 point; one more read makes 2
        await manager.read_temperatures()
        # With 2 EMA-smoothed points we get a slope, but it should be finite
        ror = manager._compute_ror()
        assert isinstance(ror, float)

    async def test_ror_increases_with_rising_temp(self, manager):
        t0 = time.monotonic()
        warmup = make_reading(bt=150.0, ts=t0)
        readings = [make_reading(bt=150.0 + i * 1.0, ts=t0 + i * 6.0) for i in range(1, 12)]
        fake = FakeAdapter(readings=[warmup] + readings)
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        for _ in readings:
            await manager.read_temperatures()
        ror = manager._compute_ror()
        assert ror > 0

    async def test_window_trims_old_points(self, manager):
        t0 = 0.0
        warmup = make_reading(bt=150.0, ts=t0)
        # Feed readings spanning >30s
        readings = [make_reading(bt=150.0 + i * 0.5, ts=t0 + i * 5.0) for i in range(1, 15)]
        fake = FakeAdapter(readings=[warmup] + readings)
        with patch("manager.make_adapter", return_value=fake):
            # Patch monotonic so window trimming uses our fake timestamps
            manager._start_time = t0
            await manager.connect("virtual", {})

        for r in readings:
            manager._add_to_ror_window(r.timestamp, r.bt)

        # All points with ts < (latest - 30) should be pruned
        latest_ts = readings[-1].timestamp
        for ts, _ in manager._ror_window:
            assert ts >= latest_ts - 30.0


# ---------------------------------------------------------------------------
# _reconnect_loop — infinite retry
# ---------------------------------------------------------------------------

class FlakyConnectAdapter:
    """connect가 fail_times번 실패한 뒤 성공하는 페이크."""

    def __init__(self, fail_times: int):
        self._remaining_failures = fail_times
        self.connect_call_count = 0
        self.connected = False

    async def connect(self) -> None:
        self.connect_call_count += 1
        if self._remaining_failures > 0:
            self._remaining_failures -= 1
            raise ConnectionError("simulated failure")
        self.connected = True

    async def disconnect(self) -> None:
        self.connected = False

    async def read(self):
        raise RuntimeError("not used")

    async def control(self, heater=None, fan=None, drum=None) -> None:
        self.control_calls = getattr(self, "control_calls", [])
        self.control_calls.append({"heater": heater, "fan": fan, "drum": drum})


class TestInfiniteReconnect:
    async def test_reconnect_survives_more_than_three_failures(self, manager, monkeypatch):
        """백오프 3회 소진 후에도 포기하지 않고 마지막 간격으로 계속 재시도한다."""
        import config
        monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0.01, 0.01, 0.01])

        adapter = FlakyConnectAdapter(fail_times=5)  # 기존 로직이면 3회 후 포기 → 실패
        manager._adapter = adapter
        manager._connected = False
        manager._roaster_key = "test"
        manager._protocol = "virtual"
        manager._merged_params = {}

        manager._reconnect_task = asyncio.create_task(manager._reconnect_loop())
        await asyncio.wait_for(manager._reconnect_task, timeout=2.0)

        assert manager._connected is True
        assert adapter.connect_call_count == 6  # 실패 5 + 성공 1
        assert manager._error is None
        assert manager._reconnect_attempt == 0

    async def test_reconnect_stops_when_adapter_removed(self, manager, monkeypatch):
        """disconnect로 어댑터가 제거되면 루프가 종료된다."""
        import config
        monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0.01])

        adapter = FlakyConnectAdapter(fail_times=10_000)
        manager._adapter = adapter
        manager._connected = False

        task = asyncio.create_task(manager._reconnect_loop())
        await asyncio.sleep(0.05)
        manager._adapter = None  # disconnect 상당
        await asyncio.wait_for(task, timeout=2.0)
        assert manager._reconnect_attempt == 0

    async def test_reconnect_zeros_heater_and_stops_fault_pid(self, manager, monkeypatch):
        """#205: reconnect must write heater 0 and leave FAULT via STOP_ZERO."""
        import config
        from pid_runner import STOP_ZERO

        monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0.01])
        adapter = FlakyConnectAdapter(fail_times=0)
        manager._adapter = adapter
        manager._connected = False
        manager._roaster_key = "test"
        manager._protocol = "virtual"
        manager._merged_params = {}

        class _FaultPid:
            state_name = "fault"
            stopped: tuple[str, str] | None = None

            async def stop(self, reason: str = "user", *, mode: str = "hold") -> None:
                self.stopped = (reason, mode)
                self.state_name = "off"

        pid = _FaultPid()
        manager._pid = pid
        manager._reconnect_task = asyncio.create_task(manager._reconnect_loop())
        await asyncio.wait_for(manager._reconnect_task, timeout=2.0)

        assert manager._connected is True
        assert pid.stopped == ("reconnect", STOP_ZERO)
        assert adapter.control_calls[-1]["heater"] == 0.0


# ---------------------------------------------------------------------------
# TestReconnectStateReset — RoR/EMA cleared on successful auto-reconnect
# ---------------------------------------------------------------------------

class TestReconnectStateReset:
    async def test_ror_state_cleared_on_successful_reconnect(self, manager, monkeypatch):
        """재연결 성공 시 RoR 윈도우와 EMA 상태를 초기화해야 한다.

        재연결 전 RoR 윈도우에 쌓인 데이터는 연결 끊김 동안의 시간을
        포함하므로, 재연결 후 그대로 사용하면 RoR 계산이 왜곡된다.
        """
        import config
        monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0.01])

        adapter = FlakyConnectAdapter(fail_times=0)  # 즉시 성공
        manager._adapter = adapter
        manager._connected = False
        manager._roaster_key = "test"
        manager._protocol = "virtual"
        manager._merged_params = {}

        # Populate stale RoR state spanning the disconnect gap
        t = time.monotonic()
        manager._ror_window.append((t - 20.0, 150.0))
        manager._ror_window.append((t - 10.0, 155.0))
        manager._et_ror_window.append((t - 20.0, 200.0))
        manager._bt_ema = 152.0
        manager._et_ema = 202.0
        manager._bt_display_ema = 155.0
        manager._et_display_ema = 200.0
        manager._ror_warmup = 0  # warmup consumed — stale window would give wrong RoR

        manager._reconnect_task = asyncio.create_task(manager._reconnect_loop())
        await asyncio.wait_for(manager._reconnect_task, timeout=2.0)

        assert manager._connected is True
        assert len(manager._ror_window) == 0, "RoR 윈도우가 초기화되어야 한다"
        assert len(manager._et_ror_window) == 0, "ET RoR 윈도우가 초기화되어야 한다"
        assert manager._bt_ema is None, "BT EMA가 초기화되어야 한다"
        assert manager._et_ema is None, "ET EMA가 초기화되어야 한다"
        assert manager._bt_display_ema is None, "BT display EMA가 초기화되어야 한다"
        assert manager._et_display_ema is None, "ET display EMA가 초기화되어야 한다"
        assert manager._ror_warmup == config.ROR_WARMUP_READS, "RoR warmup이 재설정되어야 한다"


# ---------------------------------------------------------------------------
# TestManagerStaleData
# ---------------------------------------------------------------------------

class TestManagerStaleData:
    async def _connect_with(self, manager, adapter):
        """레지스트리를 거치지 않고 어댑터를 직접 주입해 연결 상태를 만든다."""
        manager._adapter = adapter
        manager._connected = True
        manager._protocol = "virtual"
        manager._merged_params = {}

    async def test_returns_stale_reading_within_tolerance(self, manager):
        adapter = FakeAdapter(readings=[make_reading(bt=180.0, et=220.0)])
        await self._connect_with(manager, adapter)

        first = await manager.read_temperatures()
        assert first["stale"] is False
        assert first["bt"] == 180.0

        # 다음 read는 실패(소진) → 3회까지 이전 값 유지
        for i in range(3):
            data = await manager.read_temperatures()
            assert data["stale"] is True, f"{i + 1}번째 실패에서 stale 유지돼야 함"
            assert data["bt"] == 180.0
            assert manager._connected is True  # 아직 연결 유지

        # 4번째 실패 → 기존 에러 경로 (null + 재연결 트리거)
        data = await manager.read_temperatures()
        assert data["bt"] is None
        assert manager._connected is False
        assert manager._reconnect_task is not None
        manager._reconnect_task.cancel()

    async def test_success_resets_error_counter(self, manager):
        adapter = FakeAdapter(readings=[make_reading(bt=180.0)])  # 1회 성공 후 소진
        await self._connect_with(manager, adapter)
        await manager.read_temperatures()           # 성공
        await manager.read_temperatures()           # 실패 1 (stale)
        adapter._readings.append(make_reading(bt=181.0))  # 다시 성공 가능
        data = await manager.read_temperatures()
        assert data["stale"] is False
        assert manager._consecutive_errors == 0

    async def test_no_stale_without_prior_good_reading(self, manager):
        """첫 read부터 실패하면 유지할 값이 없으므로 즉시 에러 경로."""
        adapter = FakeAdapter(readings=[])
        await self._connect_with(manager, adapter)
        data = await manager.read_temperatures()
        assert data["bt"] is None
        assert manager._connected is False
        if manager._reconnect_task is not None:
            manager._reconnect_task.cancel()

    async def test_first_read_failure_gets_serial_hint_message(self, manager):
        """첫 read 실패(연결은 됐지만 응답 없음) + serial(rtu/ascii) → 설정 불일치 안내 메시지."""
        adapter = FakeAdapter(readings=[])
        await self._connect_with(manager, adapter)
        manager._protocol = "modbus"
        manager._merged_params = {"mode": "rtu"}
        await manager.read_temperatures()
        assert "연결 방식(RTU/ASCII)" in manager._error
        if manager._reconnect_task is not None:
            manager._reconnect_task.cancel()

    async def test_first_read_failure_gets_network_hint_message(self, manager):
        """첫 read 실패 + tcp/udp → Unit ID/레지스터 안내 메시지."""
        adapter = FakeAdapter(readings=[])
        await self._connect_with(manager, adapter)
        manager._protocol = "modbus"
        manager._merged_params = {"mode": "tcp"}
        await manager.read_temperatures()
        assert "Unit ID" in manager._error
        if manager._reconnect_task is not None:
            manager._reconnect_task.cancel()

    async def test_subsequent_read_failure_keeps_generic_message(self, manager):
        """이전 정상 값이 있던 상태(로스팅 중 끊김)에서는 기존 메시지 경로 유지."""
        adapter = FakeAdapter(readings=[make_reading(bt=180.0)])
        await self._connect_with(manager, adapter)
        manager._protocol = "modbus"
        manager._merged_params = {"mode": "rtu"}
        await manager.read_temperatures()  # 성공 → _last_good 세팅
        for _ in range(config.STALE_TOLERANCE_READS):
            await manager.read_temperatures()  # stale 소진
        data = await manager.read_temperatures()  # 최종 실패 → disconnect
        assert data["bt"] is None
        assert "연결 방식(RTU/ASCII)" not in manager._error
        if manager._reconnect_task is not None:
            manager._reconnect_task.cancel()


# ---------------------------------------------------------------------------
# BT 유효성 검증 — 어댑터가 예외 대신 센티넬을 반환하는 silent fail (H1)
# ---------------------------------------------------------------------------

class TestBtValidation:
    async def _connect_with(self, manager, adapter):
        manager._adapter = adapter
        manager._connected = True
        manager._protocol = "virtual"
        manager._merged_params = {}

    @pytest.mark.parametrize("bad_bt", [-1.0, 0.0, 400.0, 1372.0, float("nan"), float("inf")])
    async def test_invalid_bt_is_treated_as_read_failure(self, manager, bad_bt):
        """센티넬/NaN/범위 밖 BT는 성공이 아니라 stale로 표면화돼야 한다."""
        adapter = FakeAdapter(readings=[make_reading(bt=180.0), make_reading(bt=bad_bt)])
        await self._connect_with(manager, adapter)

        good = await manager.read_temperatures()
        assert good["stale"] is False

        data = await manager.read_temperatures()
        assert data["stale"] is True, f"bt={bad_bt}는 실패로 처리돼야 한다"
        assert manager._consecutive_errors == 1

    async def test_sentinel_bt_eventually_disconnects(self, manager):
        """센티넬이 계속 오면 tolerance 소진 후 재연결 루프로 넘어간다."""
        import config

        readings = [make_reading(bt=180.0)] + [
            make_reading(bt=-1.0) for _ in range(config.STALE_TOLERANCE_READS + 1)
        ]
        adapter = FakeAdapter(readings=readings)
        await self._connect_with(manager, adapter)

        await manager.read_temperatures()  # 정상 1회
        for _ in range(config.STALE_TOLERANCE_READS):
            assert (await manager.read_temperatures())["stale"] is True

        data = await manager.read_temperatures()
        assert data["bt"] is None
        assert manager._connected is False
        assert manager._reconnect_task is not None
        manager._reconnect_task.cancel()

    async def test_zero_bt_disconnect_captures_once(self, manager):
        """FC-1P: BT 0.0 연속 실패는 분류된 disconnect 이슈 한 건이어야 한다."""
        import config

        readings = [make_reading(bt=180.0)] + [
            make_reading(bt=0.0) for _ in range(config.STALE_TOLERANCE_READS + 1)
        ]
        adapter = FakeAdapter(readings=readings)
        await self._connect_with(manager, adapter)
        scope = MagicMock()
        with patch("manager.sentry_sdk.new_scope") as new_scope:
            new_scope.return_value.__enter__.return_value = scope
            await manager.read_temperatures()
            for _ in range(config.STALE_TOLERANCE_READS):
                await manager.read_temperatures()
            await manager.read_temperatures()
        assert scope.capture_exception.call_count == 1
        assert manager._connected is False
        if manager._reconnect_task is not None:
            manager._reconnect_task.cancel()

    async def test_et_sentinel_does_not_fail_read(self, manager):
        """ET는 선택 채널 — -1.0이어도 세션을 죽이지 않는다."""
        adapter = FakeAdapter(readings=[make_reading(bt=180.0, et=-1.0)])
        await self._connect_with(manager, adapter)

        data = await manager.read_temperatures()
        assert data["stale"] is False
        assert data["bt"] == 180.0
        assert manager._connected is True

    async def test_bounds_come_from_config(self, manager, monkeypatch):
        """임계값은 config로 조정 가능해야 한다 (실기기 튜닝 포인트)."""
        import config

        monkeypatch.setattr(config, "BT_VALID_MAX_C", 100.0)
        adapter = FakeAdapter(readings=[make_reading(bt=180.0)])
        await self._connect_with(manager, adapter)

        data = await manager.read_temperatures()
        assert data["bt"] is None  # 상한을 낮추면 정상 로스팅 온도도 실패로 본다
        assert manager._connected is False
        if manager._reconnect_task is not None:
            manager._reconnect_task.cancel()


# ---------------------------------------------------------------------------
# read 타임아웃 (H7) / disconnect 경합 (H4)
# ---------------------------------------------------------------------------

class HangingAdapter:
    """read()가 영원히 끝나지 않는 어댑터."""

    def __init__(self) -> None:
        self.connected = True

    async def connect(self) -> None:
        self.connected = True

    async def disconnect(self) -> None:
        self.connected = False

    async def read(self):
        await asyncio.sleep(3600)


class TestReadTimeout:
    async def test_hanging_read_times_out(self, manager, monkeypatch):
        import config

        monkeypatch.setattr(config, "READ_TIMEOUT", 0.05)
        manager._adapter = HangingAdapter()
        manager._connected = True
        manager._protocol = "virtual"
        manager._merged_params = {}

        data = await asyncio.wait_for(manager.read_temperatures(), timeout=1.0)
        assert data["bt"] is None
        assert manager._connected is False
        if manager._reconnect_task is not None:
            manager._reconnect_task.cancel()


class TestDisconnectRace:
    async def test_read_success_after_disconnect_is_discarded(self, manager):
        """read await 중 disconnect되면 성공 응답도 버리고 _last_good을 오염시키지 않는다."""

        class DisconnectingAdapter:
            connected = True

            async def connect(self) -> None:
                pass

            async def disconnect(self) -> None:
                pass

            async def read(inner):
                manager._adapter = None  # await 도중 /disconnect 상당
                return make_reading(bt=180.0)

        manager._adapter = DisconnectingAdapter()
        manager._connected = True

        data = await manager.read_temperatures()
        assert data["bt"] is None
        assert manager._last_good is None
        assert manager._reconnect_task is None

    async def test_read_failure_after_disconnect_is_silent(self, manager):
        """read 실패 시점에 어댑터가 이미 사라졌으면 재연결을 띄우지 않는다."""

        class FailingAfterDisconnect:
            connected = True

            async def connect(self) -> None:
                pass

            async def disconnect(self) -> None:
                pass

            async def read(inner):
                manager._adapter = None
                raise ConnectionError("cable pulled")

        manager._adapter = FailingAfterDisconnect()
        manager._connected = True

        data = await manager.read_temperatures()
        assert data["bt"] is None
        assert manager._consecutive_errors == 0
        assert manager._reconnect_task is None

    async def test_control_after_disconnect_is_silent(self, manager):
        class ControlFailsAfterDisconnect:
            connected = True

            async def control(inner, heater=None, fan=None, drum=None):
                manager._adapter = None
                raise ConnectionError("cable pulled")

        manager._adapter = ControlFailsAfterDisconnect()
        manager._connected = True
        manager._protocol = "virtual"
        manager._merged_params = {"write_map": {"heater": {"min": 0, "max": 100}}}
        assert await manager.control(heater=50) == {}  # 예외가 새어나오지 않아야 한다

    async def test_control_success_after_disconnect_does_not_restore_setpoint(self, manager):
        started = asyncio.Event()
        release = asyncio.Event()

        class DelayedControl:
            async def control(inner, heater=None, fan=None, drum=None):
                started.set()
                await release.wait()

            async def disconnect(inner):
                pass

        manager._adapter = DelayedControl()
        manager._connected = True
        manager._protocol = "virtual"
        manager._merged_params = {"write_map": {"heater": {"min": 0, "max": 100}}}

        control_task = asyncio.create_task(manager.control(heater=73))
        await started.wait()
        await manager.disconnect()
        assert manager.last_applied() == {}

        with patch("manager.make_adapter", return_value=FakeAdapter()):
            await manager.connect("virtual", {})
        assert manager.last_applied() == {}

        release.set()
        assert await control_task == {}
        assert manager.last_applied() == {}

    async def test_control_breadcrumb_has_roaster_protocol_roles_not_values(self, manager):
        fake = FakeAdapter()
        manager._adapter = fake
        manager._connected = True
        manager._roaster_key = "giesen_w6a"
        manager._protocol = "s7"
        manager._merged_params = {"write_map": {"heater": {"min": 0, "max": 100}}}
        with patch("manager.sentry_sdk.add_breadcrumb") as breadcrumb:
            applied = await manager.control(heater=47)
        assert applied == {"heater": 47.0}
        kwargs = breadcrumb.call_args.kwargs
        assert kwargs["category"] == "control"
        assert kwargs["message"] == "control write ok"
        assert kwargs["data"] == {
            "roaster": "giesen_w6a",
            "protocol": "s7",
            "roles": ["heater"],
        }
        assert "47" not in repr(kwargs["data"])

    async def test_control_write_failure_breadcrumb_omits_values(self, manager):
        class Boom:
            async def control(inner, heater=None, fan=None, drum=None):
                raise OSError("PLC unreachable")

        manager._adapter = Boom()
        manager._connected = True
        manager._roaster_key = "giesen_w6a"
        manager._protocol = "s7"
        manager._merged_params = {"write_map": {"heater": {"min": 0, "max": 100}}}
        with patch("manager.sentry_sdk.add_breadcrumb") as breadcrumb:
            with pytest.raises(OSError):
                await manager.control(heater=47)
        kwargs = breadcrumb.call_args.kwargs
        assert kwargs["message"] == "control write failed"
        assert kwargs["data"]["roles"] == ["heater"]
        assert "47" not in repr(kwargs["data"])


# ---------------------------------------------------------------------------
# TestConnectCancellation (#208) — disconnect가 진행 중인 연결 시도를 취소한다
# ---------------------------------------------------------------------------

class TestConnectCancellation:
    async def _start_gated_connect(self, manager, fake):
        """어댑터 핸드셰이크 한가운데서 멈춘 connect 태스크를 만든다."""
        with patch("manager.make_adapter", return_value=fake):
            task = asyncio.create_task(manager.connect("virtual", {}))
            await asyncio.wait_for(fake.connect_started.wait(), timeout=1.0)
            return task

    async def test_disconnect_cancels_inflight_connect(self, manager):
        """핸드셰이크 중 disconnect가 락을 기다리지 않고 즉시 완료돼야 한다."""
        fake = FakeAdapter(connect_gate=asyncio.Event())
        task = await self._start_gated_connect(manager, fake)

        await asyncio.wait_for(manager.disconnect(), timeout=0.5)
        await asyncio.wait_for(task, timeout=1.0)  # connect()는 예외를 밖으로 내지 않는다

        assert fake.connect_cancelled is True
        assert fake.disconnected is True

    async def test_cancelled_connect_leaves_clean_state(self, manager):
        """취소는 실패가 아니다 — _error가 세워지면 UI에 오답 배너가 뜬다."""
        fake = FakeAdapter(connect_gate=asyncio.Event())
        task = await self._start_gated_connect(manager, fake)

        await asyncio.wait_for(manager.disconnect(), timeout=0.5)
        await asyncio.wait_for(task, timeout=1.0)

        status = manager.status()
        assert status["connected"] is False
        assert status["error"] is None
        assert status["roaster"] == ""
        assert manager._adapter is None
        assert manager._connect_task is None
        assert manager._connect_cancel_requested is False

    async def test_reconnect_loop_connect_is_cancellable(self, manager, monkeypatch):
        """재연결 루프가 락을 쥔 채 connect 중이어도 disconnect가 풀려야 한다.

        기존 코드에서는 재연결 취소 코드가 _disconnect_internal(= 락 획득 후)에
        있어 서로를 기다리는 구조적 데드락이었다.
        """
        monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0.01])

        fake = FakeAdapter(connect_gate=asyncio.Event())
        manager._adapter = fake
        manager._connected = False
        manager._roaster_key = "test"
        manager._protocol = "virtual"
        manager._merged_params = {}

        manager._reconnect_task = asyncio.create_task(manager._reconnect_loop())
        await asyncio.wait_for(fake.connect_started.wait(), timeout=1.0)

        await asyncio.wait_for(manager.disconnect(), timeout=0.5)

        assert fake.connect_cancelled is True
        assert manager._adapter is None
        assert manager._connected is False
        assert manager._reconnect_attempt == 0

    async def test_successful_connect_clears_task_handle(self, manager):
        fake = FakeAdapter(readings=[make_reading()])
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        assert manager._connected is True
        assert manager._connect_task is None
        assert manager._connect_cancel_requested is False

    async def test_handler_cancel_propagates(self, manager):
        """클라이언트 소켓이 끊겨 요청 핸들러가 취소된 경우는 ConnectCancelled가 아니다."""
        fake = FakeAdapter(connect_gate=asyncio.Event())
        task = await self._start_gated_connect(manager, fake)

        task.cancel()
        with pytest.raises(asyncio.CancelledError):
            await asyncio.wait_for(task, timeout=1.0)

    async def test_disconnect_is_idempotent(self, manager):
        fake = FakeAdapter(connect_gate=asyncio.Event())
        task = await self._start_gated_connect(manager, fake)

        await asyncio.wait_for(manager.disconnect(), timeout=0.5)
        await asyncio.wait_for(manager.disconnect(), timeout=0.5)  # 2연타 no-op
        await asyncio.wait_for(task, timeout=1.0)
        assert manager._adapter is None


# ---------------------------------------------------------------------------
# enter_standby lock + connected guard (#213-3)
# ---------------------------------------------------------------------------

class TestEnterStandby:
    async def test_enter_standby_no_adapter_does_not_raise(self, manager):
        await manager.enter_standby()

    async def test_enter_standby_skips_when_not_connected(self, manager):
        called = False

        class Adapter:
            async def enter_standby(self):
                nonlocal called
                called = True

        manager._adapter = Adapter()
        manager._connected = False
        await manager.enter_standby()
        assert called is False

    async def test_enter_standby_calls_adapter_when_connected(self, manager):
        called = False

        class Adapter:
            async def enter_standby(self):
                nonlocal called
                called = True

        manager._adapter = Adapter()
        manager._connected = True
        await manager.enter_standby()
        assert called is True

    async def test_enter_standby_waits_for_connect_lock(self, manager):
        """락이 실제로 배타를 거는지 — 나머지 케이스는 가드만 보고 이건 락을 본다."""
        gate = asyncio.Event()
        fake = FakeAdapter(connect_gate=gate)
        called = asyncio.Event()

        async def _enter_standby():
            called.set()

        fake.enter_standby = _enter_standby

        with patch("manager.make_adapter", return_value=fake):
            conn = asyncio.create_task(manager.connect("virtual", {}))
            await asyncio.wait_for(fake.connect_started.wait(), timeout=1.0)

            standby = asyncio.create_task(manager.enter_standby())
            await asyncio.sleep(0)
            assert not called.is_set(), "connect가 _lock을 쥔 동안 진입했다"

            gate.set()
            await asyncio.wait_for(conn, timeout=1.0)
            await asyncio.wait_for(standby, timeout=1.0)

        assert called.is_set()


# ---------------------------------------------------------------------------
# _capture_hardware_error once=
# ---------------------------------------------------------------------------

class TestHardwareAlertDedupe:
    async def test_once_emits_first_then_breadcrumbs(self, manager):
        exc = OSError("PLC unreachable")
        scope = MagicMock()
        with (
            patch("manager.sentry_sdk.new_scope") as new_scope,
            patch("manager.sentry_sdk.add_breadcrumb") as breadcrumb,
        ):
            new_scope.return_value.__enter__.return_value = scope
            manager._capture_hardware_error(exc, "pid_request_failed", once=True)
            manager._capture_hardware_error(exc, "pid_request_failed", once=True)
        assert scope.capture_exception.call_count == 1
        assert breadcrumb.call_count == 1
        assert "duplicate suppressed" in breadcrumb.call_args.kwargs["message"]

    async def test_once_false_always_emits(self, manager):
        exc = OSError("PLC unreachable")
        scope = MagicMock()
        with patch("manager.sentry_sdk.new_scope") as new_scope:
            new_scope.return_value.__enter__.return_value = scope
            manager._capture_hardware_error(exc, "connect_failed")
            manager._capture_hardware_error(exc, "connect_failed")
        assert scope.capture_exception.call_count == 2

    async def test_pid_stop_success_allows_next_incident(self, manager):
        class _Pid:
            async def stop(self, reason: str = "user", *, mode: str = "hold", charge_age_s: float = 0.0) -> None:
                return None

            def state(self):
                return {"state": "off", "error": None}

        manager._pid = _Pid()
        manager._hw_alerts_sent.add("pid_request_failed")
        await manager.pid_stop("zero")
        assert "pid_request_failed" not in manager._hw_alerts_sent

    async def test_disconnect_clears_sent_alerts(self, manager):
        manager._hw_alerts_sent.add("pid_request_failed")
        await manager.disconnect()
        assert manager._hw_alerts_sent == set()

    async def test_reconnect_loop_captures_once_per_incident(self, manager, monkeypatch):
        """무한 재시도 루프가 실패마다 이슈를 만들면 안 된다 — 사고 1건 = 이슈 1건."""
        import config

        monkeypatch.setattr(config, "RECONNECT_BACKOFFS", [0.01, 0.01, 0.01])
        adapter = FlakyConnectAdapter(fail_times=5)
        manager._adapter = adapter
        manager._connected = False
        manager._roaster_key = "test"
        manager._protocol = "virtual"
        manager._merged_params = {}

        scope = MagicMock()
        with patch("manager.sentry_sdk.new_scope") as new_scope:
            new_scope.return_value.__enter__.return_value = scope
            manager._reconnect_task = asyncio.create_task(manager._reconnect_loop())
            await asyncio.wait_for(manager._reconnect_task, timeout=2.0)

        assert adapter.connect_call_count == 6
        assert scope.capture_exception.call_count == 1
        # 재연결에 성공했으니 다음 사고는 다시 알릴 수 있어야 한다
        assert "reconnect_failed" not in manager._hw_alerts_sent

    async def test_capture_omits_host_and_comport(self, manager):
        manager._roaster_key = "test"
        manager._protocol = "modbus_tcp"
        manager._merged_params = {"mode": "tcp", "host": "10.0.0.2", "comport": "COM3"}
        scope = MagicMock()
        with patch("manager.sentry_sdk.new_scope") as new_scope:
            new_scope.return_value.__enter__.return_value = scope
            manager._capture_hardware_error(OSError("PLC unreachable"), "connect_failed")
        dumped = repr(scope.set_context.call_args_list)
        assert "10.0.0.2" not in dumped
        assert "COM3" not in dumped


class TestSafetyAfterReconnect:
    """재연결 safe-off는 PID가 화력을 잡고 있을 때만 — 껐다 둔 PID 객체가 남아 있어도 수동/Replay 화력을 덮지 않는다."""

    class _Pid:
        def __init__(self, state: str) -> None:
            self.state_name = state
            self.stopped: list[tuple[str, str]] = []

        async def stop(self, reason: str = "user", *, mode: str = "hold") -> None:
            self.stopped.append((reason, mode))

    async def _connected(self, manager):
        fake = FakeAdapter(readings=[make_reading(ts=time.monotonic())])
        with patch("manager.make_adapter", return_value=fake):
            await manager.connect("virtual", {})
        return fake

    async def test_pid_never_used_keeps_heater(self, manager):
        fake = await self._connected(manager)
        await manager._safety_after_reconnect()
        assert fake.control_calls == []

    async def test_pid_stopped_keeps_heater(self, manager):
        fake = await self._connected(manager)
        pid = self._Pid("off")
        manager._pid = pid
        await manager._safety_after_reconnect()
        assert fake.control_calls == []
        assert pid.stopped == []

    async def test_pid_running_is_zeroed(self, manager):
        fake = await self._connected(manager)
        pid = self._Pid("running")
        manager._pid = pid
        await manager._safety_after_reconnect()
        assert pid.stopped == [("reconnect", "zero")]
        assert fake.control_calls == [{"heater": 0.0, "fan": None, "drum": None}]

    async def test_failed_fallback_zero_reports_once_until_a_success(self, manager):
        fake = await self._connected(manager)
        manager._pid = self._Pid("running")
        manager._last_applied = {"heater": 70.0}
        failure = OSError("write failed")
        fake.control = AsyncMock(side_effect=[failure, failure, None, failure])
        scope = MagicMock()
        with (
            patch("manager.sentry_sdk.new_scope") as new_scope,
            patch("slack_notify.notify_hardware_error"),
        ):
            new_scope.return_value.__enter__.return_value = scope
            for _ in range(2):
                await manager._safety_after_reconnect()
                assert scope.capture_exception.call_count == 1
                assert manager._last_applied == {"heater": 70.0}
            await manager._safety_after_reconnect()
            assert manager._last_applied == {"heater": 0.0}
            await manager._safety_after_reconnect()
            assert scope.capture_exception.call_count == 2
        assert fake.control.call_args_list == [call(heater=0.0)] * 4
        assert manager._pid.stopped == [("reconnect", "zero")] * 4
        scope.set_tag.assert_any_call("event", "reconnect_safe_off_failed")

    async def test_failed_fallback_zero_is_still_swallowed_when_sentry_raises(self, manager):
        fake = await self._connected(manager)
        manager._pid = self._Pid("running")
        manager._last_applied = {"heater": 70.0}
        fake.control = AsyncMock(side_effect=OSError("write failed"))
        with patch("manager.sentry_sdk.new_scope", side_effect=RuntimeError("Sentry unavailable")):
            await manager._safety_after_reconnect()
        fake.control.assert_awaited_once_with(heater=0.0)
        assert manager._connected
        assert manager._last_applied == {"heater": 70.0}


# ---------------------------------------------------------------------------
# slow_sensor_read — reads that keep outlasting the poll interval
# ---------------------------------------------------------------------------


class SlowAdapter(FakeAdapter):
    def __init__(self, delay: float, extras: list[dict] | None = None):
        super().__init__(readings=[make_reading()])
        self._delay = delay
        self._extras = extras or []

    async def read(self) -> Reading:
        await asyncio.sleep(self._delay)
        reading = make_reading()
        reading.extra_readings = list(self._extras)
        return reading


class TestSlowSensorRead:
    async def _run(self, manager, monkeypatch, delay: float, reads: int):
        monkeypatch.setattr(config, "SLOW_READ_S", 0.01)
        adapter = SlowAdapter(delay, extras=[{"id": "airflow", "label": "Airflow", "unit": "%", "value": None}])
        with patch("manager.make_adapter", return_value=adapter):
            await manager.connect("virtual", {})
        # Stand in for the real capture's once-bookkeeping, without sending anything.
        def sent(_exc, event, **_):
            manager._hw_alerts_sent.add(event)

        with patch.object(manager, "_capture_hardware_error", side_effect=sent) as capture:
            for _ in range(reads):
                await manager.read_temperatures()
        return capture

    async def test_reports_once_when_most_reads_are_slow(self, manager, monkeypatch):
        capture = await self._run(manager, monkeypatch, delay=0.02, reads=config.SLOW_READ_WINDOW + 5)
        capture.assert_called_once()
        exc, event = capture.call_args.args
        assert event == "slow_sensor_read"
        assert "airflow" in str(exc)
        assert capture.call_args.kwargs == {"once": True, "unanswered_extras": "airflow"}

    async def test_fast_reads_are_not_reported(self, manager, monkeypatch):
        capture = await self._run(manager, monkeypatch, delay=0.0, reads=config.SLOW_READ_WINDOW + 5)
        capture.assert_not_called()
