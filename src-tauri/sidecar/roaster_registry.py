"""
roaster_registry.py
===================
지원 로스터 브랜드/모델 레지스트리.

새 로스터 추가 방법:
  1. 아래 ROASTER_REGISTRY에 항목 추가
  2. 새 프로토콜인 경우에만 main.py에 Adapter 클래스 추가
  → 프론트엔드 코드 수정 불필요 (GET /roasters로 자동 반영)

프로토콜별 사용 브랜드 레퍼런스 (확장 시 참고)
  s7          → Giesen (W1A~W140A, WxA/WxA+), Probat G/UG (S7 모델), Bühler Roastmaster (read-only)
  kaleido     → Kaleido Network/Serial (kaleido.py 전용 드라이버)
  probat_ws   → Probat WebSocket 모델 (G_UG_WS, P_Series_III, Sample_Roaster)
  modbus      → Probat Probatone, Diedrich CR/DR, Easyster, Proaster, Trinitas, Nordic
  phidget     → Diedrich Data Logging (id=34), Phidget 장착 범용 로스터
  center301   → Santoker R 시리즈 USB (Center 301 계측기 프로토콜, 읽기 전용)
  virtual     → 개발/테스트용 가상 머신
  mqtt        → ROEST (100/200/P3000). 미지원, 추후 MqttAdapter 추가 시 여기에 항목 추가.
  opcua       → 산업용 대형 로스터 일부. 미지원.
  aillio_r2   → Aillio Bullet R2 Pro USB (읽기 전용)
  usb_hid     → Aillio R1. 제외 결정.
  santoker_rx → Santoker RX5 Master Bluetooth LE / WiFi TCP (읽기 전용)
  async_serial → Hottop. 제외 결정.
  modbus      → Loring Smart Roast (S7/S15/S35/S70/S135). BCD 인코딩, °F 읽기 후 변환 필요.

출처: artisan/src/includes/Machines/ 각 브랜드별 .aset 파일

S7 type 필드: 0=INT(16-bit signed), 1=REAL(32-bit float)
S7 area 필드: 6=DB(Data Block)
S7 div  필드: 0=스케일링 없음
"""

import platform
from typing import Any

from giesen_airflow import airflow_write_map, with_airflow_controls

# OS별 시리얼 포트 placeholder
_comport_placeholder = {"Darwin": "/dev/cu.usbserial-XXXX", "Windows": "COM3"}.get(
    platform.system(), "/dev/ttyUSB0"
)


# ---------------------------------------------------------------------------
# 프로토콜별 프론트엔드 폼 필드 정의
# GET /roasters 응답에 포함 → AddMachineModal 동적 렌더링
# ---------------------------------------------------------------------------

# 시리얼 공통 폼 필드 (kaleido/modbus 공유) — TS SERIAL_FORM_FIELDS와 미러.
_SERIAL_FORM_FIELDS: list[dict[str, Any]] = [
    {
        "key": "comport",
        "label": "Serial Port",
        "type": "text",
        "required": False,
        "placeholder": _comport_placeholder,
    },
    {"key": "baudrate", "label": "Baud Rate", "type": "number", "required": False},
    {"key": "bytesize", "label": "Byte Size", "type": "number", "required": False},
    {"key": "parity", "label": "Parity", "type": "select", "required": False},
    {"key": "stopbits", "label": "Stop Bits", "type": "number", "required": False},
]

# Modbus RTU/ASCII — comport required (#771-7); kaleido keeps optional serial fields.
_MODBUS_SERIAL_FORM_FIELDS: list[dict[str, Any]] = [
    {**_SERIAL_FORM_FIELDS[0], "required": True},
    *_SERIAL_FORM_FIELDS[1:],
]

PROTOCOL_FORM_FIELDS: dict[str, list[dict[str, Any]]] = {
    "aillio_r2": [],
    "santoker_rx": [
        {
            "key": "mode",
            "label": "Connection",
            "type": "select",
            "required": True,
            "options": [
                {"value": "ble", "label": "Bluetooth LE"},
                {"value": "tcp", "label": "WiFi (TCP/IP)"},
            ],
        },
        {"key": "address", "label": "Bluetooth Address / UUID (optional)", "type": "text", "required": False},
        {"key": "host", "label": "IP Address", "type": "text", "required": True, "placeholder": "10.10.100.254"},
        {"key": "port", "label": "Port", "type": "number", "required": False, "placeholder": "20001"},
    ],
    "s7": [
        {
            "key": "host",
            "label": "PLC IP Address",
            "type": "text",
            "required": True,
            "placeholder": "192.168.1.100",
        },
        {
            "key": "port",
            "label": "Port",
            "type": "number",
            "required": False,
            "placeholder": "102",
        },
        {
            "key": "rack",
            "label": "Rack",
            "type": "number",
            "required": False,
            "placeholder": "0",
        },
        {
            "key": "slot",
            "label": "Slot",
            "type": "number",
            "required": False,
            "placeholder": "0",
        },
    ],
    "kaleido": [
        {
            "key": "mode",
            "label": "Connection Mode",
            "type": "select",
            "required": True,
            "options": [
                {"value": "TCP", "label": "Network (WebSocket)"},
                {"value": "Serial", "label": "Serial (MODBUS)"},
            ],
        },
        {
            "key": "host",
            "label": "IP Address",
            "type": "text",
            "required": False,
            "placeholder": "127.0.0.1",
        },
        {
            "key": "port",
            "label": "Port",
            "type": "number",
            "required": False,
            "placeholder": "80",
        },
        *_SERIAL_FORM_FIELDS,
    ],
    "probat_ws": [
        {
            "key": "host",
            "label": "IP Address",
            "type": "text",
            "required": True,
            "placeholder": "127.0.0.1",
        },
        {
            "key": "port",
            "label": "Port",
            "type": "number",
            "required": False,
            "placeholder": "80",
        },
    ],
    "modbus": [
        {
            "key": "mode",
            "label": "Connection",
            "type": "select",
            "required": True,
            "options": [
                {"value": "tcp", "label": "TCP/IP"},
                {"value": "udp", "label": "UDP"},
                {"value": "rtu", "label": "Serial RTU"},
                {"value": "ascii", "label": "Serial ASCII"},
            ],
        },
        {
            "key": "host",
            "label": "IP Address",
            "type": "text",
            "required": False,
            "placeholder": "127.0.0.1",
        },
        {"key": "port", "label": "Port", "type": "number", "required": False},
        *_MODBUS_SERIAL_FORM_FIELDS,
    ],
    "phidget": [
        {
            "key": "device_type",
            "label": "Phidget Model",
            "type": "select",
            "required": True,
            "options": [
                {"value": "TMP1100", "label": "TMP1100 (1x TC)"},
                {"value": "TMP1101", "label": "TMP1101 (4x TC)"},
                {"value": "TMP1200", "label": "TMP1200 (1x RTD)"},
                {"value": "TMP1202", "label": "TMP1202 (1x RTD)"},
                {"value": "1048", "label": "1048 (4x TC, USB)"},
                {"value": "1046", "label": "1046 (4x RTD bridge, USB)"},
            ],
        },
        {
            "key": "channel_bt",
            "label": "BT Channel (0-3)",
            "type": "number",
            "required": True,
            "placeholder": "0",
        },
        {
            "key": "channel_et",
            "label": "ET Channel (0-3)",
            "type": "number",
            "required": False,
            "placeholder": "1",
        },
        {
            "key": "serial_number",
            "label": "Serial Number (optional)",
            "type": "number",
            "required": False,
        },
        {"key": "server_host", "label": "Network Hub Address (optional)", "type": "text", "required": False},
        {"key": "server_port", "label": "Network Hub Port", "type": "number", "required": False, "placeholder": "5661"},
        {"key": "bt_device_type", "label": "BT Model", "type": "select", "required": False},
        {"key": "bt_serial_number", "label": "BT Serial Number (optional)", "type": "number", "required": False},
        {"key": "bt_hub_port", "label": "BT Hub Port (optional)", "type": "number", "required": False},
        {"key": "bt_thermocouple_type", "label": "BT Thermocouple Type", "type": "select", "required": False},
        {"key": "bt_rtd_type", "label": "BT RTD Type", "type": "select", "required": False},
        {"key": "bt_rtd_wire_setup", "label": "BT RTD Wires", "type": "number", "required": False},
        {"key": "bt_bridge_type", "label": "BT RTD Circuit", "type": "select", "required": False},
        {"key": "bt_bridge_polarity", "label": "BT Bridge Polarity", "type": "select", "required": False},
        {"key": "bt_bridge_gain", "label": "BT Bridge Gain", "type": "number", "required": False},
        {"key": "bt_data_interval", "label": "BT Data Interval (ms)", "type": "number", "required": False},
        {"key": "et_device_type", "label": "ET Model", "type": "select", "required": False},
        {"key": "et_serial_number", "label": "ET Serial Number (optional)", "type": "number", "required": False},
        {"key": "et_hub_port", "label": "ET Hub Port (optional)", "type": "number", "required": False},
        {"key": "et_thermocouple_type", "label": "ET Thermocouple Type", "type": "select", "required": False},
        {"key": "et_rtd_type", "label": "ET RTD Type", "type": "select", "required": False},
        {"key": "et_rtd_wire_setup", "label": "ET RTD Wires", "type": "number", "required": False},
        {"key": "et_bridge_type", "label": "ET RTD Circuit", "type": "select", "required": False},
        {"key": "et_bridge_polarity", "label": "ET Bridge Polarity", "type": "select", "required": False},
        {"key": "et_bridge_gain", "label": "ET Bridge Gain", "type": "number", "required": False},
        {"key": "et_data_interval", "label": "ET Data Interval (ms)", "type": "number", "required": False},
    ],
    "center301": _MODBUS_SERIAL_FORM_FIELDS,
    "virtual": [],
}


# ---------------------------------------------------------------------------
# 쓰기 맵 (write_map)
#
# channels(읽기)와 반드시 분리한다. Giesen은 heater 피드백(DB2.48)과
# heater duty 세트포인트(DB2.14)가 서로 다른 셀이라, 읽기 role에 그대로
# 쓰면 피드백 레지스터를 덮어쓰게 된다.
#
# write_map이 없는 로스터 = 쓰기 미지원(어댑터 control()이 no-op).
# min/max는 클램프 상한 — 출처 .aset의 slidermin/slidermax.
# ---------------------------------------------------------------------------

# Giesen db2 계열 공통 (W1A~W140A, WxA/WxA+): slidercommands "setDBint(2,14,{})"
# 공유 맵은 heater duty만 노출한다. drum(DB2.18)은 모델마다 범위가 달라 별도 맵이 필요하다.
# DB2.10은 Artisan 온도 SP이고, pressure(DB2.16)도 여기서는 노출하지 않는다.
# DB2.14 raw 0은 버너 OFF가 아니라 기센 AUTO 인계다.
# 근거 (2026-09-03 조사, docs/research/giesen-remote-access-unlock.md):
#   - Artisan 메인테이너, discussion #827: "Setting the burner to 0 activates the
#     automatic mode on those machines"
#   - 클래식 기센 .aset 전부 PID_ON_action="setDBint(2,14,0)" (= 머신에 화력 인계)
#   - heater 슬라이더만 slideroffsets=1 → Artisan 수동 슬라이더는 0을 절대 안 보낸다(1..101)
# 논리 0~100에 value_offset=1을 더해 raw 1~101을 쓴다. 실제 가스 차단은 조작반/인터락 몫이다.
# W6A PRO는 예외다: AUTO 센티널이 -1이고 슬라이더 오프셋도 0이라 0이 정상 값 → min 0 유지.
_GIESEN_DB2_WRITE_MAP: dict[str, dict[str, Any]] = {
    "heater": {
        "db": 2,
        "offset": 14,
        "area": 6,
        "type": 0,
        "div": 0,
        "min": 0,
        "max": 100,
        "unit": "%",
        "value_offset": 1,
        "verify_readback": True,
    },
}

# W6A PRO는 읽기 db1006 / 쓰기 db1001로 계열이 다르다.
# aset: setDBint(1001,42,{}) = heater %, slidermin/max 0~100
_GIESEN_W6A_PRO_WRITE_MAP: dict[str, dict[str, Any]] = {
    "heater": {
        "db": 1001,
        "offset": 42,
        "area": 6,
        "type": 0,
        "div": 0,
        "min": 0,
        "max": 100,
        "unit": "%",
    },
}


# Nordic: Delta 컨트롤러 PV(0x4700) ÷10, PLC unit 4 정수 %.
_NORDIC_PV_READ: dict[str, Any] = {"register": 18176, "func": 3, "float": False, "div": 1, "mode": "C"}
_NORDIC_PERCENT_READ: dict[str, Any] = {
    "func": 3, "unit_id": 4, "float": False, "div": 0, "mode": "", "unit": "%",
}
_NORDIC_DELTA_SERIAL: dict[str, Any] = {
    "mode": "ascii",
    "host": "127.0.0.1",
    "port": 502,
    "comport": "",
    "baudrate": 9600,
    "bytesize": 7,
    "parity": "E",
    "stopbits": 1,
    "interval": 1,
}


# Diedrich CR/DR. Artisan writeSingle, holding, unit 1, INT16 0–100.
# 화력 register 6, 배기 register 7. 읽기도 같은 셀.
_DIEDRICH_PERCENT_READ: dict[str, Any] = {
    "register": 6,
    "func": 3,
    "unit_id": 1,
    "float": False,
    "div": 0,
    "mode": "",
    "unit": "%",
}
_DIEDRICH_PERCENT_WRITE: dict[str, Any] = {
    "register": 6,
    "unit_id": 1,
    "single": True,
    "min": 0,
    "max": 100,
    "unit": "%",
}


