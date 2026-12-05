"""Artisan 대조(2026-08-23)에서 잡힌 role 오배정 회귀 가드.

출처: artisan/src/includes/Machines/{Giesen,Probat,Loring}/*.aset
채널 순서 규약: idx0=BT, idx1=ET (comm.py), extraname1 ↔ 짝수 인덱스 (canvas.py).
"""

from roaster_registry import ROASTER_REGISTRY

GIESEN_DB2_KEYS = [
    "giesen_w1",
    "giesen_standard",
    "giesen_w15e",
    "giesen_w30a_pro",
    "giesen_w140a_v2",
    "giesen_wxa",
    "giesen_wxa_plus",
]


def _roles(key: str) -> dict[str, dict]:
    return {c["role"]: c for c in ROASTER_REGISTRY[key]["default_params"]["channels"]}


def test_giesen_temperature_setpoint_is_never_mislabeled_as_feedback() -> None:
    """DB2.10 may be read as temperature SP, never as fan/drum/heat feedback."""
    for key in GIESEN_DB2_KEYS:
        for ch in ROASTER_REGISTRY[key]["default_params"]["channels"]:
            if (ch["db"], ch["offset"]) == (2, 10):
                assert ch["role"] == "temperature_setpoint", f"{key}:{ch['role']}"
                assert ch["unit"] == "°C"


def test_probat_gug_gauges_are_int_cells_not_temperatures() -> None:
    """G_UG.aset: heater=Burner{3}=100/28, drum={1}=100/22, fan=Air{0}=100/30 (INT).

    회귀 이력: heater가 db100/0(IT, REAL °C)을 읽어 온도가 %게이지에 표시됐다.
    """
    roles = _roles("probat_gug_s7")
    assert (roles["heater"]["db"], roles["heater"]["offset"], roles["heater"]["type"]) == (100, 28, 0)
    assert (roles["fan"]["db"], roles["fan"]["offset"], roles["fan"]["type"]) == (100, 30, 0)
    assert (roles["drum"]["db"], roles["drum"]["offset"], roles["drum"]["type"]) == (100, 22, 0)


def test_probat_gug_control_gauges_are_int_cells_not_temperatures() -> None:
    """명령 셀(200/80, 200/64)이 아니라 실측 셀 200/82, 200/66을 읽는다. drum={1}=200/72 (INT)."""
    roles = _roles("probat_gug_control_s7")
    assert (roles["heater"]["db"], roles["heater"]["offset"], roles["heater"]["type"]) == (200, 82, 0)
    assert (roles["fan"]["db"], roles["fan"]["offset"], roles["fan"]["type"]) == (200, 66, 0)
    assert (roles["drum"]["db"], roles["drum"]["offset"], roles["drum"]["type"]) == (200, 72, 0)


_FACTORY_MODBUS = (
    "imf_rm",
    "imf_rm_auto",
    "imf_rm_control",
    "imf_rm_legacy",
    "petroncini_asem",
    "neuhaus_neoroast",
    "neuhaus_rfb",
)
_FACTORY_S7 = (
    "petroncini_maestro",
    "petroncini_traditional",
    "petroncini_maestro_i06",
)


def test_factory_lines_without_artisan_sliders_stay_read_only() -> None:
    """슬라이더 명령이 없는 aset은 쓰기 맵을 만들지 않는다."""
    writable = {"imf_rm_auto", "imf_rm_control"}
    for key in (*_FACTORY_MODBUS, *_FACTORY_S7):
        if key in writable:
            continue
        entry = ROASTER_REGISTRY[key]
        assert entry["capabilities"] == [], key
        assert "write_map" not in entry["default_params"], key


