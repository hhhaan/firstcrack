"""가상 머신은 BBP 뒤에 Charge 하락을 이어 재생한다. 자동 Charge가 그 하락을 본다."""

import pytest

import machine_capability
from adapters.virtual import VirtualMachineAdapter, _BBP_END, _BBP_PROFILE, _ROAST_PROFILE
from manager import RoasterManager
from control_guard import ControlUnavailable
from roaster_registry import ROASTER_REGISTRY


def test_bbp_meets_charge_without_including_the_roast():
    assert _BBP_PROFILE["timex"][-1] > 300
    assert _BBP_PROFILE["bt"][0] == pytest.approx(200.9)
    assert _BBP_PROFILE["bt"][-1] == pytest.approx(_ROAST_PROFILE["bt"][0], abs=1)
    assert min(_ROAST_PROFILE["bt"]) < 120
    assert _ROAST_PROFILE["bt"][-1] > 190


def test_preheat_plays_the_charge_drop_after_bbp(monkeypatch):
    monkeypatch.setattr("adapters.virtual.random.random", lambda: 0.5)
    now = {"t": 5_000.0}
    monkeypatch.setattr("adapters.virtual.time.monotonic", lambda: now["t"])

    adapter = VirtualMachineAdapter()
    adapter._connected = True
    adapter._connect_time = now["t"]

    at_bbp = adapter._read_preheat()
    assert at_bbp.bt == pytest.approx(200.9, abs=0.05)
    assert at_bbp.et == pytest.approx(247.1, abs=0.05)

    now["t"] += _BBP_END + 60
    into_crash = adapter._read_preheat()
    assert into_crash.bt == pytest.approx(118.1, abs=0.3)


def test_roasting_plays_absolute_recorded_temperatures(monkeypatch):
    monkeypatch.setattr("adapters.virtual.random.random", lambda: 0.5)
    now = {"t": 5_000.0}
    monkeypatch.setattr("adapters.virtual.time.monotonic", lambda: now["t"])

    adapter = VirtualMachineAdapter()
    adapter._connected = True
    adapter._roasting = True
    adapter._roast_start_time = now["t"]

    at_charge = adapter._read_roasting()
    assert at_charge.bt == pytest.approx(217.6, abs=0.05)
    assert at_charge.et == pytest.approx(255.3, abs=0.05)
    assert at_charge.heater == 60.0

    now["t"] += 60
    falling = adapter._read_roasting()
    assert falling.bt == pytest.approx(118.1, abs=0.3)

    now["t"] += 10_000
    at_end = adapter._read_roasting()
    assert at_end.bt == pytest.approx(_ROAST_PROFILE["bt"][-1], abs=0.05)


@pytest.mark.asyncio
async def test_readonly_virtual_publishes_temperatures_without_controls():
    """우클릭 화력 기록을 가상 곡선 위에서 보려면 제어 샘플이 없어야 한다."""
    manager = RoasterManager()
    await manager.connect("virtual_readonly", {})
    sample = await manager.read_temperatures()
    assert sample["bt"] > 0
    assert sample["heater"] is None
    assert sample["fan"] is None
    assert sample["drum"] is None
    control = manager.status()["control"]
    assert control["writable"] is False
    assert set(control["limits"]) == {"heater", "fan", "drum"}
    with pytest.raises(ControlUnavailable):
        await manager.control(heater=50)
    assert manager.last_applied() == {}

    writable = RoasterManager()
    await writable.connect("virtual", {})
    commanded = await writable.read_temperatures()
    assert commanded["heater"] == 60
    assert writable.status()["control"]["writable"] is True


@pytest.mark.parametrize("key", sorted(k for k in ROASTER_REGISTRY if k != "virtual_readonly"))
def test_control_gate_matches_status_predicate_for_every_other_preset(key):
    """control()가 control_writable로 바뀌어도 실제 기종의 쓰기 가능 여부는 그대로다."""
    reg = ROASTER_REGISTRY[key]
    protocol, params = reg["protocol"], reg["default_params"]
    old_gate = machine_capability.protocol_writable(protocol) and bool(machine_capability.write_limits(protocol, params))
    assert machine_capability.control_writable(protocol, key, params) == old_gate


