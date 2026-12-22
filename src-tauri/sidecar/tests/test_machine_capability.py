"""machine_capability — RoasterManager 없이 (protocol, roaster_key, params)만으로 판정한다."""

import pytest

import machine_capability as cap
from manager import _merge_connect_params
from roaster_registry import ROASTER_REGISTRY

_PCT = {"min": 0, "max": 100, "unit": "%"}


def _registry(key: str) -> tuple[str, dict]:
    reg = ROASTER_REGISTRY[key]
    return reg["protocol"], _merge_connect_params(reg["default_params"], {})


# ── read channels / units ──────────────────────────────────────────────────


@pytest.mark.parametrize(
    ("protocol", "key", "params", "expected"),
    [
        ("kaleido", "k", {}, {"heater": {"unit": "%"}, "fan": {"unit": "%"}, "drum": {"unit": "%"}}),
        (
            "probat_ws", "p",
            {"channel_nodes": {"heater": "ns=1;s=H", "fan": "", "drum": 3, "BT": "ns=1;s=BT"}},
            {"heater": {"node": "ns=1;s=H"}},
        ),
        ("virtual", "virtual", {"write_map": {"heater": _PCT, "fan": "bad"}}, {"heater": _PCT}),
        ("virtual", "virtual_readonly", {"write_map": {"heater": _PCT}}, {}),
        (
            "phidget", "ph",
            {"analog_channels": [{"role": "fan", "kind": "pressure_pa"}, {"role": "BT"}, "junk"]},
            {"fan": {"kind": "pressure_pa", "unit": "Pa"}},
        ),
        (
            "modbus", "m",
            {"modbus_registers": {"BT": {"register": 1}, "heater": {"register": 5}, "fan": {"func": 3}}},
            {"heater": {"register": 5}},
        ),
        (
            "phidget_modbus", "pm",
            {
                "analog_channels": [{"role": "drum", "kind": "voltage"}],
                "modbus_registers": {"heater": {"register": 7}},
            },
            {"drum": {"kind": "voltage", "unit": "%"}, "heater": {"register": 7}},
        ),
        (
            "s7", "s",
            {"channels": [{"role": "heater", "db": 2, "offset": 48}, {"role": "fan", "db": 2}, "x"]},
            {"heater": {"role": "heater", "db": 2, "offset": 48}},
        ),
        ("center301", "c", {"write_map": {"heater": _PCT}}, {}),
    ],
)
def test_read_channels(protocol, key, params, expected):
    assert cap.read_channels(protocol, key, params) == expected


def test_read_units_keeps_known_units_and_blanks_others():
    params = {"modbus_registers": {"heater": {"register": 1, "unit": "%"}, "fan": {"register": 2, "unit": "bar"}}}
    assert cap.read_units("modbus", "m", params) == {"heater": "%", "fan": ""}


# ── write limits / writable ────────────────────────────────────────────────


def test_probat_ws_write_limits_need_node():
    params = {"write_map": {"heater": {**_PCT, "node": "ns=1;s=H"}, "fan": _PCT, "drum": {"node": ""}}}
    assert cap.write_limits("probat_ws", params) == {"heater": {**_PCT, "node": "ns=1;s=H"}}


def test_modbus_write_limits_drop_min_max_only_specs():
    assert cap.write_limits("modbus", {"write_map": {"heater": _PCT}}) == {}
    assert cap.control_writable("modbus", "m", {"write_map": {"heater": _PCT}}) is False


@pytest.mark.parametrize(
    ("protocol", "key", "params", "writable"),
    [
        ("s7", "s", {"write_map": {"heater": {"db": 2, "offset": 14}}}, True),
        ("s7", "s", {}, False),
        ("virtual", "virtual", {"write_map": {"heater": _PCT}}, True),
        ("virtual", "virtual_readonly", {"write_map": {"heater": _PCT}}, False),
        ("kaleido", "k", {"write_map": {"heater": _PCT}}, False),
        ("phidget", "ph", {"write_map": {"heater": _PCT}}, False),
    ],
)
def test_control_writable(protocol, key, params, writable):
    assert cap.control_writable(protocol, key, params) is writable


def test_protocol_writable_does_not_special_case_virtual_readonly():
    assert cap.protocol_writable("virtual") is True
    assert cap.protocol_writable("kaleido") is False