def test_imf_control_writes_inlet_setpoint_and_air() -> None:
    """RM_auto/RM_control: 화력=IT SV reg 24 °C, 에어=Air reg 42 %, 드럼=reg 32 %."""
    for key in ("imf_rm_auto", "imf_rm_control"):
        entry = ROASTER_REGISTRY[key]
        assert entry["capabilities"] == ["heater", "fan", "drum"]
        write = entry["default_params"]["write_map"]
        assert {k: v for k, v in write["heater"].items() if k != "requires_bit"} == {
            "register": 24, "unit_id": 1, "float": True, "min": 0, "max": 550, "unit": "C",
        }
        assert write["fan"]["register"] == 42
        assert (write["fan"]["min"], write["fan"]["max"], write["fan"]["unit"]) == (50, 100, "%")
        assert (write["drum"]["register"], write["drum"]["min"], write["drum"]["max"]) == (32, 50, 100)
        assert entry["default_params"]["modbus_registers"]["heater"]["register"] == 24


def test_imf_rm_float_inputs() -> None:
    """RM.aset: input1=10 BT, input2=12 ET, float, wordorderLittle=false."""
    params = ROASTER_REGISTRY["imf_rm"]["default_params"]
    assert params["host"] == "192.168.2.32"
    assert params["word_order"] == "big"
    assert params["modbus_registers"]["BT"]["register"] == 10
    assert params["modbus_registers"]["ET"]["register"] == 12
    assert params["modbus_registers"]["BT"]["float"] is True


def test_imf_control_air_and_drum() -> None:
    """RM_auto/RM_control: Air/Drum read the actual cells 40/30; 42/32 are the setpoints we write."""
    for key in ("imf_rm_auto", "imf_rm_control"):
        regs = ROASTER_REGISTRY[key]["default_params"]["modbus_registers"]
        assert regs["BT"]["register"] == 10
        assert regs["fan"] == {
            "register": 40, "func": 3, "unit_id": 1, "float": True, "div": 0, "mode": "", "unit": "%",
        }
        assert regs["drum"]["register"] == 30
        assert regs["drum"]["unit"] == "%"


def test_imf_legacy_is_int_holding() -> None:
    """RM_legacy.aset: input1=0, input2=1, not float."""
    regs = ROASTER_REGISTRY["imf_rm_legacy"]["default_params"]["modbus_registers"]
    assert regs["BT"]["register"] == 0
    assert regs["ET"]["register"] == 1
    assert regs["BT"]["float"] is False
    assert "word_order" not in ROASTER_REGISTRY["imf_rm_legacy"]["default_params"]


def test_petroncini_asem_float_holding() -> None:
    """TT_ASEM.aset: input1=10408 BT, input2=10404 ET, wordorderLittle=true."""
    params = ROASTER_REGISTRY["petroncini_asem"]["default_params"]
    assert params["host"] == "192.168.5.11"
    assert params["word_order"] == "little"
    regs = params["modbus_registers"]
    assert regs["BT"]["register"] == 10408
    assert regs["ET"]["register"] == 10404
    assert regs["BT"]["float"] is True


def test_yoshan_float_holding() -> None:
    """Yoshan/*.aset: input1=BT, input2=ET, float, code 3, unit 1."""
    expected = {
        "yoshan_ys": ("tcp", "little", "N", 1, 3),
        "yoshan_br_by_dy": ("rtu", "big", "N", 0, 2),
        "yoshan_x": ("rtu", "little", "O", 4, 6),
    }
    for key, (mode, word_order, parity, bt, et) in expected.items():
        params = ROASTER_REGISTRY[key]["default_params"]
        regs = params["modbus_registers"]
        assert (params["mode"], params["word_order"], params["parity"]) == (mode, word_order, parity)
        assert (regs["BT"]["register"], regs["ET"]["register"]) == (bt, et)
        for spec in regs.values():
            assert (spec["float"], spec["func"], spec["unit_id"], spec["div"], spec["mode"]) == (True, 3, 1, 0, "C")
        if mode == "rtu":
            assert (params["baudrate"], params["comport"]) == (9600, "")
        # 화력은 YS 슬라이더의 21번뿐. 11·7(드럼)을 화력으로 옮기면 안 된다.
        assert set(regs) == {"BT", "ET"}
        if key != "yoshan_ys":
            assert "write_map" not in params
    ys = ROASTER_REGISTRY["yoshan_ys"]["default_params"]
    assert ys["host"] == "192.168.0.20"
    assert ys["write_map"] == {
        "heater": {"register": 21, "unit_id": 1, "single": True, "min": 0, "max": 100, "unit": "%"}
    }


