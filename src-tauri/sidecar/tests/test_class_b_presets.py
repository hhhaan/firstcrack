"""Class B presets: registry entries build adapters, writes decode to the source formulas, and the
manager publishes Phidget analog feedback. Formulas are checked against the Artisan .aset and
Cropster classes named in roaster_registry.py comments."""

import asyncio
import struct
from unittest.mock import AsyncMock, MagicMock

import pytest

from adapters import WRITABLE_PROTOCOLS, make_adapter
from adapters.modbus import ModbusAdapter, _raw_command, is_modbus_write_spec
from manager import RoasterManager, _merge_connect_params
from roaster_registry import ROASTER_REGISTRY

NEW_KEYS = [
    "coffed_sr5_manual", "coffed_sr5_manual_delta", "coffed_sr15_manual_delta",
    "coffed_sr3_manual_delta_ebm", "coffed_sr3_manual_delta_honeywell",
    "coffed_sr5_manual_delta_ebm", "coffed_sr5_manual_delta_honeywell",
    "atilla_gold_plus_ii_control", "nor_a_series",
    "sweet_coffee_gemma_2ind", "sweet_coffee_gemma_6_8ind", "sweet_coffee_gemma_26_30ind",
    "mill_city_phidget_delta_back", "mill_city_phidget_shihlin_back",
    "mill_city_phidget_delta_right_c", "mill_city_phidget_delta_right_f",
    "hive_data_dome", "prisma_plc",
]
CHANGED_KEYS = ["besca_bsc_automatic", "primo_xr", "sivetz_srm", "cms_1", "cms_6_30", "dutch_master_dmr5a"]


def _params(key):
    return ROASTER_REGISTRY[key]["default_params"]


def _raw(key, role, value):
    spec = _params(key)["write_map"][role]
    return _raw_command(role, spec, value, spec.get("multiplier", 1))


@pytest.mark.parametrize("key", NEW_KEYS + CHANGED_KEYS)
def test_preset_builds_an_adapter_and_every_write_is_addressable(key):
    preset = ROASTER_REGISTRY[key]
    params = {**preset["default_params"], "comport": "/dev/ttyUSB0"} if "comport" in preset["default_params"] else preset["default_params"]
    make_adapter(preset["protocol"], params)
    write_map = preset["default_params"].get("write_map") or {}
    assert sorted(write_map) == sorted(preset["capabilities"])
    if write_map:
        assert preset["protocol"] in WRITABLE_PROTOCOLS
    if preset["protocol"] == "modbus":
        assert all(is_modbus_write_spec(spec) for spec in write_map.values())


@pytest.mark.parametrize(
    "key,role,value,raw",
    [
        ("coffed_sr5_manual", "fan", 100, 4800),  # 21·v + 2700
        ("coffed_sr5_manual", "heater", 37, 3700),  # 100·v, unit 2 reg 53
        ("coffed_sr15_manual_delta", "fan", 50, 3850),  # 23·v + 2700
        ("coffed_sr3_manual_delta_ebm", "heater", 0, 2000),  # EBM burner: 80·v + 2000
        ("coffed_sr3_manual_delta_ebm", "drum", 10, 3938),  # 31.8·v + 3620
        ("coffed_sr5_manual_delta_ebm", "drum", 50, 5400),  # 32·v + 3800
        ("nor_a_series", "heater", 0, 34),  # clamped to step 1: 1.5·1 + 32 → round(33.5)
        ("nor_a_series", "heater", 10, 47),
        ("besca_bsc_automatic", "heater", 100, 4500),  # 45·v
        ("besca_bsc_automatic", "drum", 50, 300),  # 4·v + 100
        ("sweet_coffee_gemma_2ind", "heater", 55.5, 555),  # INT32 ×10
        ("sweet_coffee_gemma_6_8ind", "drum", 40, -400),  # INT32 ×−10
        ("sweet_coffee_gemma_26_30ind", "fan", 12, 120),
    ],
)
def test_write_formulas_match_sources(key, role, value, raw):
    assert _raw(key, role, value) == raw


def test_gemma_writes_int32_to_the_setpoint_registers():
    two = _params("sweet_coffee_gemma_2ind")
    assert {r: (s["register"], s["int32"], s["unit_id"]) for r, s in two["write_map"].items()} == {
        "heater": (2064, True, 255), "fan": (2060, True, 255), "drum": (2044, True, 255)}
    big = _params("sweet_coffee_gemma_26_30ind")
    assert {r: s["register"] for r, s in big["write_map"].items()} == {"heater": 3000, "fan": 3004, "drum": 3006}
    assert (big["modbus_registers"]["BT"]["register"], big["modbus_registers"]["ET"]["register"]) == (5004, 5000)


def test_atilla_control_uses_fc16_single_writes():
    write_map = _params("atilla_gold_plus_ii_control")["write_map"]
    assert {r: (s["register"], s.get("fc16_single")) for r, s in write_map.items()} == {
        "heater": (2220, True), "fan": (2260, True), "drum": (2240, True)}