@pytest.mark.parametrize("key", ["giesen_w45a_w60a", "giesen_w30a_pro", "giesen_w30a"])
def test_registry_giesen_s7_is_writable(key):
    protocol, params = _registry(key)
    assert protocol == "s7"
    assert cap.control_writable(protocol, key, params) is True


# ── published control samples ──────────────────────────────────────────────


def test_publishes_control():
    full = {"write_map": {"heater": _PCT}}
    assert cap.publishes_control("virtual", "virtual_readonly", full, "heater") is False
    assert cap.publishes_control("virtual", "virtual", full, "heater") is True
    assert cap.publishes_control("virtual", "virtual", full, "fan") is False
    assert cap.publishes_control("s7", "giesen_w30a", {}, "fan") is True


# ── door / cooling / stirrer ───────────────────────────────────────────────

_DOOR_ACTIONS = ("read", "fill_open", "fill_close", "discharge_open", "discharge_close")
_BIT_ACTIONS = ("cooling_on", "cooling_off", "stirrer_on", "stirrer_off")


@pytest.mark.parametrize("key", ["giesen_w45a_w60a", "giesen_w30a_pro"])
@pytest.mark.parametrize("action", _DOOR_ACTIONS + _BIT_ACTIONS)
def test_door_roasters_accept_every_action_without_bit_only(key, action):
    assert cap.door_action_support("s7", key, action) == (True, False)


@pytest.mark.parametrize("key", ["virtual", "virtual_giesen_w45a_w60a"])
@pytest.mark.parametrize("action", _DOOR_ACTIONS + _BIT_ACTIONS)
def test_virtual_simulator_accepts_every_action(key, action):
    assert cap.door_action_support("virtual", key, action) == (True, False)


@pytest.mark.parametrize("action", _BIT_ACTIONS)
def test_w30a_cooling_bits_only(action):
    assert cap.door_action_support("s7", "giesen_w30a", action) == (True, True)


@pytest.mark.parametrize("key", ["virtual_giesen_w1", "virtual_giesen_standard"])
def test_classic_giesen_virtual_takes_cooling_bits_and_no_doors(key):
    for action in _BIT_ACTIONS:
        assert cap.door_action_support("virtual", key, action) == (True, False)
    for action in _DOOR_ACTIONS:
        assert cap.door_action_support("virtual", key, action) == (False, False)


@pytest.mark.parametrize("action", _DOOR_ACTIONS)
def test_w30a_rejects_door_commands(action):
    assert cap.door_action_support("s7", "giesen_w30a", action) == (False, False)


@pytest.mark.parametrize(
    ("protocol", "key"),
    [
        ("virtual", "virtual_readonly"),
        ("modbus", "giesen_w45a_w60a"),
        ("modbus", "giesen_w30a"),
        ("s7", "giesen_sample"),
    ],
)
@pytest.mark.parametrize("action", _DOOR_ACTIONS + _BIT_ACTIONS)
def test_no_door_or_cooling_support(protocol, key, action):
    assert cap.door_action_support(protocol, key, action) == (False, False)


def test_every_preset_takes_exactly_the_door_and_cooling_actions_listed_here():
    """A preset copied from another must not pick up its doors. Adding a machine here needs a source for its commands."""
    doors = {"giesen_w45a_w60a", "giesen_w30a_pro", "virtual", "virtual_giesen_w45a_w60a"}
    bits = {"giesen_w1", "giesen_standard", "giesen_w15a", "giesen_w15e", "giesen_w30a"}
    virtual_bits = {"virtual_giesen_w1", "virtual_giesen_standard"}
    for key, preset in ROASTER_REGISTRY.items():
        for action in _DOOR_ACTIONS + _BIT_ACTIONS:
            bit = action in _BIT_ACTIONS
            expected = (key in doors or (bit and key in bits | virtual_bits), bit and key in bits)
            assert cap.door_action_support(preset["protocol"], key, action) == expected, (key, action)


def test_only_a_preset_with_the_auto_status_channel_declares_the_auto_bit():
    for key, preset in ROASTER_REGISTRY.items():
        params = preset["default_params"].get("device_params", preset["default_params"])
        assert preset.get("auto_bit", False) == ("auto_status" in params.get("modbus_registers", {})), key