def test_coffeetool_r_float_map() -> None:
    """Coffeetool/R.aset + Cropster: floats, 0 burner temp, 2 ET, 4 BT, 6 heat, 8 air, 10 drum.

    The aset curve names swap 6 and 10; writes and quantifiers put heat on 6 and drum on 10.
    """
    params = ROASTER_REGISTRY["coffeetool_r"]["default_params"]
    regs = params["modbus_registers"]
    assert (params["mode"], params["host"], params["word_order"]) == ("tcp", "192.168.1.200", "little")
    reads = {role: spec["register"] for role, spec in regs.items()}
    assert reads == {"BT": 4, "ET": 2, "heater": 6, "fan": 8, "drum": 10, "burner_temp": 0}
    assert all(spec["float"] and spec["func"] == 3 and spec["unit_id"] == 1 for spec in regs.values())
    assert params["write_map"] == {
        role: {"register": reg, "unit_id": 1, "float": True, "min": 0, "max": 100, "unit": "%"}
        for role, reg in (("heater", 6), ("fan", 8), ("drum", 10))
    }


def test_ozturk_oks_two_controllers() -> None:
    """Ozturk/OKS.aset: RTU 9600, BT = unit 1, ET = unit 2, both input reg 0, raw °C."""
    params = ROASTER_REGISTRY["ozturk_oks"]["default_params"]
    regs = params["modbus_registers"]
    assert (params["mode"], params["baudrate"], params["parity"]) == ("rtu", 9600, "N")
    assert set(regs) == {"BT", "ET"}
    assert (regs["BT"]["unit_id"], regs["ET"]["unit_id"]) == (1, 2)
    for spec in regs.values():
        assert (spec["register"], spec["func"], spec["float"], spec["div"], spec["mode"]) == (0, 4, False, 0, "C")
    assert "write_map" not in params


def test_neuhaus_input_registers() -> None:
    """Neoroast/RFB: input1=reg 2 BT, input2=reg 1 ET, code 4, ÷10. RFB is UDP."""
    for key in ("neuhaus_neoroast", "neuhaus_rfb"):
        regs = ROASTER_REGISTRY[key]["default_params"]["modbus_registers"]
        assert regs["BT"]["register"] == 2
        assert regs["ET"]["register"] == 1
        assert regs["BT"]["func"] == 4
        assert regs["BT"]["div"] == 1
    assert ROASTER_REGISTRY["neuhaus_neoroast"]["default_params"]["mode"] == "tcp"
    assert ROASTER_REGISTRY["neuhaus_neoroast"]["default_params"]["host"] == "192.268.5.89"
    assert ROASTER_REGISTRY["neuhaus_rfb"]["default_params"]["mode"] == "udp"
    assert ROASTER_REGISTRY["neuhaus_rfb"]["default_params"]["host"] == "192.168.111.99"


def test_petroncini_maestro_reads_merkers() -> None:
    """Maestro/Traditional area=3 (MK). i06 is DB31: Burner/Gas/DrumSpeed/Airflow."""
    maestro = {c["role"]: c for c in ROASTER_REGISTRY["petroncini_maestro"]["default_params"]["channels"]}
    assert (maestro["BT"]["area"], maestro["BT"]["offset"], maestro["BT"]["type"]) == (3, 32, 0)
    assert (maestro["ET"]["offset"]) == 34
    traditional = {c["role"]: c for c in ROASTER_REGISTRY["petroncini_traditional"]["default_params"]["channels"]}
    assert (traditional["BT"]["offset"], traditional["ET"]["offset"], traditional["BT"]["area"]) == (40, 42, 3)
    i06 = {c["role"]: c for c in ROASTER_REGISTRY["petroncini_maestro_i06"]["default_params"]["channels"]}
    assert (i06["BT"]["db"], i06["BT"]["offset"], i06["BT"]["type"], i06["BT"]["area"]) == (31, 0, 1, 6)
    assert (i06["ET"]["offset"], i06["burner"]["offset"]) == (8, 4)
    assert (i06["heater"]["offset"], i06["fan"]["offset"], i06["drum"]["offset"]) == (32, 34, 36)
    assert i06["heater"]["unit"] == "%"


