"""Imported BT/ET corrections on top of a preset's own channels."""

import pytest

from manager import _merge_connect_params
from roaster_registry import ROASTER_REGISTRY


def _s7(params, role):
    return next(c for c in params["channels"] if c["role"] == role)


def test_s7_calibration_keeps_the_preset_addresses_and_control():
    defaults = ROASTER_REGISTRY["giesen_w1"]["default_params"]
    merged = _merge_connect_params(
        defaults, {"host": "10.0.0.7", "bt_calibration": {"compensation": 1.5, "preserve_precision": True}}
    )
    assert _s7(merged, "BT") == {**_s7(defaults, "BT"), "compensation": 1.5, "preserve_precision": True}
    assert _s7(merged, "ET") == _s7(defaults, "ET")
    assert merged.get("write_map") == defaults.get("write_map")
    assert "bt_calibration" not in merged
    assert "compensation" not in _s7(defaults, "BT")


def test_modbus_calibration_applies_after_an_address_override():
    defaults = ROASTER_REGISTRY["trinitas_t7"]["default_params"]
    merged = _merge_connect_params(defaults, {"et_register": 9, "et_calibration": {"compensation": -2}})
    expected = {**defaults["modbus_registers"]["ET"], "register": 9, "compensation": -2}
    assert merged["modbus_registers"]["ET"] == expected


@pytest.mark.parametrize("calibration", [None, [], {"db": 9}, {"compensation": 1, "register": 3}])
def test_calibration_cannot_change_an_address(calibration):
    with pytest.raises(ValueError, match="calibration"):
        _merge_connect_params(ROASTER_REGISTRY["giesen_w1"]["default_params"], {"bt_calibration": calibration})


def test_calibration_needs_a_preset_channel():
    with pytest.raises(ValueError, match="not available"):
        _merge_connect_params({"host": "x"}, {"bt_calibration": {"compensation": 1}})