# iRm Series (IP-CC). Artisan writeSingle, unit 1, INT16 0–100. 레지스터는 항목별로.
_IRM_PERCENT_READ: dict[str, Any] = {
    "func": 3,
    "unit_id": 1,
    "float": False,
    "div": 0,
    "mode": "",
    "unit": "%",
}
_IRM_PERCENT_WRITE: dict[str, Any] = {
    "unit_id": 1,
    "single": True,
    "min": 0,
    "max": 100,
    "unit": "%",
}
_IRM_MITSUBISHI_TEMP_READ: dict[str, Any] = {
    "func": 3,
    "unit_id": 1,
    "float": True,
    "div": 0,
    "mode": "C",
}
_IRM_OMRON_TEMP_READ: dict[str, Any] = {
    "func": 4,
    "unit_id": 1,
    "float": False,
    "div": 1,
    "mode": "C",
}


def _easyster_read(register: int, unit: str, div: int = 0) -> dict[str, Any]:
    return {"register": register, "func": 3, "unit_id": 1, "float": False, "div": div, "mode": "", "unit": unit}


def _trinitas_read(register: int, *, unit_id: int) -> dict[str, Any]:
    """Trinitas aset extra inputs: FC3, ÷10, plain number in %."""
    return {"register": register, "func": 3, "unit_id": unit_id, "float": False, "div": 1, "mode": "", "unit": "%"}


# T2 serial settings and temperatures, shared by trinitas_t2 and trinitas_t2_air.
_TRINITAS_T2_PARAMS: dict[str, Any] = {
    "mode": "rtu",
    "host": "127.0.0.1",
    "port": 502,
    "comport": "",
    "baudrate": 9600,
    "bytesize": 8,
    "parity": "N",
    "stopbits": 2,
    "interval": 1,
}
_TRINITAS_T2_TEMPS: dict[str, Any] = {
    "BT": {"register": 1000, "func": 4, "unit_id": 2, "float": False, "div": 0, "mode": "C"},
    "ET": {"register": 1000, "func": 4, "unit_id": 1, "float": False, "div": 0, "mode": "C"},
}


# ---------------------------------------------------------------------------
# 로스터 레지스트리
# ---------------------------------------------------------------------------