@pytest.mark.asyncio
async def test_heater_command_does_not_move_bean_temperature(monkeypatch):
    monkeypatch.setattr("adapters.virtual.random.random", lambda: 0.5)
    now = {"t": 5_000.0}
    monkeypatch.setattr("adapters.virtual.time.monotonic", lambda: now["t"])

    adapter = VirtualMachineAdapter()
    await adapter.connect()
    await adapter.start_roast()
    before = await adapter.read()
    await adapter.control(heater=100)
    after = await adapter.read()

    assert after.heater == 100
    assert after.bt == before.bt


@pytest.mark.asyncio
async def test_charge_during_the_drop_does_not_restart_it(monkeypatch):
    monkeypatch.setattr("adapters.virtual.random.random", lambda: 0.5)
    now = {"t": 8_000.0}
    monkeypatch.setattr("adapters.virtual.time.monotonic", lambda: now["t"])

    adapter = VirtualMachineAdapter()
    await adapter.connect()
    now["t"] += _BBP_END + 60
    before = await adapter.read()
    await adapter.start_roast()
    after = await adapter.read()

    assert before.bt == pytest.approx(118.1, abs=0.3)
    assert after.bt == before.bt


@pytest.mark.asyncio
@pytest.mark.parametrize(
    ("key", "source"),
    [("virtual_giesen_w1", "giesen_w1"), ("virtual_giesen_w45a_w60a", "giesen_w45a_w60a")],
)
async def test_giesen_virtual_uses_source_limits(key: str, source: str):
    spec = ROASTER_REGISTRY[key]["default_params"]["write_map"]
    live = ROASTER_REGISTRY[source]["default_params"]["write_map"]
    for role in ("heater", "fan", "drum"):
        assert spec[role] == {field: live[role][field] for field in ("min", "max", "unit")}
        assert "db" not in spec[role]

    manager = RoasterManager()
    await manager.connect(key, {})
    assert manager.read_units() == {"heater": "%", "fan": "Pa", "drum": "Hz"}
    assert manager.status()["control"]["limits"]["fan"] == spec["fan"]
    assert manager.status()["control"]["limits"]["drum"]["unit"] == "Hz"
    sample = await manager.read_temperatures()
    assert spec["fan"]["min"] <= sample["fan"] <= spec["fan"]["max"]
    assert spec["drum"]["min"] <= sample["drum"] <= spec["drum"]["max"]
    assert manager.read_units() != RoasterManager().read_units()


@pytest.mark.asyncio
async def test_giesen_w6a_virtual_matches_the_real_key():
    """The stand-in writes and reads what the real W6A key does: heat, airflow Pa, drum Hz."""
    key = "virtual_giesen_standard"
    manager = RoasterManager()
    await manager.connect(key, {})
    live = RoasterManager()
    live._protocol, live._roaster_key = "s7", "giesen_standard"
    live._merged_params = ROASTER_REGISTRY["giesen_standard"]["default_params"]
    assert manager.read_units() == live.read_units()
    real_writes = live._merged_params["write_map"]
    assert manager.status()["control"]["limits"] == {
        role: {k: spec[k] for k in ("min", "max", "unit")} for role, spec in real_writes.items()
    }
    sample = await manager.read_temperatures()
    assert sample["fan"] is not None and sample["drum"] is not None
    # Same readout strip as the real key: every extra channel, in order, with a value.
    extras = [c for c in live._merged_params["channels"] if c["role"] not in {"BT", "ET", "heater", "fan", "drum"}]
    assert [(r["id"], r["label"], r["unit"], bool(r.get("record_only"))) for r in sample["extra_readings"]] == [
        (c["role"], c["label"], c["unit"], bool(c.get("record_only"))) for c in extras
    ]
    assert all(r["value"] is not None for r in sample["extra_readings"])