def test_toper_plc_input1_is_bt() -> None:
    """Toper/PLC.aset: input1=BT register 0, input2=ET register 2, holding, ÷10.

    PLC_Control(2025+ 쓰기)와 USB.aset(RTU)은 이 키가 아니다.
    """
    entry = ROASTER_REGISTRY["toper_plc"]
    regs = entry["default_params"]["modbus_registers"]
    assert entry["capabilities"] == []
    assert entry["default_params"]["mode"] == "tcp"
    assert entry["default_params"]["host"] == "192.168.137.90"
    assert regs["BT"]["register"] == 0
    assert regs["ET"]["register"] == 2
    for role in ("BT", "ET"):
        assert regs[role]["func"] == 3
        assert regs[role]["div"] == 1
        assert regs[role]["unit_id"] == 1
        assert regs[role]["float"] is False


_LORING_READ = {
    "BT": {"register": 768, "func": 3, "bcd": True, "bcd_as_int": False, "div": 1, "mode": "F"},
    "ET": {"register": 774, "func": 3, "bcd": True, "bcd_as_int": False, "div": 1, "mode": "F"},
    "inlet": {"register": 770, "func": 3, "bcd": True, "bcd_as_int": False, "div": 1, "mode": "F"},
    "stack": {"register": 772, "func": 3, "bcd": True, "bcd_as_int": False, "div": 1, "mode": "F"},
    "heater": {"register": 778, "func": 3, "bcd": False, "bcd_as_int": True, "div": 0, "mode": ""},
}


def test_diedrich_cr_dr_write_burner_and_air() -> None:
    """CR.aset/DR.aset: burner writeSingle(1,6), air writeSingle(1,7), INT16 0–100.

    추가 곡선 제목은 레지스터와 반대다. 슬라이더와 quantifier가 주소의 기준이다.
    4/6 Sensor Phidget 프리셋에는 slidercommands가 없다.
    """
    for key, host in (("diedrich_cr", "192.168.251.202"), ("diedrich_dr", "192.168.251.202")):
        entry = ROASTER_REGISTRY[key]
        params = entry["default_params"]
        regs = params["modbus_registers"]
        assert entry["capabilities"] == ["heater", "fan"]
        assert params["host"] == host
        assert params["port"] == 8010
        assert regs["BT"]["register"] == 0 and regs["BT"]["float"] is True and regs["BT"]["mode"] == "F"
        assert regs["ET"]["register"] == 4 and regs["ET"]["float"] is True
        for role, register in (("heater", 6), ("fan", 7)):
            assert regs[role]["register"] == register
            assert regs[role]["float"] is False
            assert regs[role]["func"] == 3
            assert regs[role]["unit_id"] == 1
            assert regs[role]["mode"] == ""
            assert regs[role]["unit"] == "%"
            write = params["write_map"][role]
            assert write == {
                "register": register,
                "unit_id": 1,
                "single": True,
                "min": 0,
                "max": 100,
                "unit": "%",
            }
        assert "drum" not in params["write_map"]
    for key in ("diedrich_phidget_4ch", "diedrich_phidget_6ch"):
        entry = ROASTER_REGISTRY[key]
        assert entry["capabilities"] == []
        assert "write_map" not in entry["default_params"]