ROASTER_REGISTRY: dict[str, dict[str, Any]] = {
    # -----------------------------------------------------------------------
    # Virtual Machine (가상 머신)
    # -----------------------------------------------------------------------
    "virtual": {
        "display_name": "가상 머신",
        "brand": "Internal",
        "models": ["가상 머신"],
        "protocol": "virtual",
        "default_params": {
            "mode": "C",
            # 가상 머신은 PLC 주소가 없으므로 클램프 범위만 있으면 된다.
            # BT/ET는 실측 재생이고 화력 명령으로 온도가 바뀌지 않는다.
            "write_map": {
                "heater": {"min": 0, "max": 100, "unit": "%"},
                "fan": {"min": 0, "max": 100, "unit": "%"},
                "drum": {"min": 0, "max": 100, "unit": "%"},
            },
        },
        # 가상 머신 온도는 화력을 따라가지 않는다. 게인은 실기 값이 아니다.
        "pid": {"Kp": 4, "Ki": 0.3, "Kd": 2},
        "capabilities": ["heater", "fan", "drum"],
    },
    # 읽기 전용 로스터의 우클릭 기록을 본다. 제어 칼럼은 가상 머신과 같이 열고,
    # 샘플은 내지 않는다. 슬라이더는 전송하지 않는다.
    "virtual_readonly": {
        "display_name": "가상 머신 (읽기 전용)",
        "brand": "Internal",
        "models": ["읽기 전용"],
        "protocol": "virtual",
        "default_params": {
            "mode": "C",
            "write_map": {
                "heater": {"min": 0, "max": 100, "unit": "%"},
                "fan": {"min": 0, "max": 100, "unit": "%"},
                "drum": {"min": 0, "max": 100, "unit": "%"},
            },
        },
        "pid": None,
        "capabilities": ["heater", "fan", "drum"],
    },
    # -----------------------------------------------------------------------
    # Custom — address maps (modbus_registers / channels) from client params
    # -----------------------------------------------------------------------
    "custom_modbus": {
        "display_name": "Custom Modbus",
        "brand": "Internal",
        "models": ["Custom"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "127.0.0.1",
            "port": 502,
            "comport": "",
            "baudrate": 9600,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            # Client must supply modbus_registers on connect
            "modbus_registers": {},
        },
        "pid": None,
        "capabilities": [],
    },
    "custom_s7": {
        "display_name": "Custom S7",
        "brand": "Internal",
        "models": ["Custom"],
        "protocol": "s7",
        "default_params": {
            "host": "192.168.1.100",
            "port": 102,
            "rack": 0,
            "slot": 0,
            # Client must supply channels on connect
            "channels": [],
        },
        "pid": None,
        "capabilities": [],
    },
    "custom_phidget": {
        "display_name": "Custom Phidget",
        "brand": "Internal",
        "models": ["Custom"],
        "protocol": "phidget",
        "default_params": {
            "device_type": "TMP1101",
            "channel_bt": 0,
            "channel_et": 1,
        },
        "pid": None,
        "capabilities": [],
    },
    "custom_kaleido": {
        "display_name": "Custom Kaleido",
        "brand": "Internal",
        "models": ["Custom"],
        "protocol": "kaleido",
        "default_params": {
            "mode": "TCP",
            "host": "127.0.0.1",
            "port": 80,
            "path": "ws",
            "comport": "",
            "baudrate": 57600,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
        },
        "pid": {"Kp": 15, "Ki": 0.07, "Kd": 0.06},
        "capabilities": ["heater", "fan", "drum"],
    },
    "custom_probat_ws": {
        "display_name": "Custom Probat WS",
        "brand": "Internal",
        "models": ["Custom"],
        "protocol": "probat_ws",
        "default_params": {
            "host": "127.0.0.1",
            "port": 80,
            # Standard Probat WS node names (override via connect params if needed)
            "channel_nodes": {
                "BT": "beanTemp",
                "ET": "exhaustAirTemp",
                "heater": "burner",
            },
        },
        "pid": None,
        "capabilities": ["heater", "fan", "drum"],
    },
    # -----------------------------------------------------------------------
    # Giesen — S7 (8개 항목)
    # 출처: Giesen/*.aset
    # 공통: port=102, rack=0, slot=0, div=0, PID Kp=20/Ki=0.01/Kd=3
    # -----------------------------------------------------------------------
    # W1A, W1E (Sample WPE/WPG는 host가 달라 giesen_sample로 분리)
    # BT=db3/118/INT, ET=db3/114/INT
    "giesen_w1": {
        "display_name": "Giesen W1A / W1E",
        "brand": "Giesen",
        "models": ["W1A", "W1E"],
        "protocol": "s7",
        "default_params": {
            "host": "172.30.30.30",
            "port": 102,
            "rack": 0,
            "slot": 0,
            "channels": [
                {"role": "BT", "db": 3, "offset": 118, "area": 6, "type": 1, "div": 0},
                {"role": "ET", "db": 3, "offset": 114, "area": 6, "type": 1, "div": 0},
                {
                    "role": "heater",
                    "db": 2,
                    "offset": 48,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
                # fan% = db2/54 (aset idx8 "{0} %", heater db2/48 "{3} %"의 짝).
                # db2/10은 PID SV 레지스터(aset PID_SV_register=10, °C) — fan 아님.
                {"role": "fan", "db": 2, "offset": 54, "area": 6, "type": 0, "div": 0},
                {"role": "drum", "db": 2, "offset": 18, "area": 6, "type": 0, "div": 0},
            ],
            "write_map": _GIESEN_DB2_WRITE_MAP,
        },
        "pid": {"Kp": 20, "Ki": 0.01, "Kd": 3},
        "capabilities": ["heater", "fan", "drum"],
    },
    # W6A, W6E, W15A (W30A→.70, W45A/W60A→.90 은 host가 달라 별도 항목)
    # BT=db3/116/INT, ET=db3/112/INT
    "giesen_standard": {
        "display_name": "Giesen W6A / W6E / W15A",
        "brand": "Giesen",
        "models": ["W6A", "W6E", "W15A"],
        "protocol": "s7",
        "default_params": {
            "host": "172.30.30.50",
            "port": 102,
            "rack": 0,
            "slot": 0,
            "channels": [
                {"role": "BT", "db": 3, "offset": 116, "area": 6, "type": 1, "div": 0},
                {"role": "ET", "db": 3, "offset": 112, "area": 6, "type": 1, "div": 0},
                {
                    "role": "heater",
                    "db": 2,
                    "offset": 48,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
                # fan% = db2/54 (aset idx8 "{0} %", heater db2/48 "{3} %"의 짝).
                # db2/10은 PID SV 레지스터(aset PID_SV_register=10, °C) — fan 아님.
                {"role": "fan", "db": 2, "offset": 54, "area": 6, "type": 0, "div": 0},
                {"role": "drum", "db": 2, "offset": 18, "area": 6, "type": 0, "div": 0},
            ],
            "write_map": _GIESEN_DB2_WRITE_MAP,
        },
        "pid": {"Kp": 20, "Ki": 0.01, "Kd": 3},
        "capabilities": ["heater", "fan", "drum"],
    },
    # W15E — BT/ET=standard와 동일, 추가 채널 db3/184 (W140A v1은 host .110로 분리)
    "giesen_w15e": {
        "display_name": "Giesen W15E",
        "brand": "Giesen",
        "models": ["W15E"],
        "protocol": "s7",
        "default_params": {
            "host": "172.30.30.50",
            "port": 102,
            "rack": 0,
            "slot": 0,
            "channels": [
                {"role": "BT", "db": 3, "offset": 116, "area": 6, "type": 1, "div": 0},
                {"role": "ET", "db": 3, "offset": 112, "area": 6, "type": 1, "div": 0},
                {
                    "role": "heater",
                    "db": 2,
                    "offset": 48,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
                # fan% = db2/54 (aset idx8 "{0} %", heater db2/48 "{3} %"의 짝).
                # db2/10은 PID SV 레지스터(aset PID_SV_register=10, °C) — fan 아님.
                {"role": "fan", "db": 2, "offset": 54, "area": 6, "type": 0, "div": 0},
                {"role": "drum", "db": 2, "offset": 18, "area": 6, "type": 0, "div": 0},
                {
                    "role": "extra",
                    "db": 3,
                    "offset": 184,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
            ],
            "write_map": _GIESEN_DB2_WRITE_MAP,
        },
        "pid": {"Kp": 20, "Ki": 0.01, "Kd": 3},
        "capabilities": ["heater", "fan", "drum"],
    },
    # W30A PRO — BT/ET=standard와 동일
    "giesen_w30a_pro": {
        "display_name": "Giesen W30A PRO",
        "brand": "Giesen",
        "models": ["W30A PRO"],
        "protocol": "s7",
        "default_params": {
            "host": "172.30.30.70",
            "port": 102,
            "rack": 0,
            "slot": 0,
            "channels": [
                {"role": "BT", "db": 3, "offset": 116, "area": 6, "type": 1, "div": 0},
                {"role": "ET", "db": 3, "offset": 112, "area": 6, "type": 1, "div": 0},
                {
                    "role": "heater",
                    "db": 2,
                    "offset": 48,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
                # fan% = db2/54 (aset idx8 "{0} %", heater db2/48 "{3} %"의 짝).
                # db2/10은 PID SV 레지스터(aset PID_SV_register=10, °C) — fan 아님.
                {"role": "fan", "db": 2, "offset": 54, "area": 6, "type": 0, "div": 0},
                {"role": "drum", "db": 2, "offset": 18, "area": 6, "type": 0, "div": 0},
            ],
            "write_map": _GIESEN_DB2_WRITE_MAP,
        },
        "pid": {"Kp": 20, "Ki": 0.01, "Kd": 3},
        "capabilities": ["heater", "fan", "drum"],
    },
    # W140A v2 — BT=db3/196/INT, ET=db3/192/INT (v1과 오프셋 완전히 다름)
    "giesen_w140a_v2": {
        "display_name": "Giesen W140A (v2)",
        "brand": "Giesen",
        "models": ["W140A v2"],
        "protocol": "s7",
        "default_params": {
            "host": "172.30.30.110",
            "port": 102,
            "rack": 0,
            "slot": 0,
            "channels": [
                {"role": "BT", "db": 3, "offset": 196, "area": 6, "type": 1, "div": 0},
                {"role": "ET", "db": 3, "offset": 192, "area": 6, "type": 1, "div": 0},
                {
                    "role": "heater",
                    "db": 2,
                    "offset": 48,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
                # fan% = db2/54 (aset idx8 "{0} %", heater db2/48 "{3} %"의 짝).
                # db2/10은 PID SV 레지스터(aset PID_SV_register=10, °C) — fan 아님.
                {"role": "fan", "db": 2, "offset": 54, "area": 6, "type": 0, "div": 0},
                {"role": "drum", "db": 2, "offset": 18, "area": 6, "type": 0, "div": 0},
            ],
            "write_map": _GIESEN_DB2_WRITE_MAP,
        },
        "pid": {"Kp": 20, "Ki": 0.01, "Kd": 3},
        "capabilities": ["heater", "fan", "drum"],
    },
    # W6A PRO — 신형 PLC (DB 1006/1001), 기존 구조와 완전히 다름
    "giesen_w6a_pro": {
        "display_name": "Giesen W6A PRO",
        "brand": "Giesen",
        "models": ["W6A PRO"],
        "protocol": "s7",
        "default_params": {
            "host": "172.30.30.50",
            "port": 102,
            "rack": 0,
            "slot": 0,
            "channels": [
                {
                    "role": "BT",
                    "db": 1006,
                    "offset": 30,
                    "area": 6,
                    "type": 1,
                    "div": 0,
                },
                {
                    "role": "ET",
                    "db": 1006,
                    "offset": 16,
                    "area": 6,
                    "type": 1,
                    "div": 0,
                },
                {
                    "role": "heater",
                    "db": 1006,
                    "offset": 98,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
                # fan% = db1006/96 (aset "{0} %"). db1006/20은 REAL °C 채널 — fan 아님.
                {
                    "role": "fan",
                    "db": 1006,
                    "offset": 96,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
                {
                    "role": "drum",
                    "db": 1006,
                    "offset": 62,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
            ],
            # aset SAMPLING: setDBbool(1003,0,0,0) — PLC watchdog.
            "control_session": {"db": 1003, "offset": 0, "bit": 0, "value": False},
            "write_map": _GIESEN_W6A_PRO_WRITE_MAP,
            # ⚠️ 아래 두 값은 **쓰지 않는다**. 하드웨어 PID 경로처럼 보이지만 아니다:
            #   1. Giesen 전 기종 .aset이 PID_area=0 — Artisan조차 Giesen을 PLC 내장
            #      PID로 구동한 적이 없다. software PID + duty 쓰기가 유일한 경로다.
            #   2. DB1001.24는 공기 온도 세트포인트(REAL, °C)다
            #      (aset: 세 번째 슬라이더 SP 0-250 setDBfloat(1001,24,{})). INT로 쓰면 값이 깨진다.
            # 레지스트리 이력 보존용으로만 남긴다. INTERNAL_KEYS에 있어 /roasters로도 안 나간다.
            "pid_db": 1001,
            "pid_sv_register": 24,
        },
        "pid": {"Kp": 20, "Ki": 0.01, "Kd": 3},
        "capabilities": ["heater", "fan", "drum"],
    },
    # WxA, WxA_coarse, WxA_IR, WxA_IR_Env — db2, INT(type=0)
    # BT=db2/38/INT, ET=db2/36/INT
    "giesen_wxa": {
        "display_name": "Giesen WxA / WxA IR",
        "brand": "Giesen",
        "models": ["WxA", "WxA IR", "WxA IR Env"],
        "protocol": "s7",
        "default_params": {
            "host": "192.168.2.180",
            "port": 102,
            "rack": 0,
            "slot": 0,
            "channels": [
                {"role": "BT", "db": 2, "offset": 38, "area": 6, "type": 0, "div": 0},
                {"role": "ET", "db": 2, "offset": 36, "area": 6, "type": 0, "div": 0},
                {
                    "role": "heater",
                    "db": 2,
                    "offset": 48,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
                # WxA aset에는 fan% 읽기 채널이 없다 (idx8/idx9 area=0).
                # 기존 db2/10은 PID SV 레지스터라 fan 매핑 제거.
                {"role": "drum", "db": 2, "offset": 18, "area": 6, "type": 0, "div": 0},
            ],
            "write_map": _GIESEN_DB2_WRITE_MAP,
        },
        "pid": {"Kp": 20, "Ki": 0.01, "Kd": 3},
        "capabilities": ["heater", "drum"],
    },
    # WxA+, WxA+ IR, WxA+ IR Env — db4, REAL(type=1)
    # BT=db4/10/REAL, ET=db4/6/REAL (WxA와 DB 번호, 오프셋, 타입 모두 다름)
    "giesen_wxa_plus": {
        "display_name": "Giesen WxA+ / WxA+ IR",
        "brand": "Giesen",
        "models": ["WxA+", "WxA+ IR", "WxA+ IR Env"],
        "protocol": "s7",
        "default_params": {
            "host": "192.168.2.180",
            "port": 102,
            "rack": 0,
            "slot": 0,
            "channels": [
                {"role": "BT", "db": 4, "offset": 10, "area": 6, "type": 1, "div": 0},
                {"role": "ET", "db": 4, "offset": 6, "area": 6, "type": 1, "div": 0},
                # WxA+는 피드백이 db4에 있다 (다른 Giesen은 db2/48).
                # aset 채널 idx2 = db4/18 = extraname1[0]={3} = heater %
                {
                    "role": "heater",
                    "db": 4,
                    "offset": 18,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
                # WxA+ aset에도 fan% 읽기 채널이 없다. db2/10은 PID SV — fan 매핑 제거.
                {"role": "drum", "db": 2, "offset": 18, "area": 6, "type": 0, "div": 0},
            ],
            "write_map": _GIESEN_DB2_WRITE_MAP,
        },
        "pid": {"Kp": 20, "Ki": 0.01, "Kd": 3},
        "capabilities": ["heater", "drum"],
    },
    # -----------------------------------------------------------------------
    # Bühler Roastmaster — S7 read-only (no control write in Artisan presets)
    # 출처: artisan/src/includes/Machines/Bühler/*.aset + canvas.py etypesdefault
    # Artisan type: 0=INT 1=FLOAT 2=FLOAT2INT → FC type: 0=int 1=float
    # BT ← ch1 (idx0). ETname="BT SP" names ch2 (idx1), which is not a measurement.
    # superseded_bt: 예전 기본 BT(= ch2). 저장된 머신이 이 값이면 manager가 새 기본값을 쓴다.
    # ET ← IT (inlet/burner °C; Artisan has no ET)
    # fan ← Air = extraname {0} (etype0); drum ← Drum = extraname {1} (etype1)
    #   quantifiersource event0←ch{0}, event1←ch{1}; etypesdefault=[Air,Drum,Damper,Burner]
    # -----------------------------------------------------------------------
    # RM20 Simatic — DB1604 floats; state DB1061 not registered (legacy FW issues)
    "buhler_rm20_simatic": {
        "display_name": "Bühler Roastmaster RM20 Simatic",
        "brand": "Bühler",
        "models": ["RM20 Simatic"],
        "protocol": "s7",
        "default_params": {
            "host": "192.168.1.10",
            "port": 102,
            "rack": 0,
            "slot": 1,
            "superseded_bt": {"db": 1604, "offset": 78},
            "channels": [
                {"role": "BT", "db": 1604, "offset": 16, "area": 6, "type": 1, "div": 0},
                {"role": "ET", "db": 1604, "offset": 12, "area": 6, "type": 1, "div": 0},
                {"role": "fan", "db": 1604, "offset": 24, "area": 6, "type": 1, "div": 0},
                {"role": "drum", "db": 1604, "offset": 8, "area": 6, "type": 1, "div": 0},
            ],
        },
        "pid": None,
        "capabilities": [],
    },
    # RM20 Simatic Legacy — same read map as Simatic (state channel disabled in Artisan)
    "buhler_rm20_simatic_legacy": {
        "display_name": "Bühler Roastmaster RM20 Simatic Legacy",
        "brand": "Bühler",
        "models": ["RM20 Simatic Legacy"],
        "protocol": "s7",
        "default_params": {
            "host": "192.168.1.10",
            "port": 102,
            "rack": 0,
            "slot": 1,
            "superseded_bt": {"db": 1604, "offset": 78},
            "channels": [
                {"role": "BT", "db": 1604, "offset": 16, "area": 6, "type": 1, "div": 0},
                {"role": "ET", "db": 1604, "offset": 12, "area": 6, "type": 1, "div": 0},
                {"role": "fan", "db": 1604, "offset": 24, "area": 6, "type": 1, "div": 0},
                {"role": "drum", "db": 1604, "offset": 8, "area": 6, "type": 1, "div": 0},
            ],
        },
        "pid": None,
        "capabilities": [],
    },
    # RM20 Playone — DB1606
    "buhler_rm20_playone": {
        "display_name": "Bühler Roastmaster RM20 Playone",
        "brand": "Bühler",
        "models": ["RM20 Playone"],
        "protocol": "s7",
        "default_params": {
            "host": "192.168.1.10",
            "port": 102,
            "rack": 0,
            "slot": 1,
            "superseded_bt": {"db": 1606, "offset": 214},
            "channels": [
                {"role": "BT", "db": 1606, "offset": 244, "area": 6, "type": 1, "div": 0},
                {"role": "ET", "db": 1606, "offset": 240, "area": 6, "type": 1, "div": 0},
                {"role": "fan", "db": 1606, "offset": 232, "area": 6, "type": 1, "div": 0},
                {"role": "drum", "db": 1606, "offset": 228, "area": 6, "type": 1, "div": 0},
            ],
        },
        "pid": None,
        "capabilities": [],
    },
    # RM60 / RM120 / RM240
    "buhler_rm60_240": {
        "display_name": "Bühler Roastmaster RM60 / RM120 / RM240",
        "brand": "Bühler",
        "models": ["RM60", "RM120", "RM240"],
        "protocol": "s7",
        "default_params": {
            "host": "192.168.1.10",
            "port": 102,
            "rack": 0,
            "slot": 1,
            "superseded_bt": {"db": 1630, "offset": 346},
            "channels": [
                {"role": "BT", "db": 84, "offset": 8, "area": 6, "type": 1, "div": 0},
                {"role": "ET", "db": 84, "offset": 100, "area": 6, "type": 1, "div": 0},
                {"role": "fan", "db": 84, "offset": 20, "area": 6, "type": 1, "div": 0},
                {"role": "drum", "db": 84, "offset": 0, "area": 6, "type": 1, "div": 0},
            ],
        },
        "pid": None,
        "capabilities": [],
    },
    # -----------------------------------------------------------------------
    # Probat — S7 (2개), WebSocket (2개), MODBUS (2개)
    # 출처: Probat/*.aset
    # PID: 없음 (Probat 자체 PID 사용)
    # -----------------------------------------------------------------------
    # G_UG (S7) — db100
    # BT=db100/4/INT, ET=db100/8/INT
    "probat_gug_s7": {
        "display_name": "Probat G / UG (S7)",
        "brand": "Probat",
        "models": ["G Series", "UG Series"],
        "protocol": "s7",
        "default_params": {
            "host": "10.32.176.124",
            "port": 102,
            "rack": 0,
            "slot": 0,
            "channels": [
                {"role": "BT", "db": 100, "offset": 4, "area": 6, "type": 1, "div": 0},
                {"role": "ET", "db": 100, "offset": 8, "area": 6, "type": 1, "div": 0},
                # aset: db100/0은 IT(REAL °C, 0/4/8 온도 3형제) — heater 아님.
                # heater=Burner {3}=db100/28, drum={1}=db100/22, fan=Air {0}=db100/30 (전부 INT).
                {
                    "role": "heater",
                    "db": 100,
                    "offset": 28,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
                {
                    "role": "fan",
                    "db": 100,
                    "offset": 30,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
                {
                    "role": "drum",
                    "db": 100,
                    "offset": 22,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
                {"role": "inlet", "label": "Inlet", "unit": "°C", "db": 100, "offset": 0, "area": 6, "type": 1, "div": 0},
            ],
        },
        "pid": None,
        "capabilities": ["heater", "fan", "drum"],
    },
    # G_UG_control (S7) — db200 (G_UG와 DB 번호, 오프셋 완전히 다름)
    # BT=db200/18/INT, ET=db200/22/INT
    # div[6]=2 (채널 6번 스케일링 있음)
    "probat_gug_control_s7": {
        "display_name": "Probat G / UG Control (S7)",
        "brand": "Probat",
        "models": ["G_UG_control"],
        "protocol": "s7",
        "default_params": {
            "host": "10.32.176.124",
            "port": 102,
            "rack": 0,
            "slot": 0,
            "channels": [
                {"role": "BT", "db": 200, "offset": 18, "area": 6, "type": 1, "div": 0},
                {"role": "ET", "db": 200, "offset": 22, "area": 6, "type": 1, "div": 0},
                # aset: db200/14=IT, db200/30=AT (REAL °C, 14/18/22/30 온도 4형제) — 게이지 아님.
                # 80/64는 명령 셀(aset 슬라이더와 같은 주소)이라 피드백이 아니다. 실측은 82/66.
                # drum={1}=db200/72는 실측 셀이 알려져 있지 않다 (전부 INT).
                {
                    "role": "heater",
                    "db": 200,
                    "offset": 82,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
                {
                    "role": "fan",
                    "db": 200,
                    "offset": 66,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
                {
                    "role": "drum",
                    "db": 200,
                    "offset": 72,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                },
                {
                    "role": "extra",
                    "db": 200,
                    "offset": 44,
                    "area": 6,
                    "type": 0,
                    "div": 2,
                },
                {"role": "inlet", "label": "Inlet", "unit": "°C", "db": 200, "offset": 14, "area": 6, "type": 1, "div": 0},
            ],
            # aset ON/SAMPLING: setDBbool(200,116,0,True), OFF: False. 비트 1 = 원격 활성.
            "control_session": {"db": 200, "offset": 116, "bit": 0, "value": True, "release": False, "active_bit": 1},
            # Artisan G_UG_control.aset slidercommands.
            # air=db200/64, drum=db200/72, burner=db200/80.
            # db200/96(세 번째 슬라이더)는 역할이 확정되지 않아 쓰지 않는다.
            "write_map": {
                "fan": {
                    "db": 200,
                    "offset": 64,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                    "min": 25,
                    "max": 100,
                    "unit": "%",
                },
                "drum": {
                    "db": 200,
                    "offset": 72,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                    "min": 25,
                    "max": 60,
                    "unit": "RPM",
                },
                "heater": {
                    "db": 200,
                    "offset": 80,
                    "area": 6,
                    "type": 0,
                    "div": 0,
                    "min": 0,
                    "max": 100,
                    "unit": "%",
                },
            },
        },
        "pid": None,
        "capabilities": ["heater", "fan", "drum"],
    },
    # G_UG_WebSockets + P_Series_III — WebSocket, 동일한 channel_nodes
    "probat_ws": {
        "display_name": "Probat G / UG / P-Series (WebSocket)",
        "brand": "Probat",
        "models": ["G_UG WebSockets", "P Series III"],
        "protocol": "probat_ws",
        "default_params": {
            "host": "127.0.0.1",
            "port": 80,
            "channel_nodes": {
                "BT": "beanTemp",
                # ET = exhaust like Firescope and Cropster. Artisan G_UG_WebSockets.aset
                # uses ambientTemp as ET, so it stays visible as an extra channel.
                "ET": "exhaustAirTemp",
                "heater": "burner",
                "fan": "exhaustFan",
                "drum": "drum",
                "AT": "intakeAirTemp",
                "ambient_AT": "ambientTemp",
                "cooling_AT": "coolingAirTemp",
            },
            # Artisan G_UG_WebSockets.aset / P_Series_III.aset slidercommands.
            "write_map": {
                "fan": {"node": "exhaustFan", "min": 0, "max": 100, "unit": "%"},
                "drum": {"node": "drum", "min": 0, "max": 100, "unit": "%"},
                "heater": {"node": "burner", "min": 0, "max": 100, "unit": "%"},
            },
        },
        "pid": None,
        "capabilities": ["heater", "fan", "drum"],
    },
    # Sample_Roaster — WebSocket, channel_nodes 일부 비어있음
    "probat_sample_ws": {
        "display_name": "Probat Sample Roaster (WebSocket)",
        "brand": "Probat",
        "models": ["Sample Roaster"],
        "protocol": "probat_ws",
        "default_params": {
            "host": "127.0.0.1",
            "port": 80,
            "channel_nodes": {
                "BT": "beanTemp",
                "ET": "exhaustAirTemp",
                "heater": "burner",
            },
            # Artisan Sample_Roaster.aset: burner 슬라이더만 보인다.
            "write_map": {
                "heater": {"node": "burner", "min": 0, "max": 100, "unit": "%"},
            },
        },
        "pid": None,
        "capabilities": ["heater"],
    },
    # Probatone — MODBUS RTU, BT만 읽힘 (ET deviceId=0 → 비활성)
    # BT: register=12392, func=3, float=false, div=2(÷100), unit_id=1
    "probat_probatone": {
        "display_name": "Probat Probatone",
        "brand": "Probat",
        "models": ["Probatone"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "127.0.0.1",
            "port": 502,
            "comport": "",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "modbus_registers": {
                "BT": {
                    "register": 12392,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 2,
                    "mode": "C",
                },
                "ET": None,  # 비활성
            },
            "version_channels": {
                # Cropster ProbatPlcSource: 12442 ≥ 11 = Beckhoff v4.1 (Probatone 5/12/25), ET 12393 ÷100.
                # v4.0(Beckhoff/Wago)은 ET가 없다. Artisan Probatone 7"의 ET 주소와 같다.
                "register": 12442,
                "unit_id": 1,
                "min": 11,
                "channels": {
                    "ET": {"register": 12393, "func": 3, "unit_id": 1, "float": False, "div": 2, "mode": "C"},
                },
            },
        },
        "pid": None,
        "capabilities": [],
    },
    # Probatone 화력 쓰기. Artisan Probat/Probatone.aset 그대로:
    # ON mwrite(1,12288,65532,2) / OFF mwrite(1,12288,65532,3) / Sampling read(1,12390)→writeSingle(1,12289)
    # 화력 슬라이더 writeSingle(1,12290,{}×100);mwrite(1,12318,65531,4). PLC 없는 기종은 읽기 전용 프리셋을 쓴다.
    "probat_probatone_control": {
        "display_name": "Probat Probatone (control)",
        "brand": "Probat",
        "models": ["Probatone"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "127.0.0.1",
            "port": 502,
            "comport": "",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "modbus_registers": {
                "BT": {
                    "register": 12392,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 2,
                    "mode": "C",
                },
                "ET": None,
            },
            "version_channels": {
                # Cropster ProbatPlcSource: 12442 ≥ 11 = Beckhoff v4.1 (Probatone 5/12/25), ET 12393 ÷100.
                # v4.0(Beckhoff/Wago)은 ET가 없다. Artisan Probatone 7"의 ET 주소와 같다.
                "register": 12442,
                "unit_id": 1,
                "min": 11,
                "channels": {
                    "ET": {"register": 12393, "func": 3, "unit_id": 1, "float": False, "div": 2, "mode": "C"},
                },
            },
            "connect_writes": [{"register": 12288, "unit_id": 1, "and": 65532, "or": 2}],
            "disconnect_writes": [{"register": 12288, "unit_id": 1, "and": 65532, "or": 3}],
            "watchdog": {"read": 12390, "write": 12289, "unit_id": 1},
            "write_map": {
                "heater": {
                    "register": 12290,
                    "unit_id": 1,
                    "single": True,
                    "multiplier": 100,
                    "min": 0,
                    "max": 100,
                    "unit": "%",
                    "then_mask": {"register": 12318, "unit_id": 1, "and": 65531, "or": 4},
                },
            },
        },
        "pid": None,
        "capabilities": ["heater"],
    },
    # Probatone 7'' — ET register가 Probatone과 다름 (12393, div=2)
    # BT: register=12392, ET: register=12393, func=3, div=2(÷100), unit_id=1
    "probat_probatone_7": {
        "display_name": 'Probat Probatone 7"',
        "brand": "Probat",
        "models": ['Probatone 7"'],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "127.0.0.1",
            "port": 502,
            "comport": "",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "modbus_registers": {
                "BT": {
                    "register": 12392,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 2,
                    "mode": "C",
                },
                "ET": {
                    "register": 12393,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 2,
                    "mode": "C",
                },
            },
        },
        "pid": None,
        "capabilities": [],
    },
    # -----------------------------------------------------------------------
    # Kaleido — kaleido.py 전용 드라이버 (id=138)
    # 출처: Kaleido/Network.aset, Serial.aset
    # PID: Kp=15, Ki=0.07, Kd=0.06 (전 모델 동일)
    # Legacy(id=19)는 ArduinoTC4 드라이버로 미지원
    # -----------------------------------------------------------------------
    "kaleido": {
        "display_name": "Kaleido",
        "brand": "Kaleido",
        "models": ["M2", "M6", "M10", "M15", "M30", "Network", "Serial"],
        "protocol": "kaleido",
        "default_params": {
            "mode": "TCP",
            "host": "127.0.0.1",
            "port": 80,
            "path": "ws",
            "comport": "",
            "baudrate": 57600,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
        },
        "pid": {"Kp": 15, "Ki": 0.07, "Kd": 0.06},
        "capabilities": ["heater", "fan", "drum"],
    },
    # -----------------------------------------------------------------------
    # Aillio Bullet R2 Pro — USB for RoasTime, read-only BT/ET.
    # -----------------------------------------------------------------------
    "aillio_r2": {
        "display_name": "Aillio Bullet R2 Pro (USB)",
        "brand": "Aillio",
        "models": ["Bullet R2 Pro"],
        "protocol": "aillio_r2",
        "default_params": {},
        "pid": None,
        "capabilities": [],
    },
    # Santoker RX5 Master — Bluetooth LE / WiFi TCP, read-only BT/ET.
    "santoker_rx": {
        "display_name": "Santoker RX5 Master (Bluetooth / WiFi)",
        "brand": "Santoker",
        "models": ["RX5 Master"],
        "protocol": "santoker_rx",
        "default_params": {"mode": "ble", "address": "", "host": "10.10.100.254", "port": 20001},
        "pid": None,
        "capabilities": [],
    },
    # Santoker R 시리즈 USB — center301.py (Artisan id=9 CENTER301)
    # 출처: Santoker/R_Series_USB.aset (v4.2.0) — 9600 8N1, timeout 0.4, Delay 2000
    # 읽기 전용(BT/ET). 화력·팬·드럼 피드백 없음. 실기 미확인 (WS-3/R3 포함).
    # 같은 R 시리즈라도 Fuji PXR/PXF 장착 기기는 Custom Modbus로 연결한다.
    "santoker_r_usb": {
        "display_name": "Santoker R Series USB",
        "brand": "Santoker",
        "models": ["R Series", "WS-3", "R3"],
        "protocol": "center301",
        "default_params": {
            "comport": "",
            "baudrate": 9600,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
        },
        "pid": None,
        "capabilities": [],
    },
    # -----------------------------------------------------------------------
    # Diedrich — MODBUS (CR/DR) + Phidget (Data Logging)
    # 출처: Artisan Diedrich/CR.aset, DR.aset (master 4ff0cb7). 둘은 host만 다르다.
    # PID: 없음. 배출·호퍼·드럼 쓰기는 aset에 없다.
    # 슬라이더가 기준이다. 추가 곡선 제목 {0}/Air 는 레지스터 6, {3}/Burner 는
    # 레지스터 7이라 제목과 주소가 어긋나 있다.
    #   화력 slidercommands writeSingle(1,6), quantifier source = reg 6
    #   배기 slidercommands writeSingle(1,7), quantifier source = reg 7
    #   둘 다 INT16 0–100, offset 0. 4/6 Sensor Phidget 프리셋은 쓰기 없음.
    # -----------------------------------------------------------------------
    # CR — TCP port=8010(비표준), RTU 115200
    # BT: register=0, ET: register=4, func=3(Holding), float=True(32-bit IEEE), unit_id=1
    # 주의: 값이 °F로 읽힘 → ModbusAdapter에서 °C 변환 필요
    "diedrich_cr": {
        "display_name": "Diedrich CR",
        "brand": "Diedrich",
        "models": ["CR"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "192.168.251.202",  # Artisan CR.aset 125.135.119.211 is a KORNET public IP; DR.aset and Cropster use this LAN address
            "port": 8010,
            "comport": "",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "modbus_registers": {
                "BT": {
                    "register": 0,
                    "func": 3,
                    "unit_id": 1,
                    "float": True,
                    "div": 0,
                    "mode": "F",
                },
                "ET": {
                    "register": 4,
                    "func": 3,
                    "unit_id": 1,
                    "float": True,
                    "div": 0,
                    "mode": "F",
                },
                "inlet": {
                    "label": "Inlet",
                    "unit": "°C",
                    "register": 2,
                    "func": 3,
                    "unit_id": 1,
                    "float": True,
                    "div": 0,
                    "mode": "F",
                },
                "heater": dict(_DIEDRICH_PERCENT_READ),
                "fan": {**_DIEDRICH_PERCENT_READ, "register": 7},
            },
            "write_map": {
                "heater": dict(_DIEDRICH_PERCENT_WRITE),
                "fan": {**_DIEDRICH_PERCENT_WRITE, "register": 7},
            },
        },
        "pid": None,
        "capabilities": ["heater", "fan"],
    },
    # DR — CR과 레지스터 동일, default host만 다름
    "diedrich_dr": {
        "display_name": "Diedrich DR",
        "brand": "Diedrich",
        "models": ["DR"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "192.168.251.202",
            "port": 8010,
            "comport": "",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "modbus_registers": {
                "BT": {
                    "register": 0,
                    "func": 3,
                    "unit_id": 1,
                    "float": True,
                    "div": 0,
                    "mode": "F",
                },
                "ET": {
                    "register": 4,
                    "func": 3,
                    "unit_id": 1,
                    "float": True,
                    "div": 0,
                    "mode": "F",
                },
                "inlet": {
                    "label": "Inlet",
                    "unit": "°C",
                    "register": 2,
                    "func": 3,
                    "unit_id": 1,
                    "float": True,
                    "div": 0,
                    "mode": "F",
                },
                "heater": dict(_DIEDRICH_PERCENT_READ),
                "fan": {**_DIEDRICH_PERCENT_READ, "register": 7},
            },
            "write_map": {
                "heater": dict(_DIEDRICH_PERCENT_WRITE),
                "fan": {**_DIEDRICH_PERCENT_WRITE, "register": 7},
            },
        },
        "pid": None,
        "capabilities": ["heater", "fan"],
    },
    # Nordic — 출처: Artisan Nordic/PLC.aset, DeltaDTA.aset, DeltaDTK.aset (2026-04-13).
    # PLC: Modbus TCP. BT/ET는 Delta 컨트롤러 PV(unit 5/6, ÷10). 공기·드럼·화력 %는 unit 4에서
    # 읽고(4608/4613/4659, aset quantifier 소스) 다른 레지스터에 쓴다(4648/4646/4651).
    # 공기·드럼 슬라이더 하한 30. 실기 미검증.
    "nordic_plc": {
        "display_name": "Nordic PLC",
        "brand": "Nordic",
        "models": ["PLC"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "192.168.97.7",
            "port": 8888,
            "comport": "",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "modbus_registers": {
                "BT": {**_NORDIC_PV_READ, "unit_id": 5},
                "ET": {**_NORDIC_PV_READ, "unit_id": 6},
                "heater": {**_NORDIC_PERCENT_READ, "register": 4659},
            },
            # 읽기 전용: 팬 4608·드럼 4613 배정이 Artisan 조절 설정과 Cropster 상수·Artisan 곡선 이름에서 반대다.
            # 쓰기 4651/4648/4646도 같은 묶음이라 실기 확인 전에는 붙이지 않는다.
        },
        "pid": None,
        "capabilities": ["heater"],
    },
    # Delta DTA/DTK 온도 컨트롤러 2대(BT unit 2, ET unit 1). Modbus ASCII 9600 7E1, PV ÷10. 읽기만.
    "nordic_delta_dta": {
        "display_name": "Nordic Delta DTA",
        "brand": "Nordic",
        "models": ["Delta DTA"],
        "protocol": "modbus",
        "default_params": {
            **_NORDIC_DELTA_SERIAL,
            "modbus_registers": {
                "BT": {**_NORDIC_PV_READ, "unit_id": 2},
                "ET": {**_NORDIC_PV_READ, "unit_id": 1},
            },
        },
        "pid": None,
        "capabilities": [],
    },
    "nordic_delta_dtk": {
        "display_name": "Nordic Delta DTK",
        "brand": "Nordic",
        "models": ["Delta DTK"],
        "protocol": "modbus",
        "default_params": {
            **_NORDIC_DELTA_SERIAL,
            "modbus_registers": {
                "BT": {**_NORDIC_PV_READ, "register": 4096, "unit_id": 2},
                "ET": {**_NORDIC_PV_READ, "register": 4096, "unit_id": 1},
            },
        },
        "pid": None,
        "capabilities": [],
    },
    # 4/6 Sensor Data Logging — id=34, Phidget 1048 사용. 쓰기 없음.
    "diedrich_phidget_4ch": {
        "display_name": "Diedrich 4-Sensor Data Logging",
        "brand": "Diedrich",
        "models": ["4 Sensor Data Logging"],
        "protocol": "phidget",
        "default_params": {
            "device_type": "1048",
            "channel_bt": 0,
            "channel_et": 1,
            "serial_number": None,
        },
        "pid": None,
        "capabilities": [],
    },
    "diedrich_phidget_6ch": {
        "display_name": "Diedrich 6-Sensor Data Logging",
        "brand": "Diedrich",
        "models": ["6 Sensor Data Logging", "6 Sensor Data Logging Pre-2018"],
        "protocol": "phidget",
        "default_params": {
            "device_type": "1048",
            "channel_bt": 0,
            "channel_et": 1,
            "serial_number": None,
        },
        "pid": None,
        "capabilities": [],
    },
    # Besca/BSC_{manual_v1,manual_v2,automatic,full_automatic}.aset, Artisan 4f08875d09dd.
    "besca_bsc_manual_v1": {
        "display_name": "BESCA 15 (Manual USB v1)",
        "brand": "Besca",
        "models": ["BSC 15 Manual USB v1"],
        "protocol": "modbus",
        "default_params": {
            "mode": "rtu",
            "host": "10.0.0.9",
            "port": 502,
            "comport": "",
            "baudrate": 9600,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 3,
            "word_order": "little",
            "modbus_registers": {
                "BT": {"register": 0, "func": 4, "unit_id": 1, "float": False, "div": 1, "mode": "C"},
                "ET": {"register": 0, "func": 4, "unit_id": 2, "float": False, "div": 1, "mode": "C"},
            },
        },
        "pid": None,
        "capabilities": [],
    },
    "besca_bsc_manual_v2": {
        "display_name": "BESCA 15 (Manual USB v2)",
        "brand": "Besca",
        "models": ["BSC 15 Manual USB v2 (Touch)"],
        "protocol": "modbus",
        "default_params": {
            "mode": "rtu",
            "host": "10.0.0.9",
            "port": 502,
            "comport": "",
            "baudrate": 9600,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 3,
            "word_order": "little",
            "modbus_registers": {
                "BT": {"register": 45, "func": 3, "unit_id": 1, "float": False, "div": 1, "mode": "C"},
                "ET": {"register": 46, "func": 3, "unit_id": 1, "float": False, "div": 1, "mode": "C"},
            },
        },
        "pid": None,
        "capabilities": [],
    },
    "besca_bsc_automatic": {
        "display_name": "BESCA 15 (Automatic LAN)",
        "brand": "Besca",
        "models": ["BSC 15 Automatic / Full Automatic"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "10.0.0.9",
            "port": 502,
            "comport": "COM5",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "word_order": "little",
            "modbus_registers": {
                "BT": {"register": 6, "func": 3, "unit_id": 1, "float": False, "div": 1, "mode": "C"},
                "ET": {"register": 7, "func": 3, "unit_id": 1, "float": False, "div": 1, "mode": "C"},
            },
        },
        "pid": None,
        "capabilities": [],
    },
    # Coffee-Tech/Ghibli_{USB,Touch}.aset, Artisan 4f08875d09dd.
    # USB SV is a drum heat limit, not burner power. Touch control needs current firmware.
    "coffeetech_ghibli_usb": {
        "display_name": "Coffee-Tech Ghibli 15 (USB)",
        "brand": "Coffee-Tech",
        "models": ["Ghibli 15 USB"],
        "protocol": "modbus",
        "default_params": {
            "mode": "rtu",
            "host": "127.0.0.1",
            "port": 502,
            "comport": "",
            "baudrate": 9600,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 2,
            "word_order": "little",
            "modbus_registers": {
                "BT": {"register": 0, "func": 4, "unit_id": 11, "float": False, "div": 1, "mode": "C"},
                # Some Ghibli machines report drum temperature on this ET channel.
                "ET": {"register": 0, "func": 4, "unit_id": 12, "float": False, "div": 1, "mode": "C"},
                "temperature_setpoint": {"label": "Drum heat limit (SV)", "unit": "°C", "register": 4, "func": 3, "unit_id": 12, "float": False, "div": 1, "mode": "C"},
                "fan": {"register": 8451, "func": 3, "unit_id": 2, "float": False, "div": 2, "mode": "", "unit": "", "preserve_precision": True},
                "drum": {"register": 8451, "func": 3, "unit_id": 1, "float": False, "div": 2, "mode": "", "unit": "", "preserve_precision": True},
            },
        },
        # Trusted registry-only spec: saved connection params cannot change this machine limit.
        "temperature_setpoint_control": {"register": 5, "unit_id": 12, "single": True, "multiplier": 10, "min": 0, "max": 480, "unit": "C"},
        "pid": None,
        "capabilities": ["fan", "drum"],
    },
    "coffeetech_ghibli_touch": {
        "display_name": "Coffee-Tech Ghibli 15 (Touch)",
        "brand": "Coffee-Tech",
        "models": ["Ghibli 15 Touch"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "192.168.1.27",
            "port": 502,
            "comport": "COM5",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "word_order": "big",
            "modbus_registers": {
                "BT": {"register": 3, "func": 3, "unit_id": 1, "float": True, "div": 0, "mode": "C"},
                "ET": {"register": 1, "func": 3, "unit_id": 1, "float": True, "div": 0, "mode": "C"},
                "heater": {"register": 15, "func": 3, "unit_id": 1, "float": True, "div": 0, "mode": "", "unit": "%"},
                "temperature_setpoint": {"label": "SV", "unit": "°C", "register": 13, "func": 3, "unit_id": 1, "float": True, "div": 0, "mode": "C"},
                "fan": {"register": 11, "func": 3, "unit_id": 1, "float": True, "div": 0, "mode": "", "unit": "Hz"},
                "drum": {"register": 9, "func": 3, "unit_id": 1, "float": True, "div": 0, "mode": "", "unit": "Hz"},
            },
            "write_map": {
                "heater": {"register": 7, "unit_id": 1, "float": True, "min": 0, "max": 100, "unit": "%"},
                "fan": {"register": 11, "unit_id": 1, "float": True, "min": 30, "max": 70, "unit": "Hz"},
                "drum": {"register": 9, "unit_id": 1, "float": True, "min": 30, "max": 70, "unit": "Hz"},
            },
        },
        "pid": None,
        "capabilities": ["heater", "fan", "drum"],
    },
    # -----------------------------------------------------------------------
    # Coffeetool R — MODBUS TCP. 출처: Coffeetool/R.aset + Cropster 5.13.2 CoffeetoolPlcSource (일치).
    # 전부 FLOAT32 2워드, low word 먼저. 0=버너 온도, 2=ET, 4=BT, 6=화력, 8=풍량, 10=드럼.
    # 쓰기 writeWord(1,6|8|10,{}) 0–100%, 피드백은 같은 주소.
    # 함정: aset 곡선 이름은 6="{1}"(Drum), 10="{3}"(Burner)로 뒤바뀌어 있다. 쓰기 주소와
    # quantifier(Burner→6, Drum→10), Cropster(gas 6, drum 10)가 맞는 쪽이다.
    # -----------------------------------------------------------------------
    "coffeetool_r": {
        "display_name": "Coffeetool R",
        "brand": "Coffeetool",
        "models": ["R"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "192.168.1.200",
            "port": 502,
            "comport": "COM5",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "word_order": "little",
            "modbus_registers": {
                "BT": {"register": 4, "func": 3, "unit_id": 1, "float": True, "div": 0, "mode": "C"},
                "ET": {"register": 2, "func": 3, "unit_id": 1, "float": True, "div": 0, "mode": "C"},
                "heater": {"register": 6, "func": 3, "unit_id": 1, "float": True, "div": 0, "mode": "", "unit": "%"},
                "fan": {"register": 8, "func": 3, "unit_id": 1, "float": True, "div": 0, "mode": "", "unit": "%"},
                "drum": {"register": 10, "func": 3, "unit_id": 1, "float": True, "div": 0, "mode": "", "unit": "%"},
                "burner_temp": {"label": "Burner Temp", "unit": "°C", "register": 0, "func": 3, "unit_id": 1, "float": True, "div": 0, "mode": "C"},
            },
            "write_map": {
                "heater": {"register": 6, "unit_id": 1, "float": True, "min": 0, "max": 100, "unit": "%"},
                "fan": {"register": 8, "unit_id": 1, "float": True, "min": 0, "max": 100, "unit": "%"},
                "drum": {"register": 10, "unit_id": 1, "float": True, "min": 0, "max": 100, "unit": "%"},
            },
        },
        "pid": None,
        "capabilities": ["heater", "fan", "drum"],
    },
    # -----------------------------------------------------------------------
    # Easyster — MODBUS (2개 항목)
    # 출처: Easyster/*.aset
    # PID: 없음
    # -----------------------------------------------------------------------
    # 2Temp, 3Temp, AirPressure — baudrate=9600, port=502
    # 핵심: BT와 ET가 같은 레지스터(1000)인데 unit_id(slave address)로 구분
    # BT: register=1000, func=4(Input), unit_id=1, div=1(÷10)
    # ET: register=1000, func=4(Input), unit_id=2, div=1(÷10)
    "easyster": {
        "display_name": "Easyster (Standard)",
        "brand": "Easyster",
        "models": ["2Temp", "3Temp", "AirPressure"],
        "protocol": "modbus",
        "default_params": {
            "mode": "rtu",
            "host": "127.0.0.1",
            "port": 502,
            "comport": "",
            "baudrate": 9600,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 2,
            "interval": 1,
            "word_order": "big",
            "modbus_registers": {
                "BT": {
                    "register": 1000,
                    "func": 4,
                    "unit_id": 1,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
                "ET": {
                    "register": 1000,
                    "func": 4,
                    "unit_id": 2,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
            },
        },
        "pid": None,
        "capabilities": [],
    },
    # Smart — host/port/baudrate 완전히 다름, 레지스터도 다름
    # BT: register=3, ET: register=4, func=3(Holding), unit_id=1, div=1(÷10)
    "easyster_smart": {
        "display_name": "Easyster Smart",
        "brand": "Easyster",
        "models": ["Smart"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "192.168.0.2",
            "port": 3000,
            "comport": "",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "modbus_registers": {
                "BT": {
                    "register": 3,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
                "ET": {
                    "register": 4,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
                # Smart.aset input4={3}, input6={0}, input5={1}, input3=Pa(÷10).
                "heater": _easyster_read(2, "%"),
                "fan": _easyster_read(1, "%"),
                "drum": _easyster_read(0, "RPM"),
                "pressure": {**_easyster_read(5, "Pa", div=1), "label": "Pressure"},
            },
            # 쓰기 주소 = 읽기 주소 + 6. fan·drum 범위는 TYPE 30 사용설명서 조작 방법.
            "write_map": {
                "heater": {"register": 8, "unit_id": 1, "single": True, "min": 0, "max": 100, "unit": "%"},
                "fan": {"register": 7, "unit_id": 1, "single": True, "min": 10, "max": 100, "unit": "%"},
                "drum": {"register": 6, "unit_id": 1, "single": True, "min": 10, "max": 90, "unit": "RPM"},
            },
        },
        "pid": None,
        "capabilities": ["heater", "fan", "drum"],
    },
    # -----------------------------------------------------------------------
    # Proaster — MODBUS (2개 항목)
    # 출처: Proaster/*.aset
    # PID: 없음
    # -----------------------------------------------------------------------
    # 2Temp, 3Temp, AirPressure — Easyster와 레지스터 동일
    # BT: register=1000, func=4(Input), unit_id=1, div=1(÷10)
    # ET: register=1000, func=4(Input), unit_id=2, div=1(÷10)
    "proaster": {
        "display_name": "Proaster (Standard)",
        "brand": "Proaster",
        "models": ["2Temp", "3Temp", "AirPressure"],
        "protocol": "modbus",
        "default_params": {
            "mode": "rtu",
            "host": "127.0.0.1",
            "port": 502,
            "comport": "",
            "baudrate": 9600,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 2,
            "interval": 1,
            "word_order": "big",
            "modbus_registers": {
                "BT": {
                    "register": 1000,
                    "func": 4,
                    "unit_id": 1,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
                "ET": {
                    "register": 1000,
                    "func": 4,
                    "unit_id": 2,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
            },
        },
        "pid": None,
        "capabilities": [],
    },
    # THCR-01A — baudrate=38400, 레지스터 완전히 다름
    # BT: register=0, ET: register=2, func=4(Input), unit_id=1, div=0
    "proaster_thcr01a": {
        "display_name": "Proaster THCR-01A",
        "brand": "Proaster",
        "models": ["THCR-01A"],
        "protocol": "modbus",
        "default_params": {
            "mode": "rtu",
            "host": "127.0.0.1",
            "port": 502,
            "comport": "",
            "baudrate": 38400,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "word_order": "big",
            "modbus_registers": {
                "BT": {
                    "register": 0,
                    "func": 4,
                    "unit_id": 1,
                    "float": False,
                    "div": 0,
                    "mode": "C",
                },
                "ET": {
                    "register": 2,
                    "func": 4,
                    "unit_id": 1,
                    "float": False,
                    "div": 0,
                    "mode": "C",
                },
            },
        },
        "pid": None,
        "capabilities": [],
    },
    # -----------------------------------------------------------------------
    # Trinitas — MODBUS (2개 항목: T2계열 / T7계열은 레지스터 맵이 완전히 다름)
    # 출처: TRINITAS/*.aset. 읽기만(Artisan에도 쓰기 없음). 공식 문서: 풍량은 일부 T2·모든 T7, 가스는 일부 T7, 단위 %.
    # PID: 없음
    # -----------------------------------------------------------------------
    # T2, T2_legacy — func=4(Input), register=1000, unit_id로 BT/ET 구분
    # Legacy는 별도 모델이 아니라 컨트롤러 세대 차이라 한 키로 둔다.
    # BT: unit_id=2 / ET: unit_id=1 (Easyster/Proaster와 unit_id 순서 반대!)
    # 풍량은 T2 Air에만 있다. 없는 기계에 읽기를 보내면 응답 없는 요청이 매 틱 BT 주기를
    # 3초로 늘린다(2026-12-05 고객 TSV). 그래서 풍량은 trinitas_t2_air에만 둔다.
    "trinitas_t2": {
        "display_name": "Trinitas T2",
        "brand": "Trinitas",
        "models": ["T2", "T2 Legacy"],
        "protocol": "modbus",
        "default_params": {**_TRINITAS_T2_PARAMS, "modbus_registers": dict(_TRINITAS_T2_TEMPS)},
        "pid": None,
        "capabilities": [],
    },
    # T2 Air — T2와 같은 BT/ET에 풍량 하나.
    "trinitas_t2_air": {
        "display_name": "Trinitas T2 Air",
        "brand": "Trinitas",
        "models": ["T2 Air"],
        "protocol": "modbus",
        "default_params": {
            **_TRINITAS_T2_PARAMS,
            "modbus_registers": {
                **_TRINITAS_T2_TEMPS,
                # T2_air.aset input3: register 106, FC3, unit 3, ÷10. 실기 미확인.
                "airflow": {**_trinitas_read(106, unit_id=3), "label": "Airflow"},
            },
        },
        "pid": None,
        "capabilities": [],
    },
    # T7, T7_gas, T7_legacy — func=3(Holding), 단일 unit_id=3, 레지스터 분리
    # BT: register=1, ET: register=0, unit_id=3 (T2와 완전히 다른 구조)
    # 풍량은 T7·T7_gas의 register 2(unit 3). T7_legacy 풍량(106, unit 10)과 T7_gas 가스(3)는
    # 따로 키를 만들어야 해서(Starter 서버 목록 migration) 아직 읽지 않는다.
    "trinitas_t7": {
        "display_name": "Trinitas T7",
        "brand": "Trinitas",
        "models": ["T7", "T7 Gas", "T7 Legacy"],
        "protocol": "modbus",
        "default_params": {
            "mode": "rtu",
            "host": "127.0.0.1",
            "port": 502,
            "comport": "",
            "baudrate": 9600,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "modbus_registers": {
                "BT": {
                    "register": 1,
                    "func": 3,
                    "unit_id": 3,
                    "float": False,
                    "div": 0,
                    "mode": "C",
                },
                "ET": {
                    "register": 0,
                    "func": 3,
                    "unit_id": 3,
                    "float": False,
                    "div": 0,
                    "mode": "C",
                },
                # T7.aset input3: register 2, FC3, unit 3, ÷10. 실기 미확인.
                "airflow": {**_trinitas_read(2, unit_id=3), "label": "Airflow"},
            },
        },
        "pid": None,
        "capabilities": [],
    },
    # -----------------------------------------------------------------------
    # Buja Roaster — MODBUS (4개 항목)
    # -----------------------------------------------------------------------
    "buja_smart_electric": {
        "display_name": "Buja Smart Electric",
        "brand": "Buja Roaster",
        "models": ["Smart Electric"],
        "protocol": "modbus",
        "default_params": {
            "mode": "rtu",
            "comport": "",
            "baudrate": 9600,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 2,
            "interval": 0.5,
            "modbus_registers": {
                "BT": {
                    "register": 1000,
                    "func": 4,
                    "unit_id": 1,
                    "float": False,
                    "div": 2,
                    "mode": "C",
                },
                "ET": {
                    "register": 1000,
                    "func": 4,
                    "unit_id": 2,
                    "float": False,
                    "div": 2,
                    "mode": "C",
                },
            },
        },
        "pid": None,
        "capabilities": [],
    },
    "buja_manual_hanyoung_nux": {
        "display_name": "Buja Manual (Hanyoung Nux)",
        "brand": "Buja Roaster",
        "models": ["Hanyoung Nux"],
        "protocol": "modbus",
        "default_params": {
            "mode": "rtu",
            "comport": "",
            "baudrate": 9600,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 0.5,
            "modbus_registers": {
                "BT": {
                    "register": 0,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
                "ET": {
                    "register": 0,
                    "func": 3,
                    "unit_id": 2,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
            },
        },
        "pid": None,
        "capabilities": [],
    },
    "buja_manual_autonics": {
        "display_name": "Buja Manual (Autonics)",
        "brand": "Buja Roaster",
        "models": ["Autonics"],
        "protocol": "modbus",
        "default_params": {
            "mode": "rtu",
            "comport": "",
            "baudrate": 9600,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 2,
            "interval": 0.5,
            "modbus_registers": {
                "BT": {
                    "register": 1000,
                    "func": 4,
                    "unit_id": 1,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
                "ET": {
                    "register": 1000,
                    "func": 4,
                    "unit_id": 2,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
            },
        },
        "pid": None,
        "capabilities": [],
    },
    "buja_smart_gas": {
        "display_name": "Buja Smart Gas",
        "brand": "Buja Roaster",
        "models": ["Smart Gas", "Smart Gas Control"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "192.168.10.220",
            "port": 502,
            "interval": 0.5,
            "modbus_registers": {
                "BT": {
                    "register": 19,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
                "ET": {
                    "register": 20,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
                "heater": {
                    "register": 21,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 0,
                    "mode": "C",
                },
                "fan": {
                    "register": 22,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 0,
                    "mode": "C",
                },
            },
        },
        "pid": None,
        "capabilities": [],
    },
    # -----------------------------------------------------------------------
    # Phidget — USB 센서 인터페이스 (범용)
    # 출처: Phidget/*.aset
    # PID: 없음 (읽기 전용)
    # -----------------------------------------------------------------------
    "phidget_tmp1101": {
        "display_name": "Phidget TMP1101 (4x TC)",
        "brand": "Phidget",
        "models": ["TMP1101"],
        "protocol": "phidget",
        "default_params": {
            "device_type": "TMP1101",
            "channel_bt": 0,
            "channel_et": 1,
            "serial_number": None,
        },
        "pid": None,
        "capabilities": [],
    },
    "phidget_tmp1200": {
        "display_name": "Phidget TMP1200 (1x RTD)",
        "brand": "Phidget",
        "models": ["TMP1200"],
        "protocol": "phidget",
        "default_params": {
            "device_type": "TMP1200",
            "channel_bt": 0,
            "channel_et": None,
            "serial_number": None,
        },
        "pid": None,
        "capabilities": [],
    },
    "phidget_tmp1202": {
        "display_name": "Phidget TMP1202 (1x RTD)",
        "brand": "Phidget",
        "models": ["TMP1202"],
        "protocol": "phidget",
        "default_params": {
            "device_type": "TMP1202",
            "channel_bt": 0,
            "channel_et": None,
            "serial_number": None,
        },
        "pid": None,
        "capabilities": [],
    },
    "phidget_1048": {
        "display_name": "Phidget 1048 (4x TC, USB)",
        "brand": "Phidget",
        "models": ["1048"],
        "protocol": "phidget",
        "default_params": {
            "device_type": "1048",
            "channel_bt": 0,
            "channel_et": 1,
            "serial_number": None,
        },
        "pid": None,
        "capabilities": [],
    },
    "phidget_1046": {
        "display_name": "Phidget 1046 (4x RTD bridge, USB)",
        "brand": "Phidget",
        "models": ["1046"],
        "protocol": "phidget",
        "default_params": {
            "device_type": "1046",
            "channel_bt": 0,
            "channel_et": 1,
            "serial_number": None,
        },
        "pid": None,
        "capabilities": [],
    },
    # -----------------------------------------------------------------------
    # Loring — MODBUS TCP (2개 항목: Smart Roast / Smart Roast Auto)
    # 출처: artisan Machines/Loring/Smart_Roast.aset, Smart_Roast_Auto.aset
    # Artisan MODBUS()는 input1을 BT(temp2), input2를 ET(temp1)로 둔다.
    # 모델: S7, S15, S35, S70, S135 (동일 프로토콜). aset 기본 크기는 S7.
    # PID/slider/button 쓰기 없음. host 192.168.1.199:502, wordorderLittle.
    # 주의:
    #   - 온도는 32-bit BCD, div=1(÷10), mode=F → °C
    #   - 778은 {3}=Burner. 16-bit BCD 정수, div=0. 드럼이 아니다.
    # Smart Roast Auto만 input6=284 func=2. extra "auto"는 bit(0,x).
    # 알람: START 이후 비트>0 → CHARGE(action 16), CHARGE 이후 비트<1 → DROP(action 13).
    # 호퍼·배출구 별도 레지스터는 aset에 없다.
    # -----------------------------------------------------------------------
    # BT:    768 holding, unit 1, bcd, div 1, mode F
    # ET:    774 holding, unit 1, bcd, div 1, mode F
    # inlet: 770 holding, unit 1, bcd, div 1, mode F   (extra Inlet)
    # stack: 772 holding, unit 1, bcd, div 1, mode F   (extra Stack)
    # heater: 778 holding, unit 1, bcd_as_int, div 0   (extra Burner)
    "loring_smart_roast": {
        "display_name": "Loring Smart Roast",
        "brand": "Loring",
        "models": ["S7", "S15", "S35", "S70", "S135", "Smart Roast"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "192.168.1.199",
            "port": 502,
            "comport": "COM5",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "modbus_registers": {
                "BT": {
                    "register": 768,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "bcd": True,
                    "div": 1,
                    "mode": "F",
                },
                "ET": {
                    "register": 774,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "bcd": True,
                    "div": 1,
                    "mode": "F",
                },
                "inlet": {
                    "register": 770,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "bcd": True,
                    "div": 1,
                    "mode": "F",
                },
                "stack": {
                    "register": 772,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "bcd": True,
                    "div": 1,
                    "mode": "F",
                },
                # aset: 778 = {3} = Burner(연소율%) — drum 아님 (etypesdefault[3]).
                "heater": {
                    "register": 778,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "bcd": False,
                    "bcd_as_int": True,
                    "div": 0,
                    "mode": "",
                },
            },
        },
        "pid": None,
        "capabilities": ["heater"],
    },
    # Smart Roast Auto — Smart Roast와 동일하나 자동 로스팅 상태 채널 추가
    # auto_status: register=284, func=2(Discrete Input), unit_id=1, div=0
    #   → 비트 0 = 자동 로스팅 활성 여부 (artisan: bit(0,x))
    "loring_smart_roast_auto": {
        "display_name": "Loring Smart Roast Auto",
        "brand": "Loring",
        "models": [
            "S7 Auto",
            "S15 Auto",
            "S35 Auto",
            "S70 Auto",
            "S135 Auto",
            "Smart Roast Auto",
        ],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "192.168.1.199",
            "port": 502,
            "comport": "COM5",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "modbus_registers": {
                "BT": {
                    "register": 768,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "bcd": True,
                    "div": 1,
                    "mode": "F",
                },
                "ET": {
                    "register": 774,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "bcd": True,
                    "div": 1,
                    "mode": "F",
                },
                "inlet": {
                    "register": 770,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "bcd": True,
                    "div": 1,
                    "mode": "F",
                },
                "stack": {
                    "register": 772,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "bcd": True,
                    "div": 1,
                    "mode": "F",
                },
                # aset: 778 = {3} = Burner(연소율%) — drum 아님 (etypesdefault[3]).
                "heater": {
                    "register": 778,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "bcd": False,
                    "bcd_as_int": True,
                    "div": 0,
                    "mode": "",
                },
                "auto_status": {
                    "register": 284,
                    "func": 2,
                    "unit_id": 1,
                    "float": False,
                    "bcd": False,
                    "div": 0,
                    "mode": "",
                },
            },
        },
        "pid": None,
        "capabilities": ["heater"],
    },
    # -----------------------------------------------------------------------
    # Toper PLC — MODBUS TCP. TKM-SX (Omron) / Cafemino (Schneider Modicon)
    # 출처: Toper/PLC.aset. Artisan comm.py: input1=BT, input2=ET.
    # PID 없음. 샵·산업용 TKM-SX가 같은 맵이라 enterprise 게이트 안 함.
    # PLC_Control.aset(2025+ 터치 제어)과 USB.aset(RTU)은 이 키가 아님.
    # ModbusAdapter.control()은 쓰기를 거부한다.
    # BT: register=0, func=3(Holding), unit_id=1, div=1(÷10), mode=C
    # ET: register=2, func=3, unit_id=1, div=1(÷10), mode=C
    # host=192.168.137.90, port=502, type=3 TCP, wordorderLittle=true (기본)
    # -----------------------------------------------------------------------
    "toper_plc": {
        "display_name": "Toper TKM-SX / Cafemino",
        "brand": "Toper",
        "models": ["TKM-SX", "Cafemino"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "192.168.137.90",
            "port": 502,
            "comport": "COM5",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "modbus_registers": {
                "BT": {
                    "register": 0,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
                "ET": {
                    "register": 2,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
            },
        },
        "pid": None,
        "capabilities": [],
    },
    # -----------------------------------------------------------------------
    # Typhoon — MODBUS TCP. 출처: Typhoon/Hybrid.aset, Shoproaster.aset.
    # Artisan comm.py: input1=BT, input2=ET, input3=extra "Heat".
    # 읽기 전용: aset에 PID/slider/button 쓰기 없음(구 Roaster.aset도 동일).
    # ModbusAdapter.control()은 쓰기를 거부한다.
    # host=192.168.0.210, port=502, unit 1, func 3, BT/ET div=1(÷10) °C
    # Hybrid:      BT 819, ET 820, Heat 818
    # Shoproaster: BT 53,  ET 54,  Heat 45
    # -----------------------------------------------------------------------
    "typhoon_hybrid": {
        "display_name": "Typhoon Hybrid",
        "brand": "Typhoon",
        "models": ["Hybrid"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "192.168.0.210",
            "port": 502,
            "comport": "COM5",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "modbus_registers": {
                "BT": {
                    "register": 819,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
                "ET": {
                    "register": 820,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
                # aset extra "Heat" (input3, div 0) — 단위 미확인(실기 확인 필요).
                "heater": {
                    "register": 818,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 0,
                    "mode": "",
                },
            },
        },
        "pid": None,
        "capabilities": ["heater"],
    },
    "typhoon_shoproaster": {
        "display_name": "Typhoon Shoproaster",
        "brand": "Typhoon",
        "models": ["Shoproaster"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "192.168.0.210",
            "port": 502,
            "comport": "COM5",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "modbus_registers": {
                "BT": {
                    "register": 53,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
                "ET": {
                    "register": 54,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 1,
                    "mode": "C",
                },
                # aset extra "Heat" (input3, div 0) — 단위 미확인(실기 확인 필요).
                "heater": {
                    "register": 45,
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "div": 0,
                    "mode": "",
                },
            },
        },
        "pid": None,
        "capabilities": ["heater"],
    },
    # -----------------------------------------------------------------------
    # iRm (IP-CC) — MODBUS TCP. 출처: Artisan "iRm Series"/Mitsubishi_PLC.aset,
    # Omron_PLC.aset (master c883d6a). 둘은 PLC 종류에 따른 레지스터만 다르다.
    # host=10.100.0.15, port=502, unit 1. input1=BT, input2=ET.
    # 화력/배기/드럼: slidercommands writeSingle, INT16 0–100, 읽기도 같은 레지스터
    # (quantifiersource 4,5,_,6 = Air reg, Drum reg, Burner reg).
    #   Mitsubishi: BT 2, ET 0 (holding, float32) / Air 150, Drum 140, Burner 300
    #   Omron:      BT 2, ET 3 (input, ÷10)      / Air 30,  Drum 40,  Burner 50
    # PID 게인은 aset pidKp/Ki/Kd. 미포함: 기기 PID(SV 500, on/off 502),
    # Omron CHARGE/DROP 버튼(writeSingle 11, 514), extra 온도 입력 3·4.
    # -----------------------------------------------------------------------
    "irm_mitsubishi": {
        "display_name": "iRm Series (Mitsubishi PLC)",
        "brand": "iRm",
        "models": ["iRm Series Mitsubishi"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "10.100.0.15",
            "port": 502,
            "comport": "COM5",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "modbus_registers": {
                "BT": {**_IRM_MITSUBISHI_TEMP_READ, "register": 2},
                "ET": {**_IRM_MITSUBISHI_TEMP_READ, "register": 0},
                "heater": {**_IRM_PERCENT_READ, "register": 300},
                "fan": {**_IRM_PERCENT_READ, "register": 150},
                "drum": {**_IRM_PERCENT_READ, "register": 140},
            },
            "write_map": {
                "heater": {**_IRM_PERCENT_WRITE, "register": 300},
                "fan": {**_IRM_PERCENT_WRITE, "register": 150},
                "drum": {**_IRM_PERCENT_WRITE, "register": 140},
            },
        },
        "pid": {"Kp": 36, "Ki": 0.02, "Kd": 5.4},
        "capabilities": ["heater", "fan", "drum"],
    },
    "irm_omron": {
        "display_name": "iRm Series (Omron PLC)",
        "brand": "iRm",
        "models": ["iRm Series Omron"],
        "protocol": "modbus",
        "default_params": {
            "mode": "tcp",
            "host": "10.100.0.15",
            "port": 502,
            "comport": "COM5",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "interval": 1,
            "modbus_registers": {
                "BT": {**_IRM_OMRON_TEMP_READ, "register": 2},
                "ET": {**_IRM_OMRON_TEMP_READ, "register": 3},
                "heater": {**_IRM_PERCENT_READ, "register": 50},
                "fan": {**_IRM_PERCENT_READ, "register": 30},
                "drum": {**_IRM_PERCENT_READ, "register": 40},
            },
            "write_map": {
                "heater": {**_IRM_PERCENT_WRITE, "register": 50},
                "fan": {**_IRM_PERCENT_WRITE, "register": 30},
                "drum": {**_IRM_PERCENT_WRITE, "register": 40},
            },
        },
        "pid": {"Kp": 36, "Ki": 0.02, "Kd": 5.4},
        "capabilities": ["heater", "fan", "drum"],
    },
}


# ---------------------------------------------------------------------------
# Giesen host 파생 항목 — 레지스터 맵은 같고 공장 기본 IP만 다른 모델.
# 출처: 각 .aset의 host=. 잘못된 기본 IP는 snap7 connect가 커널 SYN 타임아웃
# (macOS 75s)까지 블로킹되는 경로로 직행하므로 모델별로 정확히 둔다.
# 기존 키(giesen_standard 등)는 저장된 머신이 참조하므로 유지한다.
# ---------------------------------------------------------------------------
def _giesen_variant(
    base_key: str, *, display_name: str, models: list[str], host: str,
    write_map: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    base = ROASTER_REGISTRY[base_key]
    params = {**base["default_params"], "host": host}
    if write_map is not None:
        params["write_map"] = write_map
    return {**base, "display_name": display_name, "models": models, "default_params": params}


# WxA coarse: aset sliderfactors 0.1 → 버너가 0~10 스텝(+1 오프셋)이라 % 맵을 쓰면 범위 초과
_GIESEN_DB2_COARSE_WRITE_MAP: dict[str, dict[str, Any]] = {
    "heater": {**_GIESEN_DB2_WRITE_MAP["heater"], "max": 10, "unit": "step"},
}

def _modbus_net(
    *,
    mode: str,
    host: str,
    word_order: str | None = None,
    registers: dict[str, dict[str, Any]],
    write_map: dict[str, dict[str, Any]] | None = None,
) -> dict[str, Any]:
    params: dict[str, Any] = {
        "mode": mode,
        "host": host,
        "port": 502,
        "comport": "COM5",
        "baudrate": 115200,
        "bytesize": 8,
        "parity": "N",
        "stopbits": 1,
        "interval": 1,
        "modbus_registers": registers,
    }
    if word_order is not None:
        params["word_order"] = word_order
    if write_map is not None:
        params["write_map"] = write_map
    return params


def _mb(
    register: int,
    *,
    code: int = 3,
    float_: bool = False,
    div: int = 0,
    mode: str = "C",
    unit: str = "",
    label: str = "",
) -> dict[str, Any]:
    spec: dict[str, Any] = {
        "register": register,
        "func": code,
        "unit_id": 1,
        "float": float_,
        "div": div,
        "mode": mode,
    }
    if unit:
        spec["unit"] = unit
    if label:
        spec["label"] = label
    return spec


def _s7(
    *,
    host: str,
    channels: list[dict[str, Any]],
) -> dict[str, Any]:
    return {
        "host": host,
        "port": 102,
        "rack": 0,
        "slot": 1,
        "channels": channels,
    }


def _factory_modbus(
    *,
    display_name: str,
    brand: str,
    models: list[str],
    params: dict[str, Any],
    capabilities: list[str] | None = None,
) -> dict[str, Any]:
    return {
        "display_name": display_name,
        "brand": brand,
        "models": models,
        "protocol": "modbus",
        "default_params": params,
        "pid": None,
        "capabilities": capabilities or [],
    }


def _factory_s7(
    *,
    display_name: str,
    brand: str,
    models: list[str],
    params: dict[str, Any],
) -> dict[str, Any]:
    return {
        "display_name": display_name,
        "brand": brand,
        "models": models,
        "protocol": "s7",
        "default_params": params,
        "pid": None,
        "capabilities": [],
    }


# Artisan comm.py: input1=BT, input2=ET. +MODBUS 78 name2={1}=Drum, +MODBUS 910 name2={0}=Air.
# RM_auto/RM_control 슬라이더 writeWord는 FLOAT32 2레지스터.
#   Air {0} reg 42, 50–100%. IT SV(화력) reg 24, 0–550°C. Vortex(reg 22)는 슬라이더가 숨김.
#   Drum {1} reg 32, 50–100%.
# PID_ON_action=writeSingle(1,51,0), PID_OFF_action=writeSingle(1,51,256): reg 51 비트 8 = 수동.
# IT SV는 자동에서만 쓴다. reg 50 비트 8 = 머신이 화씨를 쓴다.
_IMF_CONTROL_REGS = {
    "BT": _mb(10, float_=True),
    "ET": _mb(12, float_=True),  # ETname=IT
    "heater": _mb(24, float_=True),  # IT SV, 슬라이더 3번째
    # Actual cells 40/30, setpoints 42/32 (the write cells below). Cropster reads 40/30 as actual.
    # RM_control.aset labels the pairs the other way round, yet its sliders write 42/32.
    "fan": _mb(40, float_=True, mode="", unit="%"),  # {0} Air
    "drum": _mb(30, float_=True, mode="", unit="%"),  # {1} Drum
}
_IMF_CONTROL_WRITE = {
    "heater": {
        "register": 24, "unit_id": 1, "float": True, "min": 0, "max": 550, "unit": "C",
        "requires_bit": {
            "register": 51, "unit_id": 1, "bit": 8, "value": False,
            "message": "머신이 수동 모드입니다. 자동 모드에서만 온도 설정값을 바꿀 수 있습니다.",
        },
    },
    "fan": {
        "register": 42, "unit_id": 1, "float": True, "min": 50, "max": 100, "unit": "%",
    },
    "drum": {
        "register": 32, "unit_id": 1, "float": True, "min": 50, "max": 100, "unit": "%",
    },
}
_IMF_FAHRENHEIT_BIT = {"register": 50, "unit_id": 1, "bit": 8}


ROASTER_REGISTRY.update({
    # IMF RM.aset — float holding, wordorderLittle=false. input3(reg 14)는 이름 없음.
    "imf_rm": _factory_modbus(
        display_name="IMF RM",
        brand="IMF",
        models=["RM"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.2.32",
            word_order="big",
            registers={
                "BT": _mb(10, float_=True),
                "ET": _mb(12, float_=True),
            },
        ),
    ),
    # IMF RM_auto.aset / RM_control.aset — 같은 읽기·쓰기 맵. Auto의 input11(reg 50)은 이름 없음.
    "imf_rm_auto": _factory_modbus(
        display_name="IMF RM Auto",
        brand="IMF",
        models=["RM Auto"],
        capabilities=["heater", "fan", "drum"],
        params={**_modbus_net(
            mode="tcp",
            host="192.168.2.32",
            word_order="big",
            registers={role: dict(spec) for role, spec in _IMF_CONTROL_REGS.items()},
            write_map={role: dict(spec) for role, spec in _IMF_CONTROL_WRITE.items()},
        ), "temperature_unit_bit": dict(_IMF_FAHRENHEIT_BIT)},
    ),
    "imf_rm_control": _factory_modbus(
        display_name="IMF RM Control",
        brand="IMF",
        models=["RM Control"],
        capabilities=["heater", "fan", "drum"],
        params={**_modbus_net(
            mode="tcp",
            host="192.168.2.32",
            word_order="big",
            registers={role: dict(spec) for role, spec in _IMF_CONTROL_REGS.items()},
            write_map={role: dict(spec) for role, spec in _IMF_CONTROL_WRITE.items()},
        ), "temperature_unit_bit": dict(_IMF_FAHRENHEIT_BIT)},
    ),
    # IMF RM_legacy.aset — 16-bit holding, wordorderLittle=true.
    "imf_rm_legacy": _factory_modbus(
        display_name="IMF RM Legacy",
        brand="IMF",
        models=["RM Legacy"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.2.32",
            registers={
                "BT": _mb(0),
                "ET": _mb(1),
            },
        ),
    ),
    # Petroncini TT_ASEM.aset — float holding, wordorderLittle=true. input3(10400)는 이름 없음.
    "petroncini_asem": _factory_modbus(
        display_name="Petroncini TT ASEM",
        brand="Petroncini",
        models=["TT ASEM"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.5.11",
            word_order="little",
            registers={
                "BT": _mb(10408, float_=True),
                "ET": _mb(10404, float_=True),
            },
        ),
    ),
    # Neuhaus Neotec Neoroast.aset — input registers, ÷10.
    # aset host=192.268.5.89 는 유효한 IPv4가 아니다. 프리셋 문자열을 그대로 둔다.
    "neuhaus_neoroast": _factory_modbus(
        display_name="Neuhaus Neotec Neoroast",
        brand="Neuhaus Neotec",
        models=["Neoroast"],
        params=_modbus_net(
            mode="tcp",
            host="192.268.5.89",
            registers={
                "BT": _mb(2, code=4, div=1),
                "ET": _mb(1, code=4, div=1),
            },
        ),
    ),
    # Neuhaus Neotec RFB.aset — type=4 UDP.
    "neuhaus_rfb": _factory_modbus(
        display_name="Neuhaus Neotec RFB",
        brand="Neuhaus Neotec",
        models=["RFB"],
        params=_modbus_net(
            mode="udp",
            host="192.168.111.99",
            registers={
                "BT": _mb(2, code=4, div=1),
                "ET": _mb(1, code=4, div=1),
            },
        ),
    ),
    # Yoshan/*.aset — float holding, unit 1. input1=BT, input2=ET.
    # YS.aset 만 TCP 이고 나머지는 USB 시리얼(RTU)이다.
    # 쓰기는 YS 의 화력 슬라이더(writeSingle 21, INT16 0–100)만. 되읽기 채널은 aset 에 없다.
    # aset 의 화력 버튼은 Drum 과 같은 11·7 에 쓴다. 옮기지 않는다.
    "yoshan_ys": _factory_modbus(
        display_name="Yoshan YS",
        brand="Yoshan",
        models=["YS"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.0.20",
            word_order="little",
            registers={
                "BT": _mb(1, float_=True),
                "ET": _mb(3, float_=True),
            },
            write_map={
                "heater": {
                    "register": 21, "unit_id": 1, "single": True, "min": 0, "max": 100, "unit": "%",
                },
            },
        ),
    ),
    # BR.aset, BY.aset, DY.aset — 통신 설정과 레지스터가 같다.
    "yoshan_br_by_dy": _factory_modbus(
        display_name="Yoshan BR / BY / DY",
        brand="Yoshan",
        models=["BR", "BY", "DY"],
        params={
            **_modbus_net(
                mode="rtu",
                host="127.0.0.1",
                word_order="big",
                registers={
                    "BT": _mb(0, float_=True),
                    "ET": _mb(2, float_=True),
                },
            ),
            "comport": "",
            "baudrate": 9600,
        },
    ),
    # EC-500.aset (roastertype_setup=Yoshan X) — parity 가 홀수다.
    "yoshan_x": _factory_modbus(
        display_name="Yoshan X (EC-500)",
        brand="Yoshan",
        models=["X", "EC-500"],
        params={
            **_modbus_net(
                mode="rtu",
                host="127.0.0.1",
                word_order="little",
                registers={
                    "BT": _mb(4, float_=True),
                    "ET": _mb(6, float_=True),
                },
            ),
            "comport": "",
            "baudrate": 9600,
            "parity": "O",
        },
    ),
    # Ozturk/OKS.aset — RTU 9600 8N1. 컨트롤러 두 대: BT = unit 1, ET = unit 2, 둘 다
    # input register 0, 정수 °C(div 0). 읽기 전용: aset에 PID/slider/button 쓰기 없음.
    "ozturk_oks": _factory_modbus(
        display_name="Öztürk OKS",
        brand="Öztürk",
        models=["OKS"],
        params={
            **_modbus_net(
                mode="rtu",
                host="127.0.0.1",
                registers={
                    "BT": _mb(0, code=4),
                    "ET": {**_mb(0, code=4), "unit_id": 2},
                },
            ),
            "comport": "",
            "baudrate": 9600,
        },
    ),
    # TT_Maestro_Avantgarde.aset — area 3 = MK, INT. idx0=BT, idx1=ET.
    "petroncini_maestro": _factory_s7(
        display_name="Petroncini TT Maestro",
        brand="Petroncini",
        models=["TT Maestro"],
        params=_s7(
            host="192.168.100.1",
            channels=[
                {"role": "BT", "db": 0, "offset": 32, "area": 3, "type": 0, "div": 0, "mode": "C"},
                {"role": "ET", "db": 0, "offset": 34, "area": 3, "type": 0, "div": 0, "mode": "C"},
            ],
        ),
    ),
    # TT_Traditional.aset — area 3 = MK. start 40, 42.
    "petroncini_traditional": _factory_s7(
        display_name="Petroncini TT Traditional",
        brand="Petroncini",
        models=["TT Traditional"],
        params=_s7(
            host="192.168.100.1",
            channels=[
                {"role": "BT", "db": 0, "offset": 40, "area": 3, "type": 0, "div": 0, "mode": "C"},
                {"role": "ET", "db": 0, "offset": 42, "area": 3, "type": 0, "div": 0, "mode": "C"},
            ],
        ),
    ),
    # TT_Maestro_i06_Avantgarde.aset — DB31.
    # extraname1 ↔ 짝수 idx: Burner=idx2(31/4, REAL), Gas=idx3(31/32), Airflow=idx4(31/34), DrumSpeed=idx5(31/36).
    "petroncini_maestro_i06": _factory_s7(
        display_name="Petroncini TT Maestro i06",
        brand="Petroncini",
        models=["TT Maestro i06"],
        params=_s7(
            host="192.168.100.1",
            channels=[
                {"role": "BT", "db": 31, "offset": 0, "area": 6, "type": 1, "div": 0, "mode": "C"},
                {"role": "ET", "db": 31, "offset": 8, "area": 6, "type": 1, "div": 0, "mode": "C"},
                {"role": "burner", "label": "Burner", "db": 31, "offset": 4, "area": 6, "type": 1, "div": 0},
                {"role": "heater", "db": 31, "offset": 32, "area": 6, "type": 0, "div": 0, "unit": "%"},
                {"role": "fan", "db": 31, "offset": 34, "area": 6, "type": 0, "div": 0, "unit": "%"},
                {"role": "drum", "db": 31, "offset": 36, "area": 6, "type": 0, "div": 0, "unit": "%"},
            ],
        ),
    ),
})


ROASTER_REGISTRY.update({
    "giesen_sample": _giesen_variant(
        "giesen_w1", display_name="Giesen Sample WPE / WPG",
        models=["Sample WPE", "Sample WPG"], host="172.30.30.10",
    ),
    "giesen_w30a": _giesen_variant(
        "giesen_standard", display_name="Giesen W30A", models=["W30A"], host="172.30.30.70",
    ),
    "giesen_w45a_w60a": _giesen_variant(
        "giesen_standard", display_name="Giesen W45A / W60A",
        models=["W45A", "W60A"], host="172.30.30.90",
        write_map={
            **_GIESEN_DB2_WRITE_MAP,
            # Artisan W45A/W60A drum slider; Quantifiers max=45 is not the command limit.
            "drum": {
                "db": 2, "offset": 18, "area": 6, "type": 0, "div": 0,
                "min": 40, "max": 55, "unit": "Hz",
            },
        },
    ),
    "giesen_w140a_v1": _giesen_variant(
        "giesen_w15e", display_name="Giesen W140A (v1)", models=["W140A v1"], host="172.30.30.110",
    ),
    "giesen_wxa_coarse": _giesen_variant(
        "giesen_wxa", display_name="Giesen WxA coarse", models=["WxA coarse"],
        host="192.168.3.230", write_map=_GIESEN_DB2_COARSE_WRITE_MAP,
    ),
})

# Apply after constructing variants: WPE/WPG must not inherit W1 control ranges.
# Source: Artisan 16455e39e1f6964f5578391afd8ff0cab830b2f1,
# src/includes/Machines/Giesen/{W1A,W1E,W45A,W60A}.aset [S7]/[Sliders].
for _key, _pressure, _drum in (
    ("giesen_w1", (80, 150), (35, 60)),
    ("giesen_w45a_w60a", (100, 170), (40, 55)),
):
    ROASTER_REGISTRY[_key]["default_params"] = with_airflow_controls(
        ROASTER_REGISTRY[_key]["default_params"], pressure=_pressure, drum=_drum,
    )

# 나머지 Giesen: 배기압과 설정값을 읽기만 한다 (aset +S7 34/56/78). W1·W45A/W60A는 위에서 이미 갖는다.
def _giesen_extra(role: str, label: str, unit: str, db: int, offset: int, type_: int = 0, compensation: int = 0) -> dict[str, Any]:
    return {
        "role": role, "label": label, "unit": unit, "db": db, "offset": offset, "area": 6, "type": type_, "div": 0,
        **({"compensation": compensation} if compensation else {}),
    }


def _giesen_db2_extras(pressure_db: int, pressure_offset: int, heater_unit: str = "%") -> list[dict[str, Any]]:
    return [
        _giesen_extra("pressure", "Airflow pressure", "Pa", pressure_db, pressure_offset),
        _giesen_extra("airflow_setpoint", "Airflow setpoint", "Pa", 2, 16),
        _giesen_extra("temperature_setpoint", "Air temperature setpoint", "°C", 2, 10),
        _giesen_extra("heater_setpoint", "Machine gas setpoint", heater_unit, 2, 14, compensation=-1),
    ]


for _key, _extras in (
    *((k, _giesen_db2_extras(2, 52)) for k in (
        "giesen_standard", "giesen_w15e", "giesen_w30a", "giesen_w30a_pro", "giesen_sample",
        "giesen_w140a_v1", "giesen_w140a_v2", "giesen_wxa",
    )),
    ("giesen_wxa_coarse", _giesen_db2_extras(2, 52, heater_unit="step")),
    ("giesen_wxa_plus", _giesen_db2_extras(4, 20)),
    ("giesen_w6a_pro", [
        _giesen_extra("pressure", "Airflow pressure", "Pa", 1006, 88),
        _giesen_extra("airflow_setpoint", "Airflow setpoint", "Pa", 1006, 90),
        _giesen_extra("temperature_setpoint", "Air temperature setpoint", "°C", 1006, 20, type_=1),
        _giesen_extra("heater_setpoint", "Machine gas setpoint", "%", 1006, 106),
    ]),
):
    _params = ROASTER_REGISTRY[_key]["default_params"]
    ROASTER_REGISTRY[_key]["default_params"] = {**_params, "channels": [*_params["channels"], *_extras]}

# WxA 계열도 W1A와 같은 풍량(DB2.16 Pa)·드럼(DB2.18 Hz) 슬라이더. 범위만 다르다.
# 출처: Artisan Giesen/WxA*.aset [Sliders], Firescope WxA/WxA+ 드라이버.
# aset 채널 3(배기압 Pa)이 W1A처럼 fan 읽기다.
# 풍량 상한: Artisan 350, Cropster 180. 실기 확인 전에는 낮은 쪽을 쓴다.
for _key, _pressure in (
    ("giesen_wxa", (80, 180)),
    ("giesen_wxa_plus", (80, 180)),
    ("giesen_wxa_coarse", (70, 120)),
):
    _params = ROASTER_REGISTRY[_key]["default_params"]
    ROASTER_REGISTRY[_key]["default_params"] = {
        **_params,
        "channels": [
            {**{k: v for k, v in c.items() if k != "label"}, "role": "fan"} if c["role"] == "pressure"
            else {**c, "unit": "Hz"} if c["role"] == "drum"
            else c
            for c in _params["channels"]
        ],
        "write_map": {**_params["write_map"], **airflow_write_map(pressure=_pressure, drum=(35, 60))},
    }
    ROASTER_REGISTRY[_key]["capabilities"] = ["heater", "fan", "drum"]

# Presets whose Artisan machine file sets fetch_max_blocks=true: the adapter reads one range per
# DB / unit, gaps included. Every other preset merges only touching addresses (Artisan's default).
# A key is listed only when every model under it has the flag on (giesen_wxa is not: its WxA IR and
# WxA IR Env files have it off). imf_rm_auto is not: Artisan ships no RM_auto file to check.
_ARTISAN_FETCH_MAX_BLOCKS = (
    "giesen_wxa_plus",  # Giesen/WxA+.aset, WxA+_IR.aset, WxA+_IR_Env.aset
    "giesen_wxa_coarse",  # Giesen/WxA_coarse.aset
    "buhler_rm20_simatic",  # Bühler/RM_20_Simatic.aset
    "buhler_rm20_simatic_legacy",  # Bühler/RM_20_Simatic_Legacy.aset
    "buhler_rm20_playone",  # Bühler/RM_20_Playone.aset
    "buhler_rm60_240",  # Bühler/RM_60-240.aset
    "probat_gug_s7",  # Probat/G_UG.aset
    "probat_gug_control_s7",  # Probat/G_UG_control.aset
    "probat_probatone",  # Probat/Probatone.aset
    "probat_probatone_control",  # Probat/Probatone.aset
    "loring_smart_roast",  # Loring/Smart_Roast.aset
    "loring_smart_roast_auto",  # Loring/Smart_Roast_Auto.aset
    "imf_rm_control",  # IMF/RM_control.aset
    "yoshan_ys",  # Yoshan/YS.aset
)
for _key in _ARTISAN_FETCH_MAX_BLOCKS:
    # A copy: some presets share one default_params dict.
    ROASTER_REGISTRY[_key]["default_params"] = {**ROASTER_REGISTRY[_key]["default_params"], "fetch_max_blocks": True}


def _virtual_giesen(source_key: str, *, display_name: str, models: list[str]) -> dict[str, Any]:
    """Screen stand-in. Same logical limits as the Giesen key, no PLC address."""
    source = ROASTER_REGISTRY[source_key]
    write = source["default_params"]["write_map"]
    return {
        "display_name": display_name,
        "brand": "Internal",
        "models": models,
        "protocol": "virtual",
        "default_params": {
            "mode": "C",
            "write_map": {
                role: {"min": spec["min"], "max": spec["max"], "unit": spec["unit"]}
                for role, spec in write.items()
                if role in {"heater", "fan", "drum"}
            },
        },
        "pid": dict(source["pid"]),
        "capabilities": ["heater", "fan", "drum"],
    }


ROASTER_REGISTRY["virtual_giesen_w1"] = _virtual_giesen(
    "giesen_w1", display_name="가상 머신 (Giesen W1A)", models=["W1A"],
)
ROASTER_REGISTRY["virtual_giesen_w45a_w60a"] = _virtual_giesen(
    "giesen_w45a_w60a",
    display_name="가상 머신 (Giesen W45A / W60A)",
    models=["W45A", "W60A"],
)