def test_mill_city_phidget_modbus_channel_layout():
    back = _params("mill_city_phidget_delta_back")
    assert (back["channel_bt"], back["channel_et"], back["channel_it"]) == (0, 1, 2)
    assert "BT" not in back["modbus_registers"] and "ET" not in back["modbus_registers"]
    assert _params("mill_city_phidget_shihlin_back")["modbus_registers"]["fan"]["register"] == 4099
    right = _params("mill_city_phidget_delta_right_f")
    assert right["channel_et"] is None and "channel_it" not in right
    assert right["modbus_registers"]["ET"] == {**right["modbus_registers"]["ET"], "register": 18176, "unit_id": 5, "mode": "F"}
    for key in ("mill_city_phidget_delta_back", "mill_city_phidget_delta_right_c"):
        assert ROASTER_REGISTRY[key]["protocol"] not in WRITABLE_PROTOCOLS


def test_prisma_plc_ws_path_scales_and_nodes():
    params = _params("prisma_plc")
    assert (params["port"], params["ws_path"], params["channel_scales"]) == (8080, "", {"BT": 0.1, "ET": 0.1})
    assert {r: s["node"] for r, s in params["write_map"].items()} == {"fan": "aire", "drum": "tambor", "heater": "quemador"}


def test_primo_detects_the_unit_bit_and_others_keep_their_feedback():
    assert _params("primo_xr")["temperature_unit_bit"] == {"func": 2, "register": 2065, "unit_id": 1, "fahrenheit_when": 0}
    assert _params("sivetz_srm")["modbus_registers"]["fan"]["multiplier"] == 70
    assert _params("cms_6_30")["modbus_registers"]["burner"]["multiplier"] == 0.5
    assert "multiplier" not in _params("cms_1")["modbus_registers"]["burner"]
    burner_sp = _params("dutch_master_dmr5a")["modbus_registers"]["burner_sp"]
    assert (burner_sp["register"], burner_sp["multiplier"], burner_sp["raw_offset"]) == (32792, 1.25, -25)


def test_hive_data_dome_is_a_single_input_1051():
    assert _params("hive_data_dome") == {"device_type": "1051", "channel_bt": 0, "channel_et": None, "serial_number": None}


# ---------------------------------------------------------------------------
# Manager: analog feedback and template copy
# ---------------------------------------------------------------------------

ANALOG = [
    {"role": "fan", "kind": "pressure_pa", "channel": 0},
    {"role": "heater", "kind": "current_4_20", "channel": 1},
    {"id": "aux", "kind": "pressure_percent", "channel": 2},
]


def test_phidget_analog_roles_publish_feedback_units():
    manager = RoasterManager()
    manager._protocol = "phidget"
    manager._merged_params = {"analog_channels": ANALOG}
    assert manager.read_units() == {"fan": "Pa", "heater": "%"}
    manager._merged_params = {}
    assert manager.read_units() == {}


def test_phidget_modbus_merges_analog_roles_and_modbus_wins():
    manager = RoasterManager()
    manager._protocol = "phidget_modbus"
    manager._merged_params = {
        "analog_channels": ANALOG,
        "modbus_registers": {"fan": {"register": 8451, "unit_id": 6, "div": 2, "unit": "Hz"}},
    }
    assert manager.read_units() == {"fan": "Hz", "heater": "%"}


def test_override_copies_int32_and_scaling_from_the_bt_template():
    bt = {"register": 5000, "func": 3, "unit_id": 255, "int32": True, "signed": True, "div": 1,
          "multiplier": -1, "raw_offset": 5, "mode": "C"}
    merged = _merge_connect_params({"modbus_registers": {"BT": bt}}, {"et_register": 5004})
    assert merged["modbus_registers"]["ET"] == {**bt, "register": 5004, "float": False}


def test_control_role_override_reads_without_temperature_conversion():
    # A heater/fan/drum address takes BT's decode but is a percent, not a °F temperature.
    merged = _merge_connect_params(_params("diedrich_cr"), {"drum_register": 20})
    assert merged["modbus_registers"]["drum"]["mode"] == ""
    assert merged["modbus_registers"]["drum"]["float"] is True
    merged = _merge_connect_params(_params("diedrich_cr"), {"et_register": 20})
    assert merged["modbus_registers"]["ET"]["mode"] == _params("diedrich_cr")["modbus_registers"]["BT"]["mode"]


def _read_override(key, params, role, registers, *, device_fahrenheit=False):
    merged = _merge_connect_params(_params(key), params)
    adapter = ModbusAdapter(**merged)
    response = MagicMock()
    response.isError.return_value = False
    response.registers = registers
    adapter._client = MagicMock()
    adapter._client.connected = True
    adapter._client.read_holding_registers = AsyncMock(return_value=response)
    adapter._device_fahrenheit = device_fahrenheit
    return asyncio.run(adapter._read_channel(merged["modbus_registers"][role]))


def test_control_role_override_decodes_percent_as_is():
    hi, lo = struct.unpack(">HH", struct.pack(">f", 60.0))
    assert _read_override("diedrich_cr", {"drum_register": 20}, "drum", [lo, hi]) == 60.0
    fan = [_read_override("primo_xr", {"fan_register": 4120}, "fan", [500], device_fahrenheit=f) for f in (False, True)]
    assert fan == [50.0, 50.0]