def test_loring_registers_match_artisan_aset() -> None:
    """Smart_Roast.aset / Smart_Roast_Auto.aset 읽기 맵. 778은 Burner, 쓰기는 없다."""
    for key in ("loring_smart_roast", "loring_smart_roast_auto"):
        entry = ROASTER_REGISTRY[key]
        regs = entry["default_params"]["modbus_registers"]
        assert entry["protocol"] == "modbus"
        assert entry["default_params"]["host"] == "192.168.1.199"
        assert entry["default_params"]["port"] == 502
        assert "write_map" not in entry["default_params"]
        assert "drum" not in regs
        assert entry["capabilities"] == ["heater"]
        for role, expect in _LORING_READ.items():
            got = regs[role]
            for field, value in expect.items():
                assert got.get(field, False if field == "bcd_as_int" else None) == value, f"{key}.{role}.{field}"
            assert got["unit_id"] == 1
    auto = ROASTER_REGISTRY["loring_smart_roast_auto"]["default_params"]["modbus_registers"]
    assert auto["auto_status"] == {
        "register": 284,
        "func": 2,
        "unit_id": 1,
        "float": False,
        "bcd": False,
        "div": 0,
        "mode": "",
    }
    assert "auto_status" not in ROASTER_REGISTRY["loring_smart_roast"]["default_params"]["modbus_registers"]


def test_ghibli_usb_channels_and_drum_heat_limit() -> None:
    """Ghibli_USB.aset: input1=BT; input5=Drum, input6=Air; input3 (DT) disabled."""
    entry = ROASTER_REGISTRY["coffeetech_ghibli_usb"]
    params = entry["default_params"]
    assert (params["mode"], params["comport"], params["baudrate"], params["bytesize"], params["parity"], params["stopbits"], params["interval"]) == ("rtu", "", 9600, 8, "N", 1, 2)
    regs = params["modbus_registers"]
    assert set(regs) == {"BT", "ET", "temperature_setpoint", "fan", "drum"}
    for role, unit_id in (("BT", 11), ("ET", 12)):
        assert regs[role] == {"register": 0, "func": 4, "unit_id": unit_id, "float": False, "div": 1, "mode": "C"}
    for role, unit_id in (("fan", 2), ("drum", 1)):
        assert (regs[role]["register"], regs[role]["func"], regs[role]["unit_id"], regs[role]["div"]) == (8451, 3, unit_id, 2)
        assert regs[role]["unit"] == ""
    assert (regs["temperature_setpoint"]["register"], regs["temperature_setpoint"]["unit_id"], regs["temperature_setpoint"]["div"]) == (4, 12, 1)
    assert "write_map" not in params
    assert entry["temperature_setpoint_control"] == {
        "register": 5, "unit_id": 12, "single": True, "multiplier": 10, "min": 0, "max": 480, "unit": "C"
    }
    assert entry["pid"] is None


def test_ghibli_touch_feedback_and_commands_are_distinct() -> None:
    """Ghibli_Touch.aset: Air/Drum/Burner slots0/1/3; quantifier source2=heat input3."""
    entry = ROASTER_REGISTRY["coffeetech_ghibli_touch"]
    params = entry["default_params"]
    assert (params["mode"], params["host"], params["port"], params["interval"], params["word_order"]) == ("tcp", "192.168.1.27", 502, 1, "big")
    regs = params["modbus_registers"]
    assert {role: spec["register"] for role, spec in regs.items()} == {
        "BT": 3, "ET": 1, "heater": 15, "temperature_setpoint": 13, "fan": 11, "drum": 9,
    }
    for spec in regs.values():
        assert (spec["func"], spec["unit_id"], spec["float"], spec["div"]) == (3, 1, True, 0)
    writes = params["write_map"]
    assert {role: (spec["register"], spec["min"], spec["max"]) for role, spec in writes.items()} == {
        "heater": (7, 0, 100), "fan": (11, 30, 70), "drum": (9, 30, 70),
    }
    assert all(spec["float"] and spec["unit_id"] == 1 for spec in writes.values())
    assert writes["fan"]["unit"] == writes["drum"]["unit"] == "Hz"
    assert entry["pid"] is None
