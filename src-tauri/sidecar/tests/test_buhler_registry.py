"""Bühler S7 presets: pinned connection params and read-channel map.

Asserts the shipped ROASTER_REGISTRY entries keep the S7 addresses for the
BT, ET, fan (air) and drum roles. The expected table is maintained here; it
changes only when a preset's PLC address map is deliberately corrected.
"""

from __future__ import annotations

import pytest

from roaster_registry import ROASTER_REGISTRY

S7_DEFAULT_CONNECTION = {"host": "192.168.1.10", "port": 102, "rack": 0, "slot": 1}

# registry key → role → (db, offset); every role reads area 6 (DB) as a float.
EXPECTED_ROLES: dict[str, dict[str, tuple[int, int]]] = {
    "buhler_rm20_simatic": {"BT": (1604, 16), "ET": (1604, 12), "fan": (1604, 24), "drum": (1604, 8)},
    "buhler_rm20_simatic_legacy": {"BT": (1604, 16), "ET": (1604, 12), "fan": (1604, 24), "drum": (1604, 8)},
    "buhler_rm20_playone": {"BT": (1606, 244), "ET": (1606, 240), "fan": (1606, 232), "drum": (1606, 228)},
    "buhler_rm60_240": {"BT": (84, 8), "ET": (84, 100), "fan": (84, 20), "drum": (84, 0)},
}
S7_AREA_DB = 6
S7_TYPE_FLOAT = 1


def _role_map(channels: list[dict]) -> dict[str, dict]:
    return {c["role"]: c for c in channels}


@pytest.mark.parametrize("key", list(EXPECTED_ROLES))
def test_buhler_registry_channel_map(key: str) -> None:
    entry = ROASTER_REGISTRY[key]
    params = entry["default_params"]
    roles = _role_map(params["channels"])

    assert entry["protocol"] == "s7"
    assert entry["capabilities"] == []
    for field, value in S7_DEFAULT_CONNECTION.items():
        assert params[field] == value, f"{key}.{field}"

    for role, (db, offset) in EXPECTED_ROLES[key].items():
        assert role in roles, f"{key}: missing role {role}"
        ch = roles[role]
        assert ch["db"] == db, f"{key}.{role}.db"
        assert ch["offset"] == offset, f"{key}.{role}.offset"
        assert ch["area"] == S7_AREA_DB, f"{key}.{role}.area"
        assert ch["type"] == S7_TYPE_FLOAT, f"{key}.{role}.type"
        assert ch.get("div", 0) == 0, f"{key}.{role}.div"


def test_buhler_air_drum_not_swapped_simatic() -> None:
    """Guard: air (fan) at offset 24, drum at offset 8 on RM20 Simatic (regression for swap)."""
    roles = _role_map(ROASTER_REGISTRY["buhler_rm20_simatic"]["default_params"]["channels"])
    assert roles["fan"]["offset"] == 24
    assert roles["drum"]["offset"] == 8


def test_all_buhler_keys_present() -> None:
    for key in EXPECTED_ROLES:
        assert key in ROASTER_REGISTRY
        assert ROASTER_REGISTRY[key]["brand"] == "Bühler"


@pytest.mark.parametrize("key,cell", [
    ("buhler_rm20_simatic", (1604, 16)),
    ("buhler_rm20_simatic_legacy", (1604, 16)),
    ("buhler_rm20_playone", (1606, 244)),
    ("buhler_rm60_240", (84, 8)),
])
def test_saved_setpoint_address_moves_to_the_measured_bean_temperature(key: str, cell: tuple[int, int]) -> None:
    from manager import _merge_connect_params

    defaults = ROASTER_REGISTRY[key]["default_params"]
    old = defaults["superseded_bt"]

    def bt(params: dict) -> tuple[int, int]:
        ch = _role_map(_merge_connect_params(defaults, params)["channels"])["BT"]
        return ch["db"], ch["offset"]

    assert bt({}) == cell
    assert bt({"bt_db": old["db"], "bt_offset": old["offset"]}) == cell
    assert bt({"bt_db": 77, "bt_offset": 4}) == (77, 4)
