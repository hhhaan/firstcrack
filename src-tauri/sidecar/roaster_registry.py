"""
roaster_registry.py
===================
지원 로스터 브랜드/모델 레지스트리.

새 로스터 추가 방법:
  1. 아래 ROASTER_REGISTRY에 항목 추가
  2. 새 프로토콜인 경우에만 main.py에 Adapter 클래스 추가
  3. 문·쿨링 명령이나 투입·배출 비트가 있으면 door_control / auto_bit 표에 근거와 함께 추가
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
  aillio_r2   → Aillio Bullet R2 / R2 Pro USB (읽기 전용)
  aillio_r1   → Aillio Bullet R1 / R1 IBTS USB (읽기 전용)
  tc4         → HB-Roaster Standard / Model S (Arduino TC4 시리얼, 읽기 전용)
  santoker_rx → Santoker RX5 Master Bluetooth LE / WiFi TCP (읽기 전용)
  async_serial → Hottop. 제외 결정.
  modbus      → Loring Smart Roast (S7/S15/S35/S70). BCD 인코딩, °F 읽기 후 변환 필요.

출처: artisan/src/includes/Machines/ 각 브랜드별 .aset 파일

S7 type 필드: 0=INT(16-bit signed), 1=REAL(32-bit float)
S7 area 필드: 6=DB(Data Block)
S7 div  필드: 0=스케일링 없음
"""

import copy
import platform
from typing import Any

from giesen_airflow import airflow_write_map, with_airflow_controls

# OS별 시리얼 포트 placeholder
_comport_placeholder = {"Darwin": "/dev/cu.usbserial-XXXX", "Windows": "COM3"}.get(
    platform.system(), "/dev/ttyUSB0"
)


# ---------------------------------------------------------------------------
# 프로토콜별 프론트엔드 폼 필드 정의
# 이 파일이 프리셋의 유일한 원본이다. 앱은 `pnpm gen:registry`가 만든
# src/entities/machine/roasterRegistry.generated.json을 읽는다 (주소·쓰기 맵은 제외).
# ---------------------------------------------------------------------------


def _options(*values: str) -> list[dict[str, str]]:
    return [{"value": v, "label": v} for v in values]


_PARITY_OPTIONS = [
    {"value": "N", "label": "None (N)"},
    {"value": "E", "label": "Even (E)"},
    {"value": "O", "label": "Odd (O)"},
    {"value": "M", "label": "Mark (M)"},
    {"value": "S", "label": "Space (S)"},
]
_BRIDGE_TYPE_OPTIONS = [
    {"value": "divider", "label": "1 kΩ voltage divider"},
    {"value": "wheatstone", "label": "Wheatstone bridge"},
]
_BRIDGE_POLARITY_OPTIONS = [
    {"value": "normal", "label": "Normal"},
    {"value": "reversed", "label": "Reversed"},
]

# 시리얼 공통 폼 필드 (kaleido/modbus 공유)
_SERIAL_FORM_FIELDS: list[dict[str, Any]] = [
    {
        "key": "comport",
        "label": "Serial Port",
        "type": "text",
        "required": False,
        "placeholder": _comport_placeholder,
    },
    {
        "key": "baudrate",
        "label": "Baud Rate",
        "type": "number",
        "required": False,
        "options": _options("1200", "2400", "4800", "9600", "19200", "38400", "57600", "115200", "230400"),
    },
    {"key": "bytesize", "label": "Byte Size", "type": "number", "required": False, "options": _options("5", "6", "7", "8")},
    {"key": "parity", "label": "Parity", "type": "select", "required": False, "options": _PARITY_OPTIONS},
    {"key": "stopbits", "label": "Stop Bits", "type": "number", "required": False, "options": _options("1", "1.5", "2")},
]

# Modbus RTU/ASCII — comport required (#771-7); kaleido keeps optional serial fields.
_MODBUS_SERIAL_FORM_FIELDS: list[dict[str, Any]] = [
    {**_SERIAL_FORM_FIELDS[0], "required": True},
    *_SERIAL_FORM_FIELDS[1:],
]

PROTOCOL_FORM_FIELDS: dict[str, list[dict[str, Any]]] = {
    "aillio_r2": [],
    "aillio_r1": [],
    "tc4": _MODBUS_SERIAL_FORM_FIELDS,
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
        {"key": "port", "label": "Port", "type": "number", "required": False, "placeholder": "502"},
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
                {"value": "1051", "label": "1051 (1x TC, USB)"},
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
        {
            "key": "bt_bridge_type",
            "label": "BT RTD Circuit",
            "type": "select",
            "required": False,
            "options": _BRIDGE_TYPE_OPTIONS,
        },
        {
            "key": "bt_bridge_polarity",
            "label": "BT Bridge Polarity",
            "type": "select",
            "required": False,
            "options": _BRIDGE_POLARITY_OPTIONS,
        },
        {"key": "bt_bridge_gain", "label": "BT Bridge Gain", "type": "number", "required": False},
        {"key": "bt_data_interval", "label": "BT Data Interval (ms)", "type": "number", "required": False},
        {"key": "et_device_type", "label": "ET Model", "type": "select", "required": False},
        {"key": "et_serial_number", "label": "ET Serial Number (optional)", "type": "number", "required": False},
        {"key": "et_hub_port", "label": "ET Hub Port (optional)", "type": "number", "required": False},
        {"key": "et_thermocouple_type", "label": "ET Thermocouple Type", "type": "select", "required": False},
        {"key": "et_rtd_type", "label": "ET RTD Type", "type": "select", "required": False},
        {"key": "et_rtd_wire_setup", "label": "ET RTD Wires", "type": "number", "required": False},
        {
            "key": "et_bridge_type",
            "label": "ET RTD Circuit",
            "type": "select",
            "required": False,
            "options": _BRIDGE_TYPE_OPTIONS,
        },
        {
            "key": "et_bridge_polarity",
            "label": "ET Bridge Polarity",
            "type": "select",
            "required": False,
            "options": _BRIDGE_POLARITY_OPTIONS,
        },
        {"key": "et_bridge_gain", "label": "ET Bridge Gain", "type": "number", "required": False},
        {"key": "et_data_interval", "label": "ET Data Interval (ms)", "type": "number", "required": False},
    ],
    "center301": _MODBUS_SERIAL_FORM_FIELDS,
    # Phidget + Modbus RTU presets: channels and the Modbus map come from the registry (no address editor,
    # a client modbus_registers would replace the map wholesale). Only the board and the serial port vary.
    "phidget_modbus": [
        {"key": "serial_number", "label": "Phidget Serial Number (optional)", "type": "number", "required": False},
        *_MODBUS_SERIAL_FORM_FIELDS,
    ],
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
        "capabilities": ["heater", "fan", "drum"],
    },
    # -----------------------------------------------------------------------
    # Giesen — S7 (8개 항목)
    # 출처: Giesen/*.aset
    # 공통: port=102, rack=0, slot=0, div=0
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
        "capabilities": ["heater", "fan", "drum"],
    },
    # W6A, W6E (W15A는 드럼 범위가 달라 giesen_w15a, W30A→.70, W45A/W60A→.90 은 host가 달라 별도 항목)
    # BT=db3/116/INT, ET=db3/112/INT
    "giesen_standard": {
        "display_name": "Giesen W6A / W6E",
        "brand": "Giesen",
        "models": ["W6A", "W6E"],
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
        },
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
        "capabilities": [],
    },
    # -----------------------------------------------------------------------
    # Probat — S7 (2개), WebSocket (2개), MODBUS (2개)
    # 출처: Probat/*.aset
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
        "capabilities": [],
    },
    # -----------------------------------------------------------------------
    # Kaleido — kaleido.py 전용 드라이버 (id=138)
    # 출처: Kaleido/Network.aset, Serial.aset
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
        "capabilities": ["heater", "fan", "drum"],
    },
    # -----------------------------------------------------------------------
    # Aillio Bullet R2 / R2 Pro — USB for RoasTime, 읽기 전용. BT=IBTS, ET=배기. 화력·팬·드럼 단계(×10)와
    # 원두 프로브·열풍·흡기·RPM·전력 등 Artisan이 해석하는 값도 읽는다(aillio_r2.py 머리말).
    # Artisan aillio_r2.py는 R2 전 기종을 같은 USB id(0483:a4cd)로 찾는다.
    # -----------------------------------------------------------------------
    "aillio_r2": {
        "display_name": "Aillio Bullet R2 / R2 Pro (USB)",
        "brand": "Aillio",
        "models": ["Bullet R2", "Bullet R2 Pro"],
        "protocol": "aillio_r2",
        "default_params": {},
        "capabilities": [],
    },
    # Aillio Bullet R1 — USB 0483:5741 (rev3 0483:a27e), read-only BT/ET.
    # 출처: Artisan aillio_r1.py, Aillio/Bullet_R1.aset(id 83), Bullet_R1_IBTS.aset(id 99).
    # 두 키는 같은 패킷을 읽고 BT/ET 자리만 다르다. R1: BT=원두 프로브, ET=드럼.
    # R1 IBTS(V1.5/V2): BT=IBTS, ET=원두 프로브. 화력·팬·드럼 단계(×10)와 배기 온도·프로브 RoR·
    # 팬 RPM·전압도 읽는다(읽기만, machine_capability.read_channels). 실기 미확인.
    "aillio_r1": {
        "display_name": "Aillio Bullet R1 (USB)",
        "brand": "Aillio",
        "models": ["Bullet R1"],
        "protocol": "aillio_r1",
        "default_params": {"ibts": False},
        "capabilities": [],
    },
    "aillio_r1_ibts": {
        "display_name": "Aillio Bullet R1 IBTS (USB)",
        "brand": "Aillio",
        "models": ["Bullet R1 V1.5 (IBTS)", "Bullet R1 V2"],
        "protocol": "aillio_r1",
        "default_params": {"ibts": True},
        "capabilities": [],
    },
    # HB-Roaster — Arduino TC4 시리얼(CHAN/READ), read-only BT/ET. tc4.py.
    # 출처: Artisan HB/Standard.aset(id 115 HB_BTET, CHAN;1300, 9600 8N1),
    # HB/Model_S.aset(id 126 ARC_BTET, CHAN;3400, 115200 8N1). 모델 목록은 Artisan 문서
    # (docs.artisan.tools/desktop/machines/hb)에 L3S를 더했다. L3S 근거는 제조사 문서다
    # (docs/research/hb/): HB-L3S-G 사용 설명서와 Artisan 연결 설명서가 TC4·115200·CH340,
    # 채널 1=배기, 2=열풍, 3=원두, 4=드럼 환경 온도를 적는다. Model S 맵과 같다.
    # Standard: BT=채널 3, ET=채널 1(Inlet). Model S: BT=채널 3, ET=채널 4(Drum).
    # 연결할 때 UNITS;C를 한 번 보낸다(제조사 설명서의 Artisan TC4 장치 흐름). 실기 미확인.
    "hb_standard": {
        "display_name": "HB-Roaster Standard (USB)",
        "brand": "HB",
        "models": ["M2", "M6", "L2", "L6"],
        "protocol": "tc4",
        "default_params": {
            "comport": "",
            "baudrate": 9600,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "chan": "1300",
            "bt_channel": 3,
            "et_channel": 1,
            # Artisan HB_DTIT. 옛 시스템의 채널 이름은 출처마다 달라 번호로만 적는다.
            "extra_chan": "2400",
            "extra_labels": ["CH2", "CH4"],
            "interval": 1,
        },
        "capabilities": [],
    },
    "hb_model_s": {
        "display_name": "HB-Roaster Model S (USB)",
        "brand": "HB",
        "models": ["M2S", "M6S", "L2S", "L3S", "L6S"],
        "protocol": "tc4",
        "default_params": {
            "comport": "",
            "baudrate": 115200,
            "bytesize": 8,
            "parity": "N",
            "stopbits": 1,
            "chan": "3400",
            "bt_channel": 3,
            "et_channel": 4,
            # Artisan ARC_METIT. 이름은 제조사 설명서: 1=배기, 2=열풍.
            "extra_chan": "1200",
            "extra_labels": ["Exhaust", "Inlet"],
            "interval": 1,
        },
        "capabilities": [],
    },
    # Santoker RX5 Master — Bluetooth LE / WiFi TCP, read-only BT/ET.
    # Cube, Cube PID, Q Series: Santoker/{Cube,Cube_PID,Q_Series_Bluetooth,Q_Series_WiFi}.aset (Artisan c86685ae9)도
    # 같은 장치(id 134 Santoker BT/ET), 같은 Nordic UART UUID·포트 20001, BT F3·ET F4 ÷10이다.
    # 이 키는 읽기 전용이라 aset의 santoker(ca/c0/fa) 슬라이더와 추가 태그(FA·CA·C0·F8·F0·F5·F6)는 쓰지 않는다.
    "santoker_rx": {
        "display_name": "Santoker RX5 Master / Cube / Q Series (Bluetooth / WiFi)",
        "brand": "Santoker",
        "models": ["RX5 Master", "Cube", "Cube PID", "Q Series Bluetooth", "Q Series WiFi"],
        "protocol": "santoker_rx",
        "default_params": {"mode": "ble", "address": "", "host": "10.10.100.254", "port": 20001},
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
        "capabilities": [],
    },
    # -----------------------------------------------------------------------
    # Diedrich — MODBUS (CR/DR) + Phidget (Data Logging)
    # 출처: Artisan Diedrich/CR.aset, DR.aset (master 4ff0cb7). 둘은 host만 다르다.
    # 배출·호퍼·드럼 쓰기는 aset에 없다.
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
        "capabilities": [],
    },
    # Controls: Besca/BSC_{automatic,full_automatic}.aset sliders (both files the same) and Cropster 5.13.2
    # BescaAutoSource (same registers; default converters gas 0–4500, drum 100–500, fan 125–375 raw for 0–100 %).
    # Burner writeSingle 3904 raw = 45·v and drum 1001 raw = 4·v+100: both sources agree. Readback of the same cells
    # is Cropster's. Fan (1003) stays out: Artisan 2.57·v+100, Cropster 2.5·v+125. PID on/off (coil 2009) and the
    # SV (reg 20) are buttons/PID settings and are not mapped. Full automatic's afterburner temp (reg 10) is not read.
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
                "heater": {
                    "register": 3904, "func": 3, "unit_id": 1, "float": False, "div": 0, "mode": "", "unit": "%",
                    "multiplier": 45,
                },
                "drum": {
                    "register": 1001, "func": 3, "unit_id": 1, "float": False, "div": 0, "mode": "", "unit": "%",
                    "multiplier": 4, "raw_offset": 100,
                },
            },
            "write_map": {
                "heater": {"register": 3904, "unit_id": 1, "single": True, "min": 0, "max": 100, "unit": "%", "multiplier": 45},
                "drum": {
                    "register": 1001, "unit_id": 1, "single": True, "min": 0, "max": 100, "unit": "%",
                    "multiplier": 4, "raw_offset": 100,
                },
            },
        },
        "capabilities": ["heater", "drum"],
    },
    # Bee — 출처: Besca/Bee.aset + Cropster 5.13.2 BescaManualSource (BEE, 일치).
    # RTU 9600 8N1, 컨트롤러 하나(unit 1): BT input 0, ET input 10, ÷10. 읽기 전용.
    # Bee_v2.aset(holding 45/46)은 besca_bsc_manual_v2와 같은 맵이다.
    "besca_bee": {
        "display_name": "Besca Bee",
        "brand": "Besca",
        "models": ["Bee"],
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
                "ET": {"register": 10, "func": 4, "unit_id": 1, "float": False, "div": 1, "mode": "C"},
            },
        },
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
        "capabilities": ["heater", "fan", "drum"],
    },
    # -----------------------------------------------------------------------
    # Easyster — MODBUS (2개 항목)
    # 출처: Easyster/*.aset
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
        "capabilities": ["heater", "fan", "drum"],
    },
    # -----------------------------------------------------------------------
    # Proaster — MODBUS (2개 항목)
    # 출처: Proaster/*.aset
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
        "capabilities": [],
    },
    # -----------------------------------------------------------------------
    # Trinitas — MODBUS (2개 항목: T2계열 / T7계열은 레지스터 맵이 완전히 다름)
    # 출처: TRINITAS/*.aset. 읽기만(Artisan에도 쓰기 없음). 공식 문서: 풍량은 일부 T2·모든 T7, 가스는 일부 T7, 단위 %.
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
        "capabilities": [],
    },
    # -----------------------------------------------------------------------
    # Phidget — USB 센서 인터페이스 (범용)
    # 출처: Phidget/*.aset
    # 읽기 전용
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
        "capabilities": [],
    },
    # -----------------------------------------------------------------------
    # Loring — MODBUS TCP (2개 항목: Smart Roast / Smart Roast Auto)
    # 출처: artisan Machines/Loring/Smart_Roast.aset, Smart_Roast_Auto.aset
    # Artisan MODBUS()는 input1을 BT(temp2), input2를 ET(temp1)로 둔다.
    # 모델: S7, S15, S35, S70 (동일 프로토콜). aset 기본 크기는 S7.
    # PID/slider/button 쓰기 없음. host 192.168.1.199:502, wordorderLittle.
    # 주의:
    #   - 온도는 32-bit BCD, div=1(÷10), mode=F → °C
    #   - 778은 {3}=Burner. 16-bit BCD 정수, div=0. 드럼이 아니다.
    # Artisan은 Smart Roast Auto만 input6=284 func=2. extra "auto"는 bit(0,x).
    # 우리는 Cropster LoringPlcSource처럼 두 키 모두 284를 읽는다(선택 채널: 없는 PLC면 3회 실패 후 끔).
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
        "models": ["S7", "S15", "S35", "S70", "Smart Roast"],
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
                    "label": "Inlet",
                    "unit": "°C",
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "bcd": True,
                    "div": 1,
                    "mode": "F",
                },
                "stack": {
                    "register": 772,
                    "label": "Stack",
                    "unit": "°C",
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
        "capabilities": ["heater"],
    },
    # Smart Roast Auto — 채널은 Smart Roast와 같다. 저장된 머신 호환을 위해 키를 유지한다.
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
                    "label": "Inlet",
                    "unit": "°C",
                    "func": 3,
                    "unit_id": 1,
                    "float": False,
                    "bcd": True,
                    "div": 1,
                    "mode": "F",
                },
                "stack": {
                    "register": 772,
                    "label": "Stack",
                    "unit": "°C",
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
        "capabilities": ["heater"],
    },
    # -----------------------------------------------------------------------
    # Toper PLC — MODBUS TCP. TKM-SX (Omron) / Cafemino (Schneider Modicon)
    # 출처: Toper/PLC.aset. Artisan comm.py: input1=BT, input2=ET.
    # 샵·산업용 TKM-SX가 같은 맵이라 enterprise 게이트 안 함.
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
        "capabilities": [],
    },
    # Toper Version 2 (TKM-SX Control) — 출처: Toper/PLC_Control.aset + Cropster 5.13.2 ToperV2Source.
    # BT 0, ET 2, 버너 온도 20 (÷10). 화력 1105, 풍량 1040, 드럼 1215 (정수 %, 피드백 = 쓰기 셀).
    # 쓰기 writeSingle 0–100: 화력 1105, 풍량 1040은 Cropster·aset 슬라이더·aset quantifier가 일치.
    # 드럼은 읽기만: Cropster는 1215에 쓰지만 aset 드럼 슬라이더는 1105(화력 셀)에 쓴다.
    # aset 곡선 이름은 1105={1}(Drum), 1215={3}(Burner)로 뒤바뀌어 있다(quantifier는 Cropster와 같다).
    # Cropster의 코일 쓰기(드럼·교반기·쿨러·투입·배출, FC5)는 우리 어댑터에 없어서 넣지 않는다.
    "toper_v2": {
        "display_name": "Toper TKM-SX Control (Version 2)",
        "brand": "Toper",
        "models": ["TKM-SX Control"],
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
                "BT": {"register": 0, "func": 3, "unit_id": 1, "float": False, "div": 1, "mode": "C"},
                "ET": {"register": 2, "func": 3, "unit_id": 1, "float": False, "div": 1, "mode": "C"},
                "heater": {"register": 1105, "func": 3, "unit_id": 1, "float": False, "div": 0, "mode": "", "unit": "%"},
                "fan": {"register": 1040, "func": 3, "unit_id": 1, "float": False, "div": 0, "mode": "", "unit": "%"},
                "drum": {"register": 1215, "func": 3, "unit_id": 1, "float": False, "div": 0, "mode": "", "unit": "%"},
                "burner_temp": {"label": "Burner Temp", "unit": "°C", "register": 20, "func": 3, "unit_id": 1, "float": False, "div": 1, "mode": "C"},
            },
            "write_map": {
                "heater": {"register": 1105, "unit_id": 1, "single": True, "min": 0, "max": 100, "unit": "%"},
                "fan": {"register": 1040, "unit_id": 1, "single": True, "min": 0, "max": 100, "unit": "%"},
            },
        },
        "capabilities": ["heater", "fan"],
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
    # 미포함: 기기 PID(SV 500, on/off 502),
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
    unit_id: int = 1,
    signed: bool = False,
) -> dict[str, Any]:
    spec: dict[str, Any] = {
        "register": register,
        "func": code,
        "unit_id": unit_id,
        "float": float_,
        "div": div,
        "mode": mode,
    }
    if signed:
        spec["signed"] = True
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
    # aset host=192.268.5.89(Artisan 2026-11 master도 그대로)는 유효한 IPv4가 아니다.
    # 192.168 오타로 보고 192.168.5.89를 기본값으로 둔다. 실제 IP는 현장에서 확인.
    "neuhaus_neoroast": _factory_modbus(
        display_name="Neuhaus Neotec Neoroast",
        brand="Neuhaus Neotec",
        models=["Neoroast"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.5.89",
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


# ---------------------------------------------------------------------------
# Cropster 5.13.2 대조로 추가한 프리셋 (docs/research/cropster-missing-machines-2026-12-06.md, Class A).
# 주소는 Cropster 바이트코드에서 다시 확인했다. Cropster는 블록을 읽고 인덱스로 꺼낸다:
# 절대 주소 = 블록 시작 + 인덱스. 32비트 float은 따로 적지 않으면 low word 먼저("little").
# 쓰기는 Cropster 주소·배율이 분명하고 Artisan(.aset)과 어긋나지 않는 채널만 넣는다.
# 전부 실기 미검증.
# ---------------------------------------------------------------------------
def _serial(
    mode: str,
    *,
    baudrate: int,
    registers: dict[str, dict[str, Any]],
    parity: str = "N",
    stopbits: int = 1,
    bytesize: int = 8,
    word_order: str | None = None,
) -> dict[str, Any]:
    """RTU/ASCII 프리셋. host는 쓰지 않는 자리 값이고 포트는 사용자가 고른다."""
    return {
        **_modbus_net(mode=mode, host="127.0.0.1", word_order=word_order, registers=registers),
        "comport": "",
        "baudrate": baudrate,
        "bytesize": bytesize,
        "parity": parity,
        "stopbits": stopbits,
    }


def _single(register: int, lo: float, hi: float, unit: str, *, unit_id: int = 1, multiplier: int = 0) -> dict[str, Any]:
    """FC6 writeSingle, INT16. multiplier가 있으면 논리값 × multiplier를 쓴다."""
    spec: dict[str, Any] = {"register": register, "unit_id": unit_id, "single": True, "min": lo, "max": hi, "unit": unit}
    if multiplier:
        spec["multiplier"] = multiplier
    return spec


def _scaled(
    register: int, lo: float, hi: float, unit: str, *,
    unit_id: int = 1, multiplier: float = 1, raw_offset: float = 0, kind: str = "single", fc16: bool = False,
) -> dict[str, Any]:
    """Integer write: single (FC6, or FC16 one register with fc16) or int32 (FC16 two registers)."""
    spec: dict[str, Any] = {"register": register, "unit_id": unit_id, kind: True, "min": lo, "max": hi, "unit": unit}
    if fc16:
        spec["fc16_single"] = True
    if multiplier != 1:
        spec["multiplier"] = multiplier
    if raw_offset:
        spec["raw_offset"] = raw_offset
    return spec


def _readback(channel: dict[str, Any], *, multiplier: float = 1, raw_offset: float = 0) -> dict[str, Any]:
    """A read channel decoded with the write's own scale: value = (raw − raw_offset) / multiplier."""
    spec = dict(channel)
    if multiplier != 1:
        spec["multiplier"] = multiplier
    if raw_offset:
        spec["raw_offset"] = raw_offset
    return spec


# BellaTW / Vortecs Pro / Yang-Chia: Cropster는 같은 드라이버(BellaTWSource)를 쓴다.
# RTU 9600 8O1, holding 138 ÷10, BT = unit 1, ET = unit 2. 출처 aset 셋 다 같은 값이다.
def _bellatw_params() -> dict[str, Any]:
    return _serial(
        "rtu",
        baudrate=9600,
        parity="O",
        registers={"BT": _mb(138, div=1), "ET": _mb(138, div=1, unit_id=2)},
    )


# Mill City Digital Control Panel 1000/1200 (Cropster VERSION4 = MillCityMcrSource).
# RTU 19200 8N2, unit 1, holding 4096–4102: 4096 ET(배기·환경 같은 값), 4097 드럼 온도, 4098 BT,
# 4099 인렛 (÷10), 4100 가스 압력 signed, 4101 드럼 Hz ÷100, 4102 풍량 Hz ÷100.
# 가스 원값은 Pa다: Cropster ÷1000 = kPa, aset ÷10 = daPa. Artisan 쓰기(4638/4636/4608)는 Cropster에 없어 넣지 않는다.
# 온도 단위는 Cropster 사용자 설정이고 aset은 _C/_F 두 벌이라 키를 둘로 나눈다.
def _mill_city_dcp_params(mode: str) -> dict[str, Any]:
    return _serial(
        "rtu",
        baudrate=19200,
        stopbits=2,
        registers={
            "BT": _mb(4098, div=1, mode=mode),
            "ET": _mb(4096, div=1, mode=mode),
            "heater": _mb(4100, mode="", unit="Pa", signed=True),
            "fan": _mb(4102, div=2, mode="", unit="Hz"),
            "drum": _mb(4101, div=2, mode="", unit="Hz"),
            "inlet": _mb(4099, div=1, mode=mode, unit="°C", label="Inlet"),
            "drum_temp": _mb(4097, div=1, mode=mode, unit="°C", label="Drum Temp"),
        },
    )


# Mill City Standard Control Panel (Cropster VERSION5 = Delta, VERSION5B = Fotek, MillCityV5Source).
# RTU 9600 8N2. BT unit 1 reg 0, ET unit 1 reg 3 (÷10). 드럼 온도 unit 5(Delta 18176 / Fotek 257, ÷10)와
# 풍량 unit 6 reg 8451(÷100 Hz)은 Cropster도 선택 채널로 읽는다 → 선택 채널(extra)로 둔다.
# 드럼 온도 컨트롤러는 aset _C 파일에서도 mode F라 두 키 모두 °F로 읽는다(Cropster는 같은 단위로 본다).
def _mill_city_scp_params(mode: str, drum_temp_register: int) -> dict[str, Any]:
    return _serial(
        "rtu",
        baudrate=9600,
        stopbits=2,
        registers={
            "BT": _mb(0, div=1, mode=mode),
            "ET": _mb(3, div=1, mode=mode),
            "drum_temp": _mb(drum_temp_register, div=1, mode="F", unit="°C", label="Drum Temp", unit_id=5),
            "airflow": _mb(8451, div=2, mode="", unit="Hz", label="Airflow", unit_id=6),
        },
    )


ROASTER_REGISTRY.update({
    # Atilla Gold Plus — 출처: Atilla/GOLD_plus_7''.aset + Cropster 5.13.2 AtillaSource (VERSION1, 일치).
    # TCP, float low word 먼저: BT 0, ET 2, 가스 4, 드럼 6, 풍량 8. aset은 BT·ET만 읽는다.
    # VERSION1 단위(Cropster getUnit): 가스 mbar, 풍량 RPM, 드럼 RPM. 쓰기 없음.
    "atilla_gold_plus": _factory_modbus(
        display_name="Atilla Gold Plus",
        brand="Atilla",
        models=["Gold Plus"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.0.20",
            word_order="little",
            registers={
                "BT": _mb(0, float_=True),
                "ET": _mb(2, float_=True),
                "heater": _mb(4, float_=True, mode="", unit="mbar"),
                "fan": _mb(8, float_=True, mode="", unit="RPM"),
                "drum": _mb(6, float_=True, mode="", unit="RPM"),
            },
        ),
    ),
    # 출처: BellaTW/EVO.aset + Cropster 5.13.2 BellaTWSource (일치). 읽기 전용.
    "bellatw_evo": _factory_modbus(
        display_name="Bella TW EVO",
        brand="Bella TW",
        models=["EVO"],
        params=_bellatw_params(),
    ),
    # 출처: Vortecs/Pro.aset + Cropster 5.13.2 VortecsProSourceFactory(BellaTWSource) (일치). 읽기 전용.
    "vortecs_pro": _factory_modbus(
        display_name="Vortecs Pro",
        brand="Vortecs",
        models=["Pro"],
        params=_bellatw_params(),
    ),
    # 출처: Yangchia/8xxn.aset + Cropster 5.13.2 YangChiaSourceFactory(BellaTWSource) (일치). 읽기 전용.
    "yangchia_8xxn": _factory_modbus(
        display_name="Yang-Chia 8xxN",
        brand="Yang-Chia",
        models=["8xxN"],
        params=_bellatw_params(),
    ),
    # Berto — 출처: Berto/Essential.aset, Autonics_Control.aset + Cropster 5.13.2 BertoSource (쓰기 일치).
    # RTU 9600 8N2. 온도는 input 1000 ÷10, unit 1 BT · 2 ET · 3 드럼 온도 · 4 인렛.
    # 화력: holding 1 unit 1 ÷10, 쓰기 같은 셀 ×10 (0–100). aset은 읽기를 원값으로 두지만 쓰기 factor 10은 같다.
    # 풍량: input 1000 unit 12 원값, 쓰기 holding 0 unit 12 원값 (0–100).
    # D.aset·One.aset은 BT·ET 컨트롤러뿐이라 이 키에 넣지 않는다(unit 3/4/12 없음).
    "berto_pids": _factory_modbus(
        display_name="Berto Essential / Autonics Control",
        brand="Berto",
        models=["Essential", "Autonics Control"],
        capabilities=["heater", "fan"],
        params={
            **_serial(
                "rtu",
                baudrate=9600,
                stopbits=2,
                registers={
                    "BT": _mb(1000, code=4, div=1),
                    "ET": _mb(1000, code=4, div=1, unit_id=2),
                    "heater": _mb(1, div=1, mode="", unit="%"),
                    "fan": _mb(1000, code=4, mode="", unit="%", unit_id=12),
                    "drum_temp": _mb(1000, code=4, div=1, unit="°C", label="Drum Temp", unit_id=3),
                    "inlet": _mb(1000, code=4, div=1, unit="°C", label="Inlet", unit_id=4),
                },
            ),
            "write_map": {
                "heater": _single(1, 0, 100, "%", multiplier=10),
                "fan": _single(0, 0, 100, "%", unit_id=12),
            },
        },
    ),
    # Caparaó Prime Line — 출처: Caparao/Prime_Line.aset + Cropster 5.13.2 CaparaoSource (일치).
    # TCP, BT 58 · ET 60 float low word 먼저. 풍량 2 %, 드럼 8 RPM, 화력 14 % (정수, 피드백 = 쓰기 셀).
    # 쓰기 writeSingle 원값: 풍량 40–100, 드럼 30–65 RPM, 화력 5–100.
    "caparao_prime_line": _factory_modbus(
        display_name="Caparaó Prime Line",
        brand="Caparaó",
        models=["Prime Line"],
        capabilities=["heater", "fan", "drum"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.5.11",
            word_order="little",
            registers={
                "BT": _mb(58, float_=True),
                "ET": _mb(60, float_=True),
                "heater": _mb(14, mode="", unit="%"),
                "fan": _mb(2, mode="", unit="%"),
                "drum": _mb(8, mode="", unit="RPM"),
            },
            write_map={
                "heater": _single(14, 5, 100, "%"),
                "fan": _single(2, 40, 100, "%"),
                "drum": _single(8, 30, 65, "RPM"),
            },
        ),
    ),
    # Carmomaq 2.0 계열 — 출처: Carmomaq/{Caloratto,Masteratto,Speciatto,Stratto}_2.0.aset, Stratto_Lab.aset
    # + Cropster 5.13.2 CarmomaqNetworkSource (일치). TCP, BT 43 · ET 44 ÷10, 화력 45 · 드럼 46 · 풍량 47 원값.
    # 쓰기 writeSingle 원값: 화력 0–100, 드럼·풍량 0–120 (Cropster 단위 %, 기기 범위가 120까지).
    # Caloratto-Materatto Legacy(8000/8001)는 다른 맵이다.
    "carmomaq_plc": _factory_modbus(
        display_name="Carmomaq 2.0 (PLC)",
        brand="Carmomaq",
        models=["Caloratto 2.0", "Masteratto 2.0", "Speciatto 2.0", "Stratto 2.0", "Stratto Lab"],
        capabilities=["heater", "fan", "drum"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.5.11",
            registers={
                "BT": _mb(43, div=1),
                "ET": _mb(44, div=1),
                "heater": _mb(45, mode="", unit="%"),
                "fan": _mb(47, mode="", unit="%"),
                "drum": _mb(46, mode="", unit="%"),
            },
            write_map={
                "heater": _single(45, 0, 100, "%"),
                "fan": _single(47, 0, 120, "%"),
                "drum": _single(46, 0, 120, "%"),
            },
        ),
    ),
    # Coffed 자동 — 출처: Coffed/SR{5,15,25,60}_automatic.aset + Cropster 5.13.2 CoffedNetworkSource.
    # TCP, BT 0 · ET 10 ÷100, 풍량 20 %, 드럼 30 RPM, 화력 40 % (정수, 피드백 = 쓰기 셀). 주소는 일치.
    # 화력만 쓴다(writeSingle 40, Cropster 기본 0–100; aset 슬라이더는 20–100).
    # 풍량·드럼은 읽기만: Cropster 기본 범위(풍량 45–100, 드럼 22–100)가 aset 모델별 범위
    # (풍량 하한 45–65, 드럼 상한 SR60 45 ~ SR5/15 70)보다 넓어 한 키로 안전한 범위를 정할 수 없다.
    "coffed_automatic": _factory_modbus(
        display_name="Coffed SR Automatic",
        brand="Coffed",
        models=["SR5 Automatic", "SR15 Automatic", "SR25 Automatic", "SR60 Automatic"],
        capabilities=["heater"],
        params=_modbus_net(
            mode="tcp",
            host="10.0.0.100",
            registers={
                "BT": _mb(0, div=2),
                "ET": _mb(10, div=2),
                "heater": _mb(40, mode="", unit="%"),
                "fan": _mb(20, mode="", unit="%"),
                "drum": _mb(30, mode="", unit="RPM"),
            },
            write_map={"heater": _single(40, 0, 100, "%")},
        ),
    ),
    # Coffed SR3 수동 — 출처: Coffed/SR3_manual.aset + Cropster 5.13.2 CoffedSerialSource (SR3, 일치).
    # RTU 115200 8N2, holding 52 ÷10, BT = unit 4, ET = unit 3. 읽기 전용.
    "coffed_sr3_manual": _factory_modbus(
        display_name="Coffed SR3 Manual",
        brand="Coffed",
        models=["SR3 Manual"],
        params=_serial(
            "rtu",
            baudrate=115200,
            stopbits=2,
            registers={"BT": _mb(52, div=1, unit_id=4), "ET": _mb(52, div=1, unit_id=3)},
        ),
    ),
    # Coffed SR3 수동 Delta — 출처: Coffed/SR3_manual_delta.aset + Cropster 5.13.2 CoffedSerialSource
    # (SR3_DELTA: 이름이 DELTA로 끝나면 9600 1 stop bit, reg 4096; 일치). BT = unit 4, ET = unit 3, ÷10. 읽기 전용.
    "coffed_sr3_manual_delta": _factory_modbus(
        display_name="Coffed SR3 Manual (Delta)",
        brand="Coffed",
        models=["SR3 Manual Delta"],
        params=_serial(
            "rtu",
            baudrate=9600,
            registers={"BT": _mb(4096, div=1, unit_id=4), "ET": _mb(4096, div=1, unit_id=3)},
        ),
    ),
    # Cogen Series C — 출처: Cogen/Series_C.aset + Cropster 5.13.2 CogenPlcSource (주소·쓰기 일치).
    # TCP, float low word 먼저. input 0 BT, input 2 드럼 온도(aset ET 자리, ET로 둔다).
    # holding 108 드럼 압력 Pa, 114 드럼 RPM, 117 풍량 % (float), 168 가스 단계(정수 0–10).
    # unit: Cropster는 0(setUnitID 없음), aset은 1. TCP PLC는 unit을 보지 않으니 다른 프리셋처럼 1로 둔다.
    # 쓰기: 풍량 writeWord 117 0–100 %, 드럼 writeWord 114 0–68 RPM.
    # 화력(writeSingle 168, 0–10 단계)은 넣지 않는다: % 아닌 화력을 자동 화력 경로(Replay·배출 정책)가
    # 전부 단계 단위로 다루는지 확인하지 못했다.
    "cogen_series_c": _factory_modbus(
        display_name="Cogen Series C",
        brand="Cogen",
        models=["Series C"],
        capabilities=["fan", "drum"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.1.42",
            word_order="little",
            registers={
                "BT": _mb(0, code=4, float_=True),
                "ET": _mb(2, code=4, float_=True),
                "heater": _mb(168, mode="", unit="step"),
                "fan": _mb(117, float_=True, mode="", unit="%"),
                "drum": _mb(114, float_=True, mode="", unit="RPM"),
                "drum_pressure": _mb(108, float_=True, mode="", unit="Pa", label="Drum Pressure"),
            },
            write_map={
                "fan": {"register": 117, "unit_id": 1, "float": True, "min": 0, "max": 100, "unit": "%"},
                "drum": {"register": 114, "unit_id": 1, "float": True, "min": 0, "max": 68, "unit": "RPM"},
            },
        ),
    ),
    # Cogen Series C V2 — 출처: Cogen/Series_C_V2.aset + Cropster 5.13.2 CogenV2Source (일치).
    # S7 rack 0 slot 0, DB6: REAL 400 BT, 404 드럼 온도(aset ET 자리), 412 드럼 압력 Pa, 464 드럼 RPM,
    # INT 544 가스 단계(1–10), REAL 558 드럼 압력 설정.
    # 쓰기: 드럼 압력 설정 REAL 558 0–300 Pa, 드럼 REAL 464 0–69 RPM. Cropster는 쓴 뒤 다시 읽어 확인한다.
    # 화력(INT 544, 1–10 단계)은 Series C와 같은 이유로 넣지 않는다.
    # 기본 IP: Cropster 비어 있음, aset 127.0.0.1 → S7 자리 값.
    "cogen_series_c_v2": {
        **_factory_s7(
            display_name="Cogen Series C V2",
            brand="Cogen",
            models=["Series C V2"],
            params={
                **_s7(
                    host="192.168.1.100",
                    channels=[
                        {"role": "BT", "db": 6, "offset": 400, "area": 6, "type": 1, "div": 0, "mode": "C"},
                        {"role": "ET", "db": 6, "offset": 404, "area": 6, "type": 1, "div": 0, "mode": "C"},
                        {"role": "heater", "db": 6, "offset": 544, "area": 6, "type": 0, "div": 0, "unit": "step"},
                        {"role": "fan", "db": 6, "offset": 412, "area": 6, "type": 1, "div": 0, "unit": "Pa"},
                        {"role": "drum", "db": 6, "offset": 464, "area": 6, "type": 1, "div": 0, "unit": "RPM"},
                        {"role": "airflow_setpoint", "label": "Drum Pressure Setpoint", "unit": "Pa",
                         "db": 6, "offset": 558, "area": 6, "type": 1, "div": 0},
                    ],
                ),
                "slot": 0,
                "write_map": {
                    "fan": {
                        "db": 6, "offset": 558, "area": 6, "type": 1, "div": 0,
                        "min": 0, "max": 300, "unit": "Pa", "verify_readback": True,
                    },
                    "drum": {
                        "db": 6, "offset": 464, "area": 6, "type": 1, "div": 0,
                        "min": 0, "max": 69, "unit": "RPM", "verify_readback": True,
                    },
                },
            },
        ),
        "capabilities": ["fan", "drum"],
    },
    # Fabrica Roasters — 출처: Fabrica/Roasters.aset + Cropster 5.13.2 FabricaRoastersSource (일치).
    # Modbus ASCII 9600 8N1, holding 4096 ÷10, BT = unit 1, ET = unit 2. 단위는 Cropster 사용자 설정, aset은 °C.
    "fabrica_roasters": _factory_modbus(
        display_name="Fabrica Roasters",
        brand="Fabrica",
        models=["Roasters"],
        params=_serial(
            "ascii",
            baudrate=9600,
            registers={"BT": _mb(4096, div=1), "ET": _mb(4096, div=1, unit_id=2)},
        ),
    ),
    # Garanti GKPX — 출처: Garanti/GKPX.aset + Cropster 5.13.2 GarantiSource (일치).
    # RTU 9600 8N1, holding 4096 ÷10, BT = unit 1, ET = unit 2. 읽기 전용.
    "garanti_gkpx": _factory_modbus(
        display_name="Garanti GKPX",
        brand="Garanti",
        models=["GKPX"],
        params=_serial(
            "rtu",
            baudrate=9600,
            registers={"BT": _mb(4096, div=1), "ET": _mb(4096, div=1, unit_id=2)},
        ),
    ),
    # Joper PLC — 출처: Joper/PLC.aset + Cropster 5.13.2 JoperNetworkSource (일치).
    # TCP, holding 979–990 전부 ÷10: 979 BT, 980 ET, 981 기타 온도, 982 환경 온도, 983 드럼 RPM,
    # 984 드럼 압력 Pa, 985 가스 %, 988 가스 설정, 989 드럼 설정 %, 990 풍량 설정 %.
    # 쓰기 writeSingle ×10 (0–100 %): 가스 988, 풍량 987, 드럼 986.
    # 드럼·풍량은 읽는 셀(989/990)과 쓰는 셀(986/987)이 다르다. Cropster 코드와 aset 슬라이더가 둘 다 그렇다.
    "joper_plc": _factory_modbus(
        display_name="Joper PLC",
        brand="Joper",
        models=["PLC"],
        capabilities=["heater", "fan", "drum"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.100.20",
            registers={
                "BT": _mb(979, div=1),
                "ET": _mb(980, div=1),
                "heater": _mb(985, div=1, mode="", unit="%"),
                "fan": _mb(990, div=1, mode="", unit="%"),
                "drum": _mb(989, div=1, mode="", unit="%"),
                "other_temp": _mb(981, div=1, unit="°C", label="Other Temp"),
                "environmental": _mb(982, div=1, unit="°C", label="Environmental Temp"),
                "drum_speed": _mb(983, div=1, mode="", unit="RPM", label="Drum Speed"),
                "drum_pressure": _mb(984, div=1, mode="", unit="Pa", label="Drum Pressure"),
                "gas_setpoint": _mb(988, div=1, mode="", unit="%", label="Gas Setpoint"),
            },
            write_map={
                "heater": _single(988, 0, 100, "%", multiplier=10),
                "fan": _single(987, 0, 100, "%", multiplier=10),
                "drum": _single(986, 0, 100, "%", multiplier=10),
            },
        ),
    ),
    # KapoK — 출처: KapoK/USB.aset, USB_Inlet.aset + Cropster 5.13.2 KapokSource.
    # Modbus ASCII 9600 8N1, Delta PV holding 18176 ÷10, 컨트롤러마다 unit 하나.
    # BT·ET unit은 aset을 따른다: BT = unit 2, ET = unit 1 (Nordic Delta와 같은 배치).
    # Cropster는 기본 BT 1 / ET 2이고 사용자가 1–3에서 고른다. 인렛 unit 3은 USB_Inlet에만 있어 선택 채널이다.
    "kapok_usb": _factory_modbus(
        display_name="KapoK USB",
        brand="KapoK",
        models=["USB", "USB Inlet"],
        params=_serial(
            "ascii",
            baudrate=9600,
            registers={
                "BT": _mb(18176, div=1, unit_id=2),
                "ET": _mb(18176, div=1),
                "inlet": _mb(18176, div=1, unit="°C", label="Inlet", unit_id=3),
            },
        ),
    ),
    # Kraffe PLC — 출처: Kraffe/PLC.aset + Cropster 5.13.2 KraffePlcSource (일치).
    # RTU 9600 8N1, unit 1, holding 22 BT · 23 ET · 24 실내 온도 (÷10). 단위는 Cropster 사용자 설정, aset은 °C.
    "kraffe_plc": _factory_modbus(
        display_name="Kraffe PLC",
        brand="Kraffe",
        models=["PLC"],
        params=_serial(
            "rtu",
            baudrate=9600,
            registers={
                "BT": _mb(22, div=1),
                "ET": _mb(23, div=1),
                "ambient": _mb(24, div=1, unit="°C", label="Ambient Temp"),
            },
        ),
    ),
    # Lilla PLC — 출처: Lilla/PLC.aset + Cropster 5.13.2 LillaPlcSource (일치).
    # S7 rack 0 slot 0, DB100 REAL: 0 BT, 4 버너 온도, 8 ET, 12 스택 온도. 전부 °F
    # (Cropster getUnit FAHRENHEIT, aset S7 mode 2 = F). 읽기 전용.
    "lilla_plc": _factory_s7(
        display_name="Lilla PLC",
        brand="Lilla",
        models=["PLC"],
        params={
            **_s7(
                host="192.168.1.100",
                channels=[
                    {"role": "BT", "db": 100, "offset": 0, "area": 6, "type": 1, "div": 0, "mode": "F"},
                    {"role": "ET", "db": 100, "offset": 8, "area": 6, "type": 1, "div": 0, "mode": "F"},
                    {"role": "burner_temp", "label": "Burner Temp", "unit": "°C",
                     "db": 100, "offset": 4, "area": 6, "type": 1, "div": 0, "mode": "F"},
                    {"role": "stack", "label": "Stack Temp", "unit": "°C",
                     "db": 100, "offset": 12, "area": 6, "type": 1, "div": 0, "mode": "F"},
                ],
            ),
            "slot": 0,
        },
    ),
    # Mill City — 위 _mill_city_* 설명 참고. 출처: Mill City Roasters/Digital_Control_Panel_{1000,1200}_{C,F}.aset,
    # Standard_Control_Panel_({Delta,Fotek})_{C,F}.aset + Cropster 5.13.2 MillCityMcrSource / MillCityV5Source (일치).
    "mill_city_dcp_c": _factory_modbus(
        display_name="Mill City Digital Control Panel (°C)",
        brand="Mill City Roasters",
        models=["Digital Control Panel 1000", "Digital Control Panel 1200"],
        params=_mill_city_dcp_params("C"),
    ),
    "mill_city_dcp_f": _factory_modbus(
        display_name="Mill City Digital Control Panel (°F)",
        brand="Mill City Roasters",
        models=["Digital Control Panel 1000", "Digital Control Panel 1200"],
        params=_mill_city_dcp_params("F"),
    ),
    "mill_city_scp_delta_c": _factory_modbus(
        display_name="Mill City Standard Control Panel, Delta (°C)",
        brand="Mill City Roasters",
        models=["Standard Control Panel (Delta)"],
        params=_mill_city_scp_params("C", 18176),
    ),
    "mill_city_scp_delta_f": _factory_modbus(
        display_name="Mill City Standard Control Panel, Delta (°F)",
        brand="Mill City Roasters",
        models=["Standard Control Panel (Delta)"],
        params=_mill_city_scp_params("F", 18176),
    ),
    "mill_city_scp_fotek_c": _factory_modbus(
        display_name="Mill City Standard Control Panel, Fotek (°C)",
        brand="Mill City Roasters",
        models=["Standard Control Panel (Fotek)"],
        params=_mill_city_scp_params("C", 257),
    ),
    "mill_city_scp_fotek_f": _factory_modbus(
        display_name="Mill City Standard Control Panel, Fotek (°F)",
        brand="Mill City Roasters",
        models=["Standard Control Panel (Fotek)"],
        params=_mill_city_scp_params("F", 257),
    ),
    # RCE Automatyka (Mitsubishi PLC) — 출처: Cropster 5.13.2 RceMitsubishiSource. Artisan 프리셋 없음.
    # TCP, holding 231–255: BT 231 · ET 233 float low word 먼저, 드럼 250 RPM, 풍량 253 %, 가스 255 % (정수).
    # 쓰기 writeSingle 원값: 가스 5–100, 풍량 20–100, 드럼 9–43 RPM.
    # Cropster 기본 IP가 비어 있다. host는 자리 값이라 사용자가 입력해야 한다.
    "rce_automatyka": _factory_modbus(
        display_name="RCE Automatyka PLC",
        brand="RCE Automatyka",
        models=["PLC"],
        capabilities=["heater", "fan", "drum"],
        params=_modbus_net(
            mode="tcp",
            host="127.0.0.1",
            word_order="little",
            registers={
                "BT": _mb(231, float_=True),
                "ET": _mb(233, float_=True),
                "heater": _mb(255, mode="", unit="%"),
                "fan": _mb(253, mode="", unit="%"),
                "drum": _mb(250, mode="", unit="RPM"),
            },
            write_map={
                "heater": _single(255, 5, 100, "%"),
                "fan": _single(253, 20, 100, "%"),
                "drum": _single(250, 9, 43, "RPM"),
            },
        ),
    ),
    # Schuilenburg PLC — 출처: Cropster 5.13.2 SchuilenburgPlcSource. Artisan 프리셋 없음.
    # TCP, holding 전부 ÷10: 500 BT, 501 ET, 502 버너 온도, 510 가스 %, 520 풍량 %, 521 드럼 %,
    # 530 드럼 압력 mbar, 310 가스 설정, 311 풍량 설정.
    # 쓰기 writeSingle ×10 (0–100 %): 가스 310, 풍량 311. Cropster는 정수 %로 자른 뒤 ×10 한다(우리는 반올림).
    # Cropster 기본 IP가 비어 있다. host는 자리 값이라 사용자가 입력해야 한다.
    "schuilenburg_plc": _factory_modbus(
        display_name="Schuilenburg PLC",
        brand="Schuilenburg",
        models=["PLC"],
        capabilities=["heater", "fan"],
        params=_modbus_net(
            mode="tcp",
            host="127.0.0.1",
            registers={
                "BT": _mb(500, div=1),
                "ET": _mb(501, div=1),
                "heater": _mb(510, div=1, mode="", unit="%"),
                "fan": _mb(520, div=1, mode="", unit="%"),
                "drum": _mb(521, div=1, mode="", unit="%"),
                "burner_temp": _mb(502, div=1, unit="°C", label="Burner Temp"),
                "drum_pressure": _mb(530, div=1, mode="", unit="mbar", label="Drum Pressure"),
                "gas_setpoint": _mb(310, div=1, mode="", unit="%", label="Gas Setpoint"),
                "airflow_setpoint": _mb(311, div=1, mode="", unit="%", label="Airflow Setpoint"),
            },
            write_map={
                "heater": _single(310, 0, 100, "%", multiplier=10),
                "fan": _single(311, 0, 100, "%", multiplier=10),
            },
        ),
    ),
    # Sivetz SRM (Click PLC) — 출처: Sivetz/SRM.aset + Cropster 5.13.2 SivetzClickPlcSource.
    # TCP, float low word 먼저: 28672 인렛, 28674 BT, 28676 ET, 28682 가스 %. 온도는 aset대로 °F.
    # 함수 코드 FC3·기본 IP 10.0.0.100: Cropster와 Artisan 2026-11 master SRM.aset 일치.
    # (FC4·10.0.0.10은 SRM_legacy.aset — 주소 109부터인 다른 패널.)
    # 풍량: holding 1001 ÷70 (aset x/70, Cropster ÷70) → multiplier 70. SRM_legacy.aset에는 이 채널이 없다.
    # aset 화력 슬라이더(writeSingle 249)는 Cropster에 없어 넣지 않는다.
    "sivetz_srm": _factory_modbus(
        display_name="Sivetz SRM",
        brand="Sivetz",
        models=["SRM"],
        params=_modbus_net(
            mode="tcp",
            host="10.0.0.100",
            word_order="little",
            registers={
                "BT": _mb(28674, float_=True, mode="F"),
                "ET": _mb(28676, float_=True, mode="F"),
                "heater": _mb(28682, float_=True, mode="", unit="%"),
                "fan": _readback(_mb(1001, mode="", unit="%"), multiplier=70),
                "inlet": _mb(28672, float_=True, mode="F", unit="°C", label="Inlet"),
            },
        ),
    ),
    # San Franciscan Watlow EZ-ZONE — 출처: San Franciscan/SF.aset + Cropster 5.13.2 WatlowEzZoneSource.
    # RTU 9600 8N2 (aset은 1 stop bit), unit 1, input float, high word 먼저: BT 450, ET 360.
    # 단위: Cropster는 input 2970이 15면 °C, 아니면 °F. 값 비교는 우리 temperature_unit_bit로 못 해서
    # aset(mode F)과 Cropster 기본값대로 °F로 고정한다.
    "san_franciscan_watlow": _factory_modbus(
        display_name="San Franciscan (Watlow EZ-ZONE)",
        brand="San Franciscan",
        models=["Watlow EZ-ZONE"],
        params=_serial(
            "rtu",
            baudrate=9600,
            stopbits=2,
            word_order="big",
            registers={
                "BT": _mb(450, code=4, float_=True, mode="F"),
                "ET": _mb(360, code=4, float_=True, mode="F"),
            },
        ),
    ),
    # San Franciscan Eurotherm EPC3008 — 출처: San Franciscan/SF_Eurotherm.aset + Cropster 5.13.2
    # SanFranciscanEurothermSource (일치). RTU 19200 8N1, unit 1, input 289 BT · 290 ET ÷10, °F
    # (Cropster getUnit FAHRENHEIT, aset mode F).
    "san_franciscan_eurotherm": _factory_modbus(
        display_name="San Franciscan (Eurotherm EPC3008)",
        brand="San Franciscan",
        models=["Eurotherm EPC3008"],
        params=_serial(
            "rtu",
            baudrate=19200,
            registers={
                "BT": _mb(289, code=4, div=1, mode="F"),
                "ET": _mb(290, code=4, div=1, mode="F"),
            },
        ),
    ),
})


# ---------------------------------------------------------------------------
# Artisan 2026-11 트리(c86685ae9) 대조로 추가한 프리셋 (docs/research/artisan-missing-machines-2026-12-06.md, Class A).
# 주소는 각 .aset에서 다시 읽었다. 메인 장치 input1 = BT, input2 = ET.
# 추가 장치 +MODBUS 34/56(+S7 34/56): extraname1(T1) = input3/5, extraname2(T2) = input4/6 (comm.MODBUS_34, canvas.py).
# aset에 없는 키는 Artisan 공장 기본값이다: 레지스터 0, FC3, ÷1, °C, RTU 115200 8N1, float low word 먼저.
# 쓰기는 aset 슬라이더 명령(레지스터·함수·배율·범위)이 분명한 채널만 넣는다.
# 상태를 바꾸는 버튼(예열·문·코일·setDBbool·mwrite)은 넣지 않는다.
# optimizer=false aset(FZ94 EVO, Craftsmith, Sivetz legacy, Twino)도 우리 어댑터는 맞닿은 주소를 묶어 읽는다.
# 묶음 읽기가 두 번 연달아 실패하면 재연결까지 채널별로 읽으니 읽기가 막히지는 않는다.
# 전부 실기 미검증.
# ---------------------------------------------------------------------------
def _same_map(base_key: str, *, display_name: str, brand: str, models: list[str], **params: Any) -> dict[str, Any]:
    """맵·통신이 기존 키와 같은 다른 브랜드 기종. default_params는 복사본이다."""
    base = ROASTER_REGISTRY[base_key]
    return {
        **base,
        "display_name": display_name,
        "brand": brand,
        "models": models,
        "default_params": {**copy.deepcopy(base["default_params"]), **params},
    }


def _registers_of(base_key: str, **extra: dict[str, Any]) -> dict[str, dict[str, Any]]:
    """기존 키의 읽기 맵 복사본에 채널을 더한다."""
    return {**copy.deepcopy(ROASTER_REGISTRY[base_key]["default_params"]["modbus_registers"]), **extra}


# Fuji PXR/PXG/PXF: Artisan은 Fuji 프레임을 직접 만들지만 형식은 표준 Modbus RTU FC4다
# (pid_control.message2send: 국번, FC4, 주소 = 메모리 − 30001, 개수, CRC16).
# PV는 PXR/PXG 31001 → 주소 1000, PXF 32001 → 주소 2000, ÷10 (comm.fujitemperature).
# readBTpid / controlETpid = (종류, 국번). 아래 aset은 전부 BT = 국번 1, ET = 국번 2. 통신은 [SerialPort] 9600 8O1.
# Fuji SV는 Artisan PID 대화상자에서만 쓴다 → 쓰기 없음.
_FUJI_PXR_PV = 1000
_FUJI_PXF_PV = 2000


def _fuji_params(pv_register: int) -> dict[str, Any]:
    return _serial(
        "rtu",
        baudrate=9600,
        parity="O",
        registers={"BT": _mb(pv_register, code=4, div=1), "ET": _mb(pv_register, code=4, div=1, unit_id=2)},
    )


# BC/Roaster.aset, Wintop/WK.aset: RTU 9600 8N1, float high word 먼저(wordorderLittle=false), BT 2 · ET 0, °F.
# iRm Mitsubishi와 주소는 같지만 RTU·°F라 따로 둔다.
def _bc_float_params() -> dict[str, Any]:
    return _serial(
        "rtu",
        baudrate=9600,
        word_order="big",
        registers={"BT": _mb(2, float_=True, mode="F"), "ET": _mb(0, float_=True, mode="F")},
    )


# Coffee Machines Sale CMS: BT·ET는 Garanti GKPX와 같다(RTU 9600 8N1, holding 4096 ÷10, unit 1/2).
# +MODBUS 34: T1 {1} = drum unit 4 reg 8451 ÷100 Hz, T2 {0} = 풍량 unit 5 reg 8451 ÷100 Hz.
# +MODBUS 56: T1 {3} = Burner unit 4 reg 8716 ÷10. 단위가 없어 화력 피드백이 아닌 추가 채널이다.
# CMS-6-30은 같은 채널에 x*2를 건다 → ÷10 뒤 multiplier 0.5.
# 쓰기 writeSingle: 풍량 unit 5 reg 8193 ×100 (20–50 Hz), 드럼 unit 4 reg 8193 ×100 (20–50 Hz),
# 화력 unit 3 reg 53 ×50 (0–100 %).
def _cms_params(*, burner_multiplier: float = 1) -> dict[str, Any]:
    registers = {
        "BT": _mb(4096, div=1),
        "ET": _mb(4096, div=1, unit_id=2),
        "fan": _mb(8451, div=2, mode="", unit="Hz", unit_id=5),
        "drum": _mb(8451, div=2, mode="", unit="Hz", unit_id=4),
    }
    burner = _mb(8716, div=1, mode="", label="Burner", unit_id=4)
    registers["burner"] = {**burner, "multiplier": burner_multiplier} if burner_multiplier != 1 else burner
    return {
        **_serial("rtu", baudrate=9600, registers=registers),
        "write_map": {
            "heater": _single(53, 0, 100, "%", unit_id=3, multiplier=50),
            "fan": _single(8193, 20, 50, "Hz", unit_id=5, multiplier=100),
            "drum": _single(8193, 20, 50, "Hz", unit_id=4, multiplier=100),
        },
    }


# Dutch Master DMR5-A / DMR15-A: TCP 192.168.3.159, FC4, fetch_max_blocks. 두 aset은 맵이 같다
# (DMR5-A 수식 괄호 오타는 아래에서 빼는 채널에만 있다). 용량이 달라 키는 나눈다.
# input1 BT 32770 ÷10, input2 ET 32769 ÷10, 3 Drum RPM 32774, 4 Fan RPM 32773, 5 {3} SP 32792,
# 6 {2} sp-air 32789 (°C), 7 {1} rpm 32791, 8 {0} pa 32790, 9 Drum {0} 32772 ÷10, 10 {3} % 32779 ÷10, 11 {3} MAX 32788.
# 32792 {3} SP = round(x/1.25+20) (Cropster gasControl raw×0.8+20, 같은 식) → raw = 1.25·v − 25, 추가 채널.
# 화력 피드백은 실측 32779로 둔다: 32792는 설정값이고 Artisan은 화력을 다른 셀(32788 MAX)에 쓴다.
# 쓰기: 풍량(드럼 압력) 32790 80–150 Pa, 드럼 32791 20–50 RPM — Cropster(B5)와 일치.
# 화력은 읽기만: Artisan 슬라이더는 32788(MAX)에 원값 20–100을, Cropster는 32792에 (%−20)×1.25를 쓴다.
# 공기 온도 설정 32789(50–250 °C, Cropster setTemperature와 일치)는 temperature_setpoint_control로 둔다.
# 자동 모드(FC5 코일 32789)는 버튼이라 넣지 않는다.
def _dutch_master_params() -> dict[str, Any]:
    return _modbus_net(
        mode="tcp",
        host="192.168.3.159",
        registers={
            "BT": _mb(32770, code=4, div=1),
            "ET": _mb(32769, code=4, div=1),
            "heater": _mb(32779, code=4, div=1, mode="", unit="%"),
            "fan": _mb(32790, code=4, mode="", unit="Pa"),
            "drum": _mb(32791, code=4, mode="", unit="RPM"),
            "drum_speed": _mb(32774, code=4, mode="", unit="RPM", label="Drum RPM"),
            "fan_speed": _mb(32773, code=4, mode="", unit="RPM", label="Fan RPM"),
            "temperature_setpoint": _mb(32789, code=4, unit="°C", label="Air Temp SP"),
            "drum_pressure": _mb(32772, code=4, div=1, mode="", unit="Pa", label="Drum Pressure"),
            "burner_max": _mb(32788, code=4, mode="", unit="%", label="Burner MAX"),
            "burner_sp": _readback(_mb(32792, code=4, mode="", unit="%", label="Burner SP"), multiplier=1.25, raw_offset=-25),
        },
        write_map={
            "fan": _single(32790, 80, 150, "Pa"),
            "drum": _single(32791, 20, 50, "RPM"),
        },
    )


_DUTCH_MASTER_AIR_SETPOINT = {
    "register": 32789, "unit_id": 1, "single": True, "multiplier": 1, "min": 50, "max": 250, "unit": "C",
}


# Froco FRA: Autonics, RTU 9600 8N2, input 1000 ÷10, BT unit 2 · ET unit 1. Advanced만 IT(unit 3)를 읽는다.
def _froco_params(*, inlet: bool) -> dict[str, Any]:
    registers = {"BT": _mb(1000, code=4, div=1, unit_id=2), "ET": _mb(1000, code=4, div=1)}
    if inlet:
        registers["inlet"] = _mb(1000, code=4, div=1, unit="°C", label="IT", unit_id=3)
    return _serial("rtu", baudrate=9600, stopbits=2, registers=registers)


# NOR N Series, Pratter Autonics: RTU 9600 8N2, input 1000 원값(정수 °C), BT unit 1 · ET unit 2.
def _autonics_raw_params() -> dict[str, Any]:
    return _serial(
        "rtu",
        baudrate=9600,
        stopbits=2,
        registers={"BT": _mb(1000, code=4), "ET": _mb(1000, code=4, unit_id=2)},
    )


ROASTER_REGISTRY.update({
    # 출처: Ambex/YM.aset (Artisan c86685ae9). RTU 38400 8N1, float high word 먼저, BT 360 · ET 440, °F. 읽기 전용.
    "ambex_ym": _factory_modbus(
        display_name="Ambex YM",
        brand="Ambex",
        models=["YM"],
        params=_serial(
            "rtu",
            baudrate=38400,
            word_order="big",
            registers={"BT": _mb(360, float_=True, mode="F"), "ET": _mb(440, float_=True, mode="F")},
        ),
    ),
    # 출처: BC/Roaster.aset (Artisan c86685ae9). _bc_float_params 참고. 읽기 전용.
    "bc_roaster": _factory_modbus(
        display_name="BC Roaster",
        brand="BC",
        models=["Roaster"],
        params=_bc_float_params(),
    ),
    # 출처: BeanGo Cube/X.aset (Artisan c86685ae9). TCP 192.168.0.1, fetch_max_blocks.
    # BT 0 · ET 1 ÷10. +MODBUS 34: Crack 3, Heat 4. +MODBUS 56: Fan 5, Drum 6 (원값).
    # 쓰기 writeSingle 원값: 풍량 17 (0–100 %), 드럼 18 (30–60 RPM), 화력 16 (0–100 %).
    # 예열 시작/정지(10/12), 고정 온도(20), 드럼 비우기(9)는 버튼이라 넣지 않는다.
    "beango_cube_x": _factory_modbus(
        display_name="BeanGo Cube X",
        brand="BeanGo",
        models=["Cube X"],
        capabilities=["heater", "fan", "drum"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.0.1",
            registers={
                "BT": _mb(0, div=1),
                "ET": _mb(1, div=1),
                "heater": _mb(4, mode="", unit="%"),
                "fan": _mb(5, mode="", unit="%"),
                "drum": _mb(6, mode="", unit="RPM"),
                "crack": _mb(3, mode="", label="Crack"),
            },
            write_map={
                "heater": _single(16, 0, 100, "%"),
                "fan": _single(17, 0, 100, "%"),
                "drum": _single(18, 30, 60, "RPM"),
            },
        ),
    ),
    # 출처: Berto/R.aset (Artisan c86685ae9). TCP 192.168.2.10, holding 510 BT · 511 ET ÷10. 읽기 전용.
    # aset SV(909, ×10)는 [ArduinoPID] 범위가 없어 temperature_setpoint_control을 만들지 않는다.
    # CHARGE/DROP 버튼(71 = 20/4)은 넣지 않는다.
    "berto_r": _factory_modbus(
        display_name="Berto R",
        brand="Berto",
        models=["R"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.2.10",
            registers={"BT": _mb(510, div=1), "ET": _mb(511, div=1)},
        ),
    ),
    # 출처: Bideli/Roaster.aset (Artisan c86685ae9). controlETpid = readBTpid 종류 4 = PXF. _fuji_params 참고.
    "bideli_roaster": _factory_modbus(
        display_name="Bideli Roaster (Fuji PXF)",
        brand="Bideli",
        models=["Roaster"],
        params=_fuji_params(_FUJI_PXF_PV),
    ),
    # 출처: BlueKing/BK.aset (Artisan c86685ae9). RTU 9600 8N1, float high word 먼저, BT 2 · ET 0, °C. 읽기 전용.
    "blueking_bk": _factory_modbus(
        display_name="BlueKing BK",
        brand="BlueKing",
        models=["BK"],
        params=_serial(
            "rtu",
            baudrate=9600,
            word_order="big",
            registers={"BT": _mb(2, float_=True), "ET": _mb(0, float_=True)},
        ),
    ),
    # 출처: Carmomaq/Caloratto-Materatto_Legacy.aset (Artisan c86685ae9). TCP 192.168.0.10,
    # holding 8000 BT · 8001 ET 원값(정수 °C). carmomaq_plc(2.0)와 다른 맵. 읽기 전용.
    "carmomaq_legacy": _factory_modbus(
        display_name="Carmomaq Caloratto / Masteratto Legacy",
        brand="Carmomaq",
        models=["Caloratto Legacy", "Masteratto Legacy"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.0.10",
            registers={"BT": _mb(8000), "ET": _mb(8001)},
        ),
    ),
    # 출처: Coffee Machines Sale/CMS-1.aset (Artisan c86685ae9). _cms_params 참고.
    "cms_1": _factory_modbus(
        display_name="Coffee Machines Sale CMS-1",
        brand="Coffee Machines Sale",
        models=["CMS-1"],
        capabilities=["heater", "fan", "drum"],
        params=_cms_params(),
    ),
    # 출처: Coffee Machines Sale/CMS-6-30.aset (Artisan c86685ae9). _cms_params 참고 (Burner 읽기 x*2).
    "cms_6_30": _factory_modbus(
        display_name="Coffee Machines Sale CMS-6-30",
        brand="Coffee Machines Sale",
        models=["CMS-6-30"],
        capabilities=["heater", "fan", "drum"],
        params=_cms_params(burner_multiplier=0.5),
    ),
    # 출처: Coffee-Tech/FZ94.aset (Artisan c86685ae9) + Cropster CoffeeTechSource(FC3, BT 11 · ET 13 · drumTemp 12, 일치).
    # RTU 19200 8N2, holding 0 ÷10: BT unit 11, ET unit 13, DT unit 12. SV unit 12 reg 5 ÷10.
    # 드럼 unit 1 · 풍량 unit 2 reg 8451 ÷100 Hz. 슬라이더 명령 없음 → 화력·풍량·드럼 쓰기 없음.
    # SV 쓰기: PID_SV_register 5, PID_device_ID 12, SVmultiplier 1(×10), svSlider 70–220 °C.
    "coffeetech_fz94": {
        **_factory_modbus(
            display_name="Coffee-Tech FZ94",
            brand="Coffee-Tech",
            models=["FZ94"],
            params=_serial(
                "rtu",
                baudrate=19200,
                stopbits=2,
                registers={
                    "BT": _mb(0, div=1, unit_id=11),
                    "ET": _mb(0, div=1, unit_id=13),
                    "fan": _mb(8451, div=2, mode="", unit="Hz", unit_id=2),
                    "drum": _mb(8451, div=2, mode="", unit="Hz", unit_id=1),
                    "drum_temp": _mb(0, div=1, unit="°C", label="DT", unit_id=12),
                    "temperature_setpoint": _mb(5, div=1, unit="°C", label="SV", unit_id=12),
                },
            ),
        ),
        "temperature_setpoint_control": {
            "register": 5, "unit_id": 12, "single": True, "multiplier": 10, "min": 70, "max": 220, "unit": "C",
        },
    },
    # 출처: Coffee-Tech/FZ94_EVO.aset (Artisan c86685ae9). TCP 192.168.1.2, optimizer 끔.
    # BT 100 · ET 80 ÷10, {3} 화력 37, SV 48 ÷10, {1} 드럼 47, {0} 풍량 46 (원값).
    # 쓰기 writeSingle 원값: 풍량 20 (30–70), 드럼 16 (30–70), 화력 35 (0–100 %). 읽는 셀과 쓰는 셀이 다르다.
    # 풍량·드럼 단위는 aset에 없다. FZ94·Ghibli 슬라이더(30–70 Hz)를 따라 Hz로 둔다.
    "coffeetech_fz94_evo": _factory_modbus(
        display_name="Coffee-Tech FZ94 EVO",
        brand="Coffee-Tech",
        models=["FZ94 EVO"],
        capabilities=["heater", "fan", "drum"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.1.2",
            registers={
                "BT": _mb(100, div=1),
                "ET": _mb(80, div=1),
                "heater": _mb(37, mode="", unit="%"),
                "fan": _mb(46, mode="", unit="Hz"),
                "drum": _mb(47, mode="", unit="Hz"),
                "temperature_setpoint": _mb(48, div=1, unit="°C", label="SV"),
            },
            write_map={
                "heater": _single(35, 0, 100, "%"),
                "fan": _single(20, 30, 70, "Hz"),
                "drum": _single(16, 30, 70, "Hz"),
            },
        ),
    ),
    # 출처: Craftsmith/Craft.aset (Artisan c86685ae9). BT·ET·통신이 Bella TW EVO와 같다. 읽기 전용.
    "craftsmith_craft": _same_map(
        "bellatw_evo", display_name="Craftsmith Craft", brand="Craftsmith", models=["Craft"],
    ),
    # 출처: Craftsmith/Craft_air.aset (Artisan c86685ae9). Craft + Air(unit 3 reg 138 ÷10, 단위 없음). 읽기 전용.
    "craftsmith_craft_air": _same_map(
        "bellatw_evo",
        display_name="Craftsmith Craft Air",
        brand="Craftsmith",
        models=["Craft Air"],
        modbus_registers=_registers_of("bellatw_evo", air=_mb(138, div=1, mode="", label="Air", unit_id=3)),
    ),
    # 출처: Daetgen/DR.aset, DW.aset (Artisan c86685ae9, 두 파일 맵 동일). Modbus ASCII 9600 7E1,
    # Delta PV holding 18176 ÷10, BT unit 4 · ET unit 3. 읽기 전용.
    "daetgen_dr_dw": _factory_modbus(
        display_name="Dätgen DR / DW",
        brand="Dätgen",
        models=["DR", "DW"],
        params=_serial(
            "ascii",
            baudrate=9600,
            bytesize=7,
            parity="E",
            registers={"BT": _mb(18176, div=1, unit_id=4), "ET": _mb(18176, div=1, unit_id=3)},
        ),
    ),
    # 출처: Dutch Master Roaster/DMR5-A.aset (Artisan c86685ae9). _dutch_master_params 참고.
    "dutch_master_dmr5a": {
        **_factory_modbus(
            display_name="Dutch Master DMR5-A",
            brand="Dutch Master Roaster",
            models=["DMR5-A"],
            capabilities=["fan", "drum"],
            params=_dutch_master_params(),
        ),
        "temperature_setpoint_control": dict(_DUTCH_MASTER_AIR_SETPOINT),
    },
    # 출처: Dutch Master Roaster/DMR15-A.aset (Artisan c86685ae9). _dutch_master_params 참고.
    "dutch_master_dmr15a": {
        **_factory_modbus(
            display_name="Dutch Master DMR15-A",
            brand="Dutch Master Roaster",
            models=["DMR15-A"],
            capabilities=["fan", "drum"],
            params=_dutch_master_params(),
        ),
        "temperature_setpoint_control": dict(_DUTCH_MASTER_AIR_SETPOINT),
    },
    # 출처: Froco/FRA_Advanced.aset (Artisan c86685ae9). _froco_params 참고. 읽기 전용.
    "froco_fra_advanced": _factory_modbus(
        display_name="Froco FRA Advanced",
        brand="Froco",
        models=["FRA Advanced"],
        params=_froco_params(inlet=True),
    ),
    # 출처: Froco/FRA_Improved.aset (Artisan c86685ae9). _froco_params 참고 (IT 없음). 읽기 전용.
    "froco_fra_improved": _factory_modbus(
        display_name="Froco FRA Improved",
        brand="Froco",
        models=["FRA Improved"],
        params=_froco_params(inlet=False),
    ),
    # 출처: Golden Roasters/GR_2xEMKO.aset (Artisan c86685ae9). 맵·통신이 Öztürk OKS와 같다. 읽기 전용.
    "golden_roasters_2xemko": _same_map(
        "ozturk_oks", display_name="Golden Roasters GR 2xEMKO", brand="Golden Roasters", models=["GR 2xEMKO"],
    ),
    # 출처: Golden Roasters/GR_Automatic.aset (Artisan c86685ae9). RTU 19200 8N1, holding ÷10:
    # BT 102, ET 101, Drum 100 (°C, 온도 채널). 읽기 전용.
    "golden_roasters_automatic": _factory_modbus(
        display_name="Golden Roasters GR Automatic",
        brand="Golden Roasters",
        models=["GR Automatic"],
        params=_serial(
            "rtu",
            baudrate=19200,
            registers={
                "BT": _mb(102, div=1),
                "ET": _mb(101, div=1),
                "drum_temp": _mb(100, div=1, unit="°C", label="Drum"),
            },
        ),
    ),
    # 출처: Golden Roasters/GR_Delta.aset (Artisan c86685ae9). Modbus ASCII 9600 7E1, Delta PV 18176 ÷10,
    # BT unit 1 · ET unit 2. 읽기 전용.
    # SV(18177, SVmultiplier 0 = 원값)는 넣지 않는다: PV는 ÷10인데 SV는 ×1이라 Delta 소수점 설정에 따라
    # 10배 어긋날 수 있고, aset에 SV 범위도 없다.
    "golden_roasters_delta": _factory_modbus(
        display_name="Golden Roasters GR Delta",
        brand="Golden Roasters",
        models=["GR Delta"],
        params=_serial(
            "ascii",
            baudrate=9600,
            bytesize=7,
            parity="E",
            registers={"BT": _mb(18176, div=1), "ET": _mb(18176, div=1, unit_id=2)},
        ),
    ),
    # 출처: Golden Roasters/GR_Legacy.aset (Artisan c86685ae9). RTU 9600 8N1, float low word 먼저, BT 2 · ET 0. 읽기 전용.
    "golden_roasters_legacy": _factory_modbus(
        display_name="Golden Roasters GR Legacy",
        brand="Golden Roasters",
        models=["GR Legacy"],
        params=_serial(
            "rtu",
            baudrate=9600,
            word_order="little",
            registers={"BT": _mb(2, float_=True), "ET": _mb(0, float_=True)},
        ),
    ),
    # 출처: Golden Roasters/GR_Manual.aset (Artisan c86685ae9). Öztürk OKS 맵 + Drum(unit 3 input 0, 정수 °C). 읽기 전용.
    "golden_roasters_manual": _same_map(
        "ozturk_oks",
        display_name="Golden Roasters GR Manual",
        brand="Golden Roasters",
        models=["GR Manual"],
        modbus_registers=_registers_of(
            "ozturk_oks", drum_temp=_mb(0, code=4, unit="°C", label="Drum", unit_id=3),
        ),
    ),
    # 출처: Has Garanti/HGS.aset, HSR.aset (Artisan c86685ae9, 두 파일 맵 동일). Öztürk OKS와 같다. 읽기 전용.
    "has_garanti": _same_map(
        "ozturk_oks", display_name="Has Garanti HGS / HSR", brand="Has Garanti", models=["HGS", "HSR"],
    ),
    # 출처: Kaldi/Fortis.aset (Artisan c86685ae9). Autonics, RTU 9600 8O1, input 1000 ÷10, BT unit 1 · ET unit 2. 읽기 전용.
    "kaldi_fortis": _factory_modbus(
        display_name="Kaldi Fortis",
        brand="Kaldi",
        models=["Fortis"],
        params=_serial(
            "rtu",
            baudrate=9600,
            parity="O",
            registers={"BT": _mb(1000, code=4, div=1), "ET": _mb(1000, code=4, div=1, unit_id=2)},
        ),
    ),
    # 출처: Kuban/Supreme_(Manual).aset (Artisan c86685ae9). RTU 115200 8N1, input 7100 BT · 7101 ET ÷10. 읽기 전용.
    "kuban_supreme_manual": _factory_modbus(
        display_name="Kuban Supreme (Manual)",
        brand="Kuban",
        models=["Supreme Manual"],
        params=_serial(
            "rtu",
            baudrate=115200,
            registers={"BT": _mb(7100, code=4, div=1), "ET": _mb(7101, code=4, div=1)},
        ),
    ),
    # 출처: NOR/Extension_MODBUS.aset (Artisan c86685ae9). RTU 19200 8N1, holding 2 BT · 3 ET ÷100. 읽기 전용.
    "nor_extension_modbus": _factory_modbus(
        display_name="NOR Extension MODBUS",
        brand="NOR",
        models=["Extension MODBUS"],
        params=_serial("rtu", baudrate=19200, registers={"BT": _mb(2, div=2), "ET": _mb(3, div=2)}),
    ),
    # 출처: NOR/N_Series.aset (Artisan c86685ae9). _autonics_raw_params 참고. PID 버튼은 SV 레지스터가 없어 넣지 않는다.
    "nor_n_series": _factory_modbus(
        display_name="NOR N Series",
        brand="NOR",
        models=["N Series"],
        params=_autonics_raw_params(),
    ),
    # 출처: Opp/MR.aset (Artisan c86685ae9). Modbus ASCII 2400 8N1, Delta PV 18176 ÷10, BT unit 2 · ET unit 1. 읽기 전용.
    "opp_mr": _factory_modbus(
        display_name="Opp MR",
        brand="Opp",
        models=["MR"],
        params=_serial(
            "ascii",
            baudrate=2400,
            registers={"BT": _mb(18176, div=1, unit_id=2), "ET": _mb(18176, div=1)},
        ),
    ),
    # 출처: OTesla/Roaster.aset (Artisan c86685ae9). Modbus ASCII 9600 8N1, Delta PV 18176 ÷10, BT unit 1 · ET unit 2. 읽기 전용.
    "otesla_roaster": _factory_modbus(
        display_name="OTesla Roaster",
        brand="OTesla",
        models=["Roaster"],
        params=_serial(
            "ascii",
            baudrate=9600,
            registers={"BT": _mb(18176, div=1), "ET": _mb(18176, div=1, unit_id=2)},
        ),
    ),
    # 출처: Phoenix/ORO.aset (Artisan c86685ae9). Fuji PXR (종류 1). _fuji_params 참고.
    "phoenix_oro": _factory_modbus(
        display_name="Phoenix ORO (Fuji PXR)",
        brand="Phoenix",
        models=["ORO"],
        params=_fuji_params(_FUJI_PXR_PV),
    ),
    # 출처: Phoenix/ORO_PXF.aset (Artisan c86685ae9). Fuji PXF (종류 4). _fuji_params 참고.
    "phoenix_oro_pxf": _factory_modbus(
        display_name="Phoenix ORO (Fuji PXF)",
        brand="Phoenix",
        models=["ORO PXF"],
        params=_fuji_params(_FUJI_PXF_PV),
    ),
    # 출처: Plugin/Roast_2.0.aset (Artisan c86685ae9). RTU 115200 8N1, holding 1 BT · 2 ET ÷100. 읽기 전용.
    # SV(15, SVmultiplier 2 = ×100)는 [ArduinoPID] 범위가 없어 temperature_setpoint_control을 만들지 않는다.
    "plugin_roast_2": _factory_modbus(
        display_name="Plugin Roast 2.0",
        brand="Plugin",
        models=["Roast 2.0"],
        params=_serial("rtu", baudrate=115200, registers={"BT": _mb(1, div=2), "ET": _mb(2, div=2)}),
    ),
    # 출처: Pratter/Autonics.aset (Artisan c86685ae9). _autonics_raw_params 참고. 읽기 전용.
    "pratter_autonics": _factory_modbus(
        display_name="Pratter Autonics",
        brand="Pratter",
        models=["Autonics"],
        params=_autonics_raw_params(),
    ),
    # 출처: Pratter/PLC.aset (Artisan c86685ae9). RTU 9600 8N1.
    # aset은 BT·ET를 둘 다 unit 1 input 1000 ÷10으로 둔다(ET 국번 오타 추정). BT만 읽고 ET는 비워 둔다:
    # 같은 값을 ET로 그리면 틀린 곡선이 된다. ET 주소를 알면 ET Register로 넣는다.
    # +MODBUS 34: {3} 화력 32, {0} 풍량 39. +MODBUS 56: {1} 드럼 38 (holding 원값 %).
    # 쓰기 writeSingle 원값: 풍량 39 (0–100), 드럼 38 (0–100), 화력 32 (0–150, aset 슬라이더 상한 그대로).
    "pratter_plc": _factory_modbus(
        display_name="Pratter PLC",
        brand="Pratter",
        models=["PLC"],
        capabilities=["heater", "fan", "drum"],
        params={
            **_serial(
                "rtu",
                baudrate=9600,
                registers={
                    "BT": _mb(1000, code=4, div=1),
                    "heater": _mb(32, mode="", unit="%"),
                    "fan": _mb(39, mode="", unit="%"),
                    "drum": _mb(38, mode="", unit="%"),
                },
            ),
            "write_map": {
                "heater": _single(32, 0, 150, "%"),
                "fan": _single(39, 0, 100, "%"),
                "drum": _single(38, 0, 100, "%"),
            },
        },
    ),
    # 출처: Primo/Xr.aset (Artisan c86685ae9) + Cropster PrimoSource(B6). Modbus ASCII 9600 8E1, unit 1.
    # BT holding 4096 ÷10. 단위는 Cropster처럼 연결 때 discrete input 2065(FC2) 한 비트로 정한다: 1 = °C, 0 = °F
    # (j2mod ReadInputDiscretesRequest(2065, 1), unit 1 — 4096과 같은 0 기준 프로토콜 주소). aset은 °F 고정이었다.
    # 비트를 못 읽으면 어댑터는 °C로 둔다. ET 없음. 화력 피드백 4114 ÷10은 Cropster 읽기(aset은 읽지 않음).
    # 쓰기: 화력 writeSingle 4114 ×10 (0–100 %), Cropster와 일치.
    # SV(4097 ×10)는 °F일 수 있어 넣지 않는다(temperature_setpoint_control은 °C 그대로 쓴다).
    # PID 켜기/끄기·수동(4101)은 버튼이라 넣지 않는다.
    "primo_xr": _factory_modbus(
        display_name="Primo Xr",
        brand="Primo",
        models=["Xr"],
        capabilities=["heater"],
        params={
            **_serial(
                "ascii",
                baudrate=9600,
                parity="E",
                registers={"BT": _mb(4096, div=1), "heater": _mb(4114, div=1, mode="", unit="%")},
            ),
            "temperature_unit_bit": {"func": 2, "register": 2065, "unit_id": 1, "fahrenheit_when": 0},
            "write_map": {"heater": _single(4114, 0, 100, "%", multiplier=10)},
        },
    ),
    # 출처: Prisma/USB.aset (Artisan c86685ae9). RTU 38400 8N1, holding ÷100: BT unit 1 reg 100, ET unit 2 reg 102. 읽기 전용.
    "prisma_usb": _factory_modbus(
        display_name="Prisma USB",
        brand="Prisma",
        models=["USB"],
        params=_serial(
            "rtu",
            baudrate=38400,
            registers={"BT": _mb(100, div=2), "ET": _mb(102, div=2, unit_id=2)},
        ),
    ),
    # 출처: Prometheus/Ignis.aset (Artisan c86685ae9). RTU 8N1, aset baud 57800은 57600 오타로 본다
    # (57800은 표준 속도가 아니다). holding: BT 0 · ET 1 ÷10, {3} 화력 9, {1} 드럼 11, {0} 풍량 12 (원값).
    # 쓰기 writeSingle 원값(읽는 셀과 같다): 풍량 12 (5–100 %), 드럼 11 (10–70 RPM), 화력 9 (5–100 %).
    "prometheus_ignis": _factory_modbus(
        display_name="Prometheus Ignis",
        brand="Prometheus",
        models=["Ignis"],
        capabilities=["heater", "fan", "drum"],
        params={
            **_serial(
                "rtu",
                baudrate=57600,
                registers={
                    "BT": _mb(0, div=1),
                    "ET": _mb(1, div=1),
                    "heater": _mb(9, mode="", unit="%"),
                    "fan": _mb(12, mode="", unit="%"),
                    "drum": _mb(11, mode="", unit="RPM"),
                },
            ),
            "write_map": {
                "heater": _single(9, 5, 100, "%"),
                "fan": _single(12, 5, 100, "%"),
                "drum": _single(11, 10, 70, "RPM"),
            },
        },
    ),
    # 출처: R & R/Automatic.aset (Artisan c86685ae9). RTU 9600 7E1, holding 406 BT · 407 ET ÷10. 읽기 전용.
    "rr_automatic": _factory_modbus(
        display_name="R&R R/RV Automatic",
        brand="R&R",
        models=["R/RV Automatic"],
        params=_serial(
            "rtu",
            baudrate=9600,
            bytesize=7,
            parity="E",
            registers={"BT": _mb(406, div=1), "ET": _mb(407, div=1)},
        ),
    ),
    # 출처: R & R/Manual.aset (Artisan c86685ae9). 맵·통신이 Öztürk OKS와 같다. 읽기 전용.
    "rr_manual": _same_map("ozturk_oks", display_name="R&R R/RV Manual", brand="R&R", models=["R/RV Manual"]),
    # 출처: Rasco Mac/CRMA.aset (Artisan c86685ae9). TCP 192.168.1.5, holding ÷10: BT 140, ET 120, BurnerTemp 100. 읽기 전용.
    "rasco_mac_crma": _factory_modbus(
        display_name="Rasco Mac CRMA",
        brand="Rasco Mac",
        models=["CRMA"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.1.5",
            registers={
                "BT": _mb(140, div=1),
                "ET": _mb(120, div=1),
                "burner_temp": _mb(100, div=1, unit="°C", label="Burner Temp"),
            },
        ),
    ),
    # 출처: Roastmax/Roasters.aset (Artisan c86685ae9). 맵·통신이 Öztürk OKS와 같다. 읽기 전용.
    "roastmax": _same_map("ozturk_oks", display_name="Roastmax", brand="Roastmax", models=["Roasters"]),
    # 출처: Rolltech/EL.aset (Artisan c86685ae9). RTU 19200 8N1, holding 257 BT 원값(정수 °C). ET 없음. 읽기 전용.
    "rolltech_el": _factory_modbus(
        display_name="Rolltech EL",
        brand="Rolltech",
        models=["EL"],
        params=_serial("rtu", baudrate=19200, registers={"BT": _mb(257)}),
    ),
    # 출처: Santoker Legacy/1xPXR.aset (Artisan c86685ae9). RTU 9600 8N1 (aset [Modbus]).
    # BT = Fuji PXR unit 2 input 1000 ÷10. ET·MET = +MODBUS 34 unit 1 input 64·65 ÷10 (aset 메인 ET는 꺼져 있다).
    "santoker_1xpxr": _factory_modbus(
        display_name="Santoker 1xPXR",
        brand="Santoker",
        models=["1xPXR"],
        params=_serial(
            "rtu",
            baudrate=9600,
            registers={
                "BT": _mb(1000, code=4, div=1, unit_id=2),
                "ET": _mb(64, code=4, div=1),
                "met": _mb(65, code=4, div=1, unit="°C", label="MET"),
            },
        ),
    ),
    # 출처: Santoker Legacy/2xPXF.aset (Artisan c86685ae9). Fuji PXF. _fuji_params 참고.
    "santoker_2xpxf": _factory_modbus(
        display_name="Santoker 2xPXF",
        brand="Santoker",
        models=["2xPXF"],
        params=_fuji_params(_FUJI_PXF_PV),
    ),
    # 출처: Santoker Legacy/2xPXR.aset (Artisan c86685ae9). Fuji PXR. _fuji_params 참고.
    "santoker_2xpxr": _factory_modbus(
        display_name="Santoker 2xPXR",
        brand="Santoker",
        models=["2xPXR"],
        params=_fuji_params(_FUJI_PXR_PV),
    ),
    # 출처: Sedona Elite/Roaster.aset (Artisan c86685ae9). Fuji PXR. _fuji_params 참고.
    "sedona_elite_pxr": _factory_modbus(
        display_name="Sedona Elite (Fuji PXR)",
        brand="Sedona Elite",
        models=["Roaster"],
        params=_fuji_params(_FUJI_PXR_PV),
    ),
    # 출처: Sedona Elite/Roaster_PXF.aset (Artisan c86685ae9). Fuji PXF. _fuji_params 참고.
    "sedona_elite_pxf": _factory_modbus(
        display_name="Sedona Elite (Fuji PXF)",
        brand="Sedona Elite",
        models=["Roaster PXF"],
        params=_fuji_params(_FUJI_PXF_PV),
    ),
    # 출처: SEVVALUSA/SUSA.aset (Artisan c86685ae9). 맵·통신이 Öztürk OKS와 같다. 읽기 전용.
    "sevvalusa_susa": _same_map("ozturk_oks", display_name="SEVVALUSA SUSA", brand="SEVVALUSA", models=["SUSA"]),
    # 출처: Sivetz/SRM_legacy.aset (Artisan c86685ae9). TCP 10.0.0.10, optimizer 끔, float low word 먼저, °F.
    # input: BT 109, ET 119, IT 99 (float), {3} 화력 249 (원값 %).
    # 화력 쓰기(writeSingle 249, 20–100)는 sivetz_srm과 같은 이유로 넣지 않는다(Cropster Sivetz에 쓰기가 없다).
    "sivetz_srm_legacy": _factory_modbus(
        display_name="Sivetz SRM (legacy)",
        brand="Sivetz",
        models=["SRM legacy"],
        params=_modbus_net(
            mode="tcp",
            host="10.0.0.10",
            word_order="little",
            registers={
                "BT": _mb(109, code=4, float_=True, mode="F"),
                "ET": _mb(119, code=4, float_=True, mode="F"),
                "heater": _mb(249, code=4, mode="", unit="%"),
                "inlet": _mb(99, code=4, float_=True, mode="F", unit="°C", label="IT"),
            },
        ),
    ),
    # 출처: Toper/USB.aset (Artisan c86685ae9). RTU 19200 8N1, input 0 원값(정수 °C), BT unit 2 · ET unit 1.
    # toper_plc(TCP)와 다르다. 읽기 전용.
    "toper_usb": _factory_modbus(
        display_name="Toper USB",
        brand="Toper",
        models=["USB"],
        params=_serial(
            "rtu",
            baudrate=19200,
            registers={"BT": _mb(0, code=4, unit_id=2), "ET": _mb(0, code=4)},
        ),
    ),
    # 출처: Twino/Ozstar.aset (Artisan c86685ae9). TCP 192.168.2.180, optimizer 끔, holding:
    # BT 1 · ET 2 ÷10, Mixer 3 ÷10 (°C 채널), Humidity 4 · Gas Pressure 5 · Weight 6 (원값, 단위 없음).
    # 쓰기 writeSingle 원값: 풍량 7 (0–60 Hz), 드럼 8 (0–60 Hz), 화력 10 (0–100 %). 피드백 읽기는 없다.
    # 댐퍼(9)는 역할이 없어, 레지스터 0 비트 버튼(mwrite)은 상태 토글이라 넣지 않는다.
    "twino_ozstar": _factory_modbus(
        display_name="Twino / Ozstar",
        brand="Twino",
        models=["Ozstar"],
        capabilities=["heater", "fan", "drum"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.2.180",
            registers={
                "BT": _mb(1, div=1),
                "ET": _mb(2, div=1),
                "mixer": _mb(3, div=1, unit="°C", label="Mixer"),
                "humidity": _mb(4, mode="", label="Humidity"),
                "gas_pressure": _mb(5, mode="", label="Gas Pressure"),
                "weight": _mb(6, mode="", label="Weight"),
            },
            write_map={
                "heater": _single(10, 0, 100, "%"),
                "fan": _single(7, 0, 60, "Hz"),
                "drum": _single(8, 0, 60, "Hz"),
            },
        ),
    ),
    # 출처: US Roaster Corp/RTU.aset (Artisan c86685ae9). RTU 9600 8E1, holding 4096 BT ÷10, °F. ET 없음. 읽기 전용.
    # SV는 PID_SV_register 0·°F라 넣지 않는다.
    "us_roaster_corp_rtu": _factory_modbus(
        display_name="US Roaster Corp (RTU)",
        brand="US Roaster Corp",
        models=["RTU"],
        params=_serial("rtu", baudrate=9600, parity="E", registers={"BT": _mb(4096, div=1, mode="F")}),
    ),
    # 출처: VNT/PID.aset (Artisan c86685ae9). RTU 9600 8N1, float high word 먼저, holding 0 BT, °F. ET 없음. 읽기 전용.
    "vnt_pid": _factory_modbus(
        display_name="VNT PID",
        brand="VNT",
        models=["PID"],
        params=_serial("rtu", baudrate=9600, word_order="big", registers={"BT": _mb(0, float_=True, mode="F")}),
    ),
    # 출처: Wintop/WB.aset, WS_Fuji.aset (Artisan c86685ae9, 두 파일 맵 동일). Fuji PXF. _fuji_params 참고.
    "wintop_fuji": _factory_modbus(
        display_name="Wintop WB / WS (Fuji PXF)",
        brand="Wintop",
        models=["WB", "WS Fuji"],
        params=_fuji_params(_FUJI_PXF_PV),
    ),
    # 출처: Wintop/WK.aset (Artisan c86685ae9). BC Roaster와 같은 맵. _bc_float_params 참고. 읽기 전용.
    "wintop_wk": _factory_modbus(
        display_name="Wintop WK",
        brand="Wintop",
        models=["WK"],
        params=_bc_float_params(),
    ),
    # 출처: Brambati/PLC.aset (Artisan c86685ae9). S7 192.168.112.232 rack 0 slot 0, REAL.
    # DB14: 64 BT, 68 ET, 72 Burner, 76 Exhaust (mode °C, 온도). DB4: 8 Drum, 12 Air (mode 없음, 단위 미상). 읽기 전용.
    "brambati_plc": _factory_s7(
        display_name="Brambati PLC",
        brand="Brambati",
        models=["PLC"],
        params={
            **_s7(
                host="192.168.112.232",
                channels=[
                    {"role": "BT", "db": 14, "offset": 64, "area": 6, "type": 1, "div": 0, "mode": "C"},
                    {"role": "ET", "db": 14, "offset": 68, "area": 6, "type": 1, "div": 0, "mode": "C"},
                    {"role": "burner_temp", "label": "Burner", "unit": "°C",
                     "db": 14, "offset": 72, "area": 6, "type": 1, "div": 0, "mode": "C"},
                    {"role": "exhaust", "label": "Exhaust", "unit": "°C",
                     "db": 14, "offset": 76, "area": 6, "type": 1, "div": 0, "mode": "C"},
                    {"role": "drum_value", "label": "Drum", "unit": "",
                     "db": 4, "offset": 8, "area": 6, "type": 1, "div": 0, "mode": ""},
                    {"role": "air_value", "label": "Air", "unit": "",
                     "db": 4, "offset": 12, "area": 6, "type": 1, "div": 0, "mode": ""},
                ],
            ),
            "slot": 0,
        },
    ),
    # 출처: Kuban/Supreme_(Automatic).aset (Artisan c86685ae9). S7 192.168.0.5 rack 0 slot 1, DB94 REAL.
    # 0 BT, 4 ET, +S7 34: 10 Drum, 16 Fan. +S7 56: 20 Burner, 26 Mixer (모두 %).
    # 쓰기 setDBfloat(같은 셀, 0–100 %): 풍량 16, 드럼 10, 화력 20. Mixer(26)는 역할이 없다.
    # 켜기/끄기 버튼(setDBbool 94.8/14/24/30/44, 버너 리셋 94.50)과 PID SV(DB94.40, S7)는 넣지 않는다.
    "kuban_supreme_automatic": {
        **_factory_s7(
            display_name="Kuban Supreme (Automatic)",
            brand="Kuban",
            models=["Supreme Automatic"],
            params={
                **_s7(
                    host="192.168.0.5",
                    channels=[
                        {"role": "BT", "db": 94, "offset": 0, "area": 6, "type": 1, "div": 0, "mode": "C"},
                        {"role": "ET", "db": 94, "offset": 4, "area": 6, "type": 1, "div": 0, "mode": "C"},
                        {"role": "heater", "db": 94, "offset": 20, "area": 6, "type": 1, "div": 0, "unit": "%"},
                        {"role": "fan", "db": 94, "offset": 16, "area": 6, "type": 1, "div": 0, "unit": "%"},
                        {"role": "drum", "db": 94, "offset": 10, "area": 6, "type": 1, "div": 0, "unit": "%"},
                        {"role": "mixer", "label": "Mixer", "unit": "%",
                         "db": 94, "offset": 26, "area": 6, "type": 1, "div": 0},
                    ],
                ),
                "write_map": {
                    role: {"db": 94, "offset": offset, "area": 6, "type": 1, "div": 0, "min": 0, "max": 100, "unit": "%"}
                    for role, offset in (("heater", 20), ("fan", 16), ("drum", 10))
                },
            },
        ),
        "capabilities": ["heater", "fan", "drum"],
    },
    # 출처: Mill City Roasters/Phidget.aset (Artisan c86685ae9). Phidget 1048 BT ch 0 · ET ch 1, K형.
    # aset의 IT(+Phidget 1048 23, ch 2)는 우리 Phidget 어댑터가 BT·ET 두 역할뿐이라 뺀다.
    "mill_city_phidget": _same_map(
        "phidget_1048", display_name="Mill City Roasters (Phidget 1048)", brand="Mill City Roasters", models=["Phidget"],
    ),
    # 출처: Titanium/TGX.aset (Artisan c86685ae9). Phidget 1048 BT ch 0 · ET ch 1, K형.
    "titanium_tgx": _same_map(
        "phidget_1048", display_name="Titanium TGX (Phidget 1048)", brand="Titanium", models=["TGX"],
    ),
    # 출처: Tostabar/Genius.aset (Artisan c86685ae9). Phidget 1048 BT ch 0 · ET ch 1, K형.
    "tostabar_genius": _same_map(
        "phidget_1048", display_name="Tostabar Genius (Phidget 1048)", brand="Tostabar", models=["Genius"],
    ),
    # 출처: VNT/Phidget.aset (Artisan c86685ae9). Phidget 1048 BT ch 0 · ET ch 1, K형.
    "vnt_phidget": _same_map(
        "phidget_1048", display_name="VNT (Phidget 1048)", brand="VNT", models=["Phidget"],
    ),
    # 출처: Phidget/VINT_TMP1200_2xRTD.aset (Artisan c86685ae9). TMP1200 두 대.
    # phidget1200_formula 2 = PT1000_3850, wire 2 = 4선 → 어댑터 기본값과 같다.
    # Artisan은 첫 모듈을 BT로, 둘째 모듈을 추가 곡선 "2nd RTD"로 그리고 ET는 비운다. 여기서는 둘째 모듈을 ET로 둔다.
    # 모듈이 둘이면 hub port(또는 serial)를 정해야 어댑터가 구분한다. 기본값을 짐작하지 않고 비워 둔다.
    "phidget_tmp1200_2xrtd": {
        "display_name": "Phidget TMP1200 x2 (2x RTD)",
        "brand": "Phidget",
        "models": ["VINT TMP1200 2xRTD"],
        "protocol": "phidget",
        "default_params": {
            "device_type": "TMP1200",
            "channel_bt": 0,
            "channel_et": 0,
            "serial_number": None,
        },
        "capabilities": [],
    },
    # 출처: Sedona Elite/Roaster_2in1.aset (Artisan c86685ae9). CENTER 301, 9600 8N1, timeout 1. ET = T1, BT = T2.
    "sedona_elite_2in1": _same_map(
        "santoker_r_usb", display_name="Sedona Elite 2in1", brand="Sedona Elite", models=["Roaster 2in1"], timeout=1,
    ),
    # 출처: Wintop/WS_2in1.aset (Artisan c86685ae9). CENTER 301, 9600 8N1, timeout 0.4 — Santoker R USB와 같다.
    "wintop_ws_2in1": _same_map(
        "santoker_r_usb", display_name="Wintop WS 2in1", brand="Wintop", models=["WS 2in1"],
    ),
    # 출처: North/Standard_Control_Panel_(Fotek)_{C,F}.aset (Artisan c86685ae9). Mill City Fotek 파일과 바이트까지 같다
    # (roastertype만 다름). Class A 표 밖이지만 같은 맵이라 브랜드 키를 둔다.
    "north_scp_fotek_c": _same_map(
        "mill_city_scp_fotek_c",
        display_name="North Standard Control Panel, Fotek (°C)",
        brand="North",
        models=["Standard Control Panel (Fotek)"],
    ),
    "north_scp_fotek_f": _same_map(
        "mill_city_scp_fotek_f",
        display_name="North Standard Control Panel, Fotek (°F)",
        brand="North",
        models=["Standard Control Panel (Fotek)"],
    ),
})


ROASTER_REGISTRY.update({
    "giesen_sample": _giesen_variant(
        "giesen_w1", display_name="Giesen Sample WPE / WPG",
        models=["Sample WPE", "Sample WPG"], host="172.30.30.10",
    ),
    # Same map and host as W6A/W6E; its own key only for the 34–49 Hz drum slider (W15A.aset).
    "giesen_w15a": _giesen_variant(
        "giesen_standard", display_name="Giesen W15A", models=["W15A"], host="172.30.30.50",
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


# ---------------------------------------------------------------------------
# Class B (2026-12-06): presets that need affine write scaling, one-register FC16, INT32, unit 255,
# Phidget 1051, a third Phidget probe, or Phidget + Modbus on one machine.
# Sources: Artisan Nov tree src/includes/Machines/<brand>/<file>.aset and Cropster 5.13.2 bytecode
# (docs/research/{artisan,cropster}-missing-machines-2026-12-06.md). None is checked on a machine.
# Artisan sliders: order [Air, Drum, Damper, Burner] → fan, drum, (no role), heater.
# sliderfactors / slideroffsets → multiplier / raw_offset (raw = value × multiplier + raw_offset),
# slidermin / slidermax → min / max. A damper slider has no role and is left out (as twino_ozstar).
# ---------------------------------------------------------------------------
# Coffed manual (Cropster CoffedSerialSource / CoffedSerialGasAirflowSource). BT unit 4, ET unit 3, ÷10:
# SR3/SR5 reg 52 at 115200 8N2, "delta" panels reg 4096 at 9600 8N1 (the existing coffed_sr3_* keys).
# Slider writes writeSingle: air unit 1 reg 1, drum unit 10 reg 1, burner unit 2 reg 53, all 0–100.
# Readback only where Cropster reads it (SR5 and SR5 Delta): gas unit 2 reg 53 = raw ÷ 100,
# airflow unit 1 reg 1 = (raw − 2700) ÷ 21, the same numbers as the writes.
# Cropster's default limits are gas 20–100 and airflow 60–100 (user parameters); the aset sliders are
# 0–100, which is what these keys use. At 0 % the EBM-Papst burner still writes raw 2000 (its offset).
def _coffed_manual_params(
    *, delta: bool, air: tuple[float, float], burner: tuple[float, float],
    drum: tuple[float, float] | None = None, readback: bool = False,
) -> dict[str, Any]:
    temperature = 4096 if delta else 52
    registers: dict[str, dict[str, Any]] = {
        "BT": _mb(temperature, div=1, unit_id=4),
        "ET": _mb(temperature, div=1, unit_id=3),
    }
    if readback:
        registers["heater"] = _readback(_mb(53, mode="", unit="%", unit_id=2), multiplier=burner[0], raw_offset=burner[1])
        registers["fan"] = _readback(_mb(1, mode="", unit="%"), multiplier=air[0], raw_offset=air[1])
    write_map = {
        "heater": _scaled(53, 0, 100, "%", unit_id=2, multiplier=burner[0], raw_offset=burner[1]),
        "fan": _scaled(1, 0, 100, "%", multiplier=air[0], raw_offset=air[1]),
    }
    if drum is not None:
        write_map["drum"] = _scaled(1, 0, 100, "%", unit_id=10, multiplier=drum[0], raw_offset=drum[1])
    params = (
        _serial("rtu", baudrate=9600, registers=registers)
        if delta else _serial("rtu", baudrate=115200, stopbits=2, registers=registers)
    )
    return {**params, "write_map": write_map}


def _coffed_manual(
    display_name: str, model: str, **kwargs: Any,
) -> dict[str, Any]:
    params = _coffed_manual_params(**kwargs)
    return _factory_modbus(
        display_name=display_name, brand="Coffed", models=[model],
        capabilities=[role for role in ("heater", "fan", "drum") if role in params["write_map"]],
        params=params,
    )


# Sweet Coffee Italia Gemma: TCP 192.168.103.200, unit 255, float/int32 low word first.
# Sliders writeLong (FC16 INT32) ×10, 0–100 %: air, drum, burner. The hidden limit slider (reg 11008)
# and the PID SV (SVwriteLong) are not mapped.
def _gemma_int32(register: int, *, div: int = 1, mode: str = "C", **kwargs: Any) -> dict[str, Any]:
    return {**_mb(register, div=div, mode=mode, unit_id=255, signed=True, **kwargs), "int32": True}


def _gemma_ind_params(*, drum_write_multiplier: float, limit_div: int) -> dict[str, Any]:
    """Gemma 2IND / 6-8IND: FloatsAsInt signed reads (INT32 ÷10). Drum reads r9000 with Artisan math −1·x."""
    return _modbus_net(
        mode="tcp",
        host="192.168.103.200",
        word_order="little",
        registers={
            "BT": _gemma_int32(5000),
            "ET": _gemma_int32(5004),
            "heater": _gemma_int32(2064, mode="", unit="%"),
            "fan": _gemma_int32(2060, mode="", unit="%"),
            "drum": _readback(_gemma_int32(9000, mode="", unit="%"), multiplier=-1),
            "inlet": _gemma_int32(5006, unit="°C", label="IT"),
            "ct": _gemma_int32(5002, unit="°C", label="CT"),
            "energy": _gemma_int32(18670, div=2, mode="", unit="kWh", label="kWh"),
            "limit": _gemma_int32(11008, div=limit_div, unit="°C", label="Limit"),
            "temperature_setpoint": _gemma_int32(4550, unit="°C", label="SP"),
        },
        write_map={
            "heater": _scaled(2064, 0, 100, "%", unit_id=255, multiplier=10, kind="int32"),
            "fan": _scaled(2060, 0, 100, "%", unit_id=255, multiplier=10, kind="int32"),
            "drum": _scaled(2044, 0, 100, "%", unit_id=255, multiplier=drum_write_multiplier, kind="int32"),
        },
    )


# Mill City "Phidget & Delta/Shihlin controls" (Cropster MillCity VERSION2A/2B/3). Phidget 1048 (K) plus
# Modbus RTU 19200 8N2. Artisan binds extra-curve label 1 to the lower input (canvas.py swaps t1/t2), so
# its IT/BT Phidget channels match Cropster. Gas pressure raw is Pa (Cropster ÷1000 = kPa, aset ÷10 = daPa),
# kept as an extra channel, not heater feedback. Read only: no slider commands, no Cropster writes.
_MILL_CITY_PHIDGET: dict[str, Any] = {
    "device_type": "1048",
    "channel_bt": 0,
    "serial_number": None,
}


def _mill_city_phidget_modbus(registers: dict[str, dict[str, Any]], **phidget: Any) -> dict[str, Any]:
    return {
        **_serial("rtu", baudrate=19200, stopbits=2, registers=registers),
        **_MILL_CITY_PHIDGET,
        **phidget,
    }


def _mill_city_back(vfd_register: int) -> dict[str, Any]:
    """Port on the back: BT ch 0, ET ch 1, IT ch 2 on the Phidget; VFD Hz and gas on Modbus.
    Delta VFDs answer at reg 8451, Shihlin at 4099 (Cropster VERSION2B / 2A, Artisan the same)."""
    return _mill_city_phidget_modbus(
        {
            "fan": _mb(vfd_register, div=2, mode="", unit="Hz", unit_id=6),
            "drum": _mb(vfd_register, div=2, mode="", unit="Hz", unit_id=5),
            "gas": _mb(0, mode="", unit="Pa", label="Gas"),
        },
        channel_et=1,
        channel_it=2,
        it_label="IT",
    )


def _mill_city_right(mode: str) -> dict[str, Any]:
    """Port on the right: only BT (ch 0) on the Phidget; ET, inlet, exhaust, VFDs and gas on Modbus.
    Air/drum units: both Artisan files (_C, _F) read air unit 4 / drum unit 3; Cropster VERSION3 reads
    airflow unit 3 / drum unit 4. These keys follow Artisan."""
    return _mill_city_phidget_modbus(
        {
            "ET": _mb(18176, div=1, mode=mode, unit_id=5),
            "inlet": _mb(4096, div=1, mode=mode, unit="°C", label="IT", unit_id=2),
            "exhaust": _mb(4097, div=1, mode=mode, unit="°C", label="XT", unit_id=2),
            "fan": _mb(8451, div=2, mode="", unit="Hz", unit_id=4),
            "drum": _mb(8451, div=2, mode="", unit="Hz", unit_id=3),
            "gas": _mb(4098, mode="", unit="Pa", label="Gas", unit_id=2),
        },
        channel_et=None,
    )


def _phidget_modbus_preset(display_name: str, model: str, params: dict[str, Any]) -> dict[str, Any]:
    return {
        "display_name": display_name,
        "brand": "Mill City Roasters",
        "models": [model],
        "protocol": "phidget_modbus",
        "default_params": params,
        "capabilities": [],
    }


ROASTER_REGISTRY.update({
    # Coffed/SR5_manual.aset + Cropster CoffedSerialGasAirflowSource (SR5): air 21·v+2700, burner 100·v.
    "coffed_sr5_manual": _coffed_manual(
        "Coffed SR5 Manual", "SR5 Manual", delta=False, air=(21, 2700), burner=(100, 0), readback=True,
    ),
    # Coffed/SR5_manual_delta.aset + Cropster CoffedSerialGasAirflowSource (SR5 Delta): as SR5 at 9600 8N1, reg 4096.
    "coffed_sr5_manual_delta": _coffed_manual(
        "Coffed SR5 Manual (Delta)", "SR5 Manual Delta", delta=True, air=(21, 2700), burner=(100, 0), readback=True,
    ),
    # Coffed/SR15_manual_delta.aset: air 23·v+2700, burner 100·v. Artisan only.
    "coffed_sr15_manual_delta": _coffed_manual(
        "Coffed SR15 Manual (Delta)", "SR15 Manual Delta", delta=True, air=(23, 2700), burner=(100, 0),
    ),
    # Coffed/SR3_manual_delta+_EBM-Papst.aset: air 30·v+3000, drum 31.8·v+3620, burner 80·v+2000. Artisan only.
    "coffed_sr3_manual_delta_ebm": _coffed_manual(
        "Coffed SR3 Manual (Delta+, EBM-Papst)", "SR3 Manual Delta+ EBM-Papst",
        delta=True, air=(30, 3000), drum=(31.8, 3620), burner=(80, 2000),
    ),
    # Coffed/SR3_manual_delta+_Honeywell.aset: air 30·v+3000, drum 31.8·v+3620, burner 100·v. Artisan only.
    "coffed_sr3_manual_delta_honeywell": _coffed_manual(
        "Coffed SR3 Manual (Delta+, Honeywell)", "SR3 Manual Delta+ Honeywell",
        delta=True, air=(30, 3000), drum=(31.8, 3620), burner=(100, 0),
    ),
    # Coffed/SR5_manual_delta+_EBM-Papst.aset: air 21·v+2700, drum 32·v+3800, burner 80·v+2000. Artisan only.
    "coffed_sr5_manual_delta_ebm": _coffed_manual(
        "Coffed SR5 Manual (Delta+, EBM-Papst)", "SR5 Manual Delta+ EBM-Papst",
        delta=True, air=(21, 2700), drum=(32, 3800), burner=(80, 2000),
    ),
    # Coffed/SR5_manual_delta+_Honeywell.aset: air 21·v+2700, drum 32·v+3800, burner 100·v. Artisan only.
    "coffed_sr5_manual_delta_honeywell": _coffed_manual(
        "Coffed SR5 Manual (Delta+, Honeywell)", "SR5 Manual Delta+ Honeywell",
        delta=True, air=(21, 2700), drum=(32, 3800), burner=(100, 0),
    ),
    # Atilla/GOLD_plus_7''_II_Control{,_Auto}.aset + Cropster AtillaV2Source (VERSION2/3, same addresses).
    # TCP 192.168.0.20, float low word first: BT 2000, ET 2002, drum temp 2004. Int: burner 2100, drum 2101, air 2102.
    # Writes writem (FC16, one register) 0–100: air 2260, drum 2240 (RPM), burner 2220.
    # Heater min follows the aset (0). Cropster VERSION2 ("& Automation", no flame cutting) clamps gas to ≥ 1;
    # VERSION3 ("RE", flame cutting) allows 0.
    # Control_Auto adds reg 1000 bit 0 (roasting, Artisan "auto"; Cropster auto start/stop). No auto-start path
    # takes a machine status bit here, so it is not read; both files share this key.
    "atilla_gold_plus_ii_control": _factory_modbus(
        display_name="Atilla Gold Plus II Control",
        brand="Atilla",
        models=["Gold Plus II Control", "Gold Plus II Control Auto"],
        capabilities=["heater", "fan", "drum"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.0.20",
            word_order="little",
            registers={
                "BT": _mb(2000, float_=True),
                "ET": _mb(2002, float_=True),
                "heater": _mb(2100, mode="", unit="%"),
                "fan": _mb(2102, mode="", unit="%"),
                "drum": _mb(2101, mode="", unit="RPM"),
                "drum_temp": _mb(2004, float_=True, unit="°C", label="DT"),
            },
            write_map={
                "heater": _scaled(2220, 0, 100, "%", fc16=True),
                "fan": _scaled(2260, 0, 100, "%", fc16=True),
                "drum": _scaled(2240, 0, 100, "RPM", fc16=True),
            },
        ),
    ),
    # NOR/A_Series.aset: Autonics BT unit 1 · ET unit 2 (input 1000, raw). Burner writeSingle(1,4) raw = 1.5·v+32,
    # 1–10 steps. The damper slider (reg 5, 5.3·v+20) has no role. Heater min is 1: a heater 0 command
    # (Drop) is clamped to step 1 = raw 34, not burner off.
    "nor_a_series": _factory_modbus(
        display_name="NOR A Series",
        brand="NOR",
        models=["A Series"],
        capabilities=["heater"],
        params={
            **_autonics_raw_params(),
            "write_map": {"heater": _scaled(4, 1, 10, "step", multiplier=1.5, raw_offset=32)},
        },
    ),
    # Sweet Coffee Italia/Gemma_2IND.aset: limit reg 11008 ÷10.
    "sweet_coffee_gemma_2ind": _factory_modbus(
        display_name="Sweet Coffee Italia Gemma 2IND",
        brand="Sweet Coffee Italia",
        models=["Gemma 2IND"],
        capabilities=["heater", "fan", "drum"],
        params=_gemma_ind_params(drum_write_multiplier=10, limit_div=1),
    ),
    # Sweet Coffee Italia/Gemma_6-8IND.aset: the drum slider (slider 2, Drum) sends writeLong(255,2044,-{})
    # with factor 10, so raw = −10·v; limit reg 11008 raw.
    "sweet_coffee_gemma_6_8ind": _factory_modbus(
        display_name="Sweet Coffee Italia Gemma 6-8IND",
        brand="Sweet Coffee Italia",
        models=["Gemma 6-8IND"],
        capabilities=["heater", "fan", "drum"],
        params=_gemma_ind_params(drum_write_multiplier=-10, limit_div=0),
    ),
    # Sweet Coffee Italia/Gemma_26-30IND.aset: float reads (BT 5004, ET 5000 — swapped against 2IND),
    # writes writeLong ×10 to 3000 burner, 3004 air, 3006 drum.
    "sweet_coffee_gemma_26_30ind": _factory_modbus(
        display_name="Sweet Coffee Italia Gemma 26-30IND",
        brand="Sweet Coffee Italia",
        models=["Gemma 26-30IND"],
        capabilities=["heater", "fan", "drum"],
        params=_modbus_net(
            mode="tcp",
            host="192.168.103.200",
            word_order="little",
            registers={
                "BT": _mb(5004, float_=True, unit_id=255),
                "ET": _mb(5000, float_=True, unit_id=255),
                "heater": _mb(5010, float_=True, mode="", unit="%", unit_id=255),
                "fan": _mb(5014, float_=True, mode="", unit="%", unit_id=255),
                "drum": _mb(5016, float_=True, mode="", unit="%", unit_id=255),
                "inlet": _mb(5006, float_=True, unit="°C", label="IT", unit_id=255),
                "ct": _mb(5002, float_=True, unit="°C", label="CT", unit_id=255),
                "energy": _mb(5008, float_=True, mode="", unit="kWh", label="kWh", unit_id=255),
                "temperature_setpoint": _mb(5012, float_=True, unit="°C", label="SP", unit_id=255),
            },
            write_map={
                "heater": _scaled(3000, 0, 100, "%", unit_id=255, multiplier=10, kind="int32"),
                "fan": _scaled(3004, 0, 100, "%", unit_id=255, multiplier=10, kind="int32"),
                "drum": _scaled(3006, 0, 100, "%", unit_id=255, multiplier=10, kind="int32"),
            },
        ),
    ),
    # Mill City Roasters/Phidget_&_Delta_controls_(port_on_the_back).aset + Cropster VERSION2B.
    "mill_city_phidget_delta_back": _phidget_modbus_preset(
        "Mill City Roasters Phidget & Delta (port on the back)", "Phidget & Delta controls (port on the back)",
        _mill_city_back(8451),
    ),
    # Mill City Roasters/Phidget_&_Shihlin_controls_(port_on_the_back).aset + Cropster VERSION2A.
    "mill_city_phidget_shihlin_back": _phidget_modbus_preset(
        "Mill City Roasters Phidget & Shihlin (port on the back)", "Phidget & Shihlin controls (port on the back)",
        _mill_city_back(4099),
    ),
    # Mill City Roasters/Phidget_&_Delta_controls_(port_on_the_right)_C.aset + Cropster VERSION3.
    "mill_city_phidget_delta_right_c": _phidget_modbus_preset(
        "Mill City Roasters Phidget & Delta (port on the right, °C)", "Phidget & Delta controls (port on the right) C",
        _mill_city_right("C"),
    ),
    # Mill City Roasters/Phidget_&_Delta_controls_(port_on_the_right)_F.aset + Cropster VERSION3.
    "mill_city_phidget_delta_right_f": _phidget_modbus_preset(
        "Mill City Roasters Phidget & Delta (port on the right, °F)", "Phidget & Delta controls (port on the right) F",
        _mill_city_right("F"),
    ),
    # Hive Roaster/Data_Dome.aset: Phidget 1051 (device 52). BT = the thermocouple; Artisan's ET is the board's
    # ambient chip, which the adapter does not offer. K type (Artisan default).
    "hive_data_dome": {
        "display_name": "Hive Roaster Data Dome (Phidget 1051)",
        "brand": "Hive Roaster",
        "models": ["Data Dome"],
        "protocol": "phidget",
        "default_params": {
            "device_type": "1051",
            "channel_bt": 0,
            "channel_et": None,
            "serial_number": None,
        },
        "capabilities": [],
    },
    # Prisma/PLC.aset: WebSocket ws://192.168.4.1:8080/ (path empty), getData, BTfunction/ETfunction x/10.
    # channel_nodes grano, aire, quemador, '', tambor, soplador → BT, ET, burner, (none), drum, fan.
    # Slider sends setControlParams {aire|tambor|quemador: v}, 0–100 %. Writing air to "aire" while data.aire is
    # read as ET is what the aset does (command params and getData data are separate maps). The charge/drop
    # messages (startRoasting/endRoasting) are not sent.
    "prisma_plc": {
        "display_name": "Prisma PLC (WebSocket)",
        "brand": "Prisma",
        "models": ["PLC"],
        "protocol": "probat_ws",
        "default_params": {
            "host": "192.168.4.1",
            "port": 8080,
            "ws_path": "",
            "channel_nodes": {
                "BT": "grano",
                "ET": "aire",
                "heater": "quemador",
                "drum": "tambor",
                "fan": "soplador",
            },
            "channel_scales": {"BT": 0.1, "ET": 0.1},
            "write_map": {
                "fan": {"node": "aire", "min": 0, "max": 100, "unit": "%"},
                "drum": {"node": "tambor", "min": 0, "max": 100, "unit": "%"},
                "heater": {"node": "quemador", "min": 0, "max": 100, "unit": "%"},
            },
        },
        "capabilities": ["heater", "fan", "drum"],
    },
})

# Apply after constructing variants: WPE/WPG must not inherit W1 control ranges.
# Source: Artisan 16455e39e1f6964f5578391afd8ff0cab830b2f1,
# src/includes/Machines/Giesen/{W1A,W1E,W45A,W60A}.aset [S7]/[Sliders].
# giesen_standard: W6A/W6E 80–150 Pa, 36–51 Hz; giesen_w15a: 80–150 Pa, 34–49 Hz.
for _key, _pressure, _drum in (
    ("giesen_w1", (80, 150), (35, 60)),
    ("giesen_standard", (80, 150), (36, 51)),
    ("giesen_w15a", (80, 150), (34, 49)),
    ("giesen_w45a_w60a", (100, 170), (40, 55)),
):
    ROASTER_REGISTRY[_key]["default_params"] = with_airflow_controls(
        ROASTER_REGISTRY[_key]["default_params"], pressure=_pressure, drum=_drum,
    )

# W6A/W6E/W15A air temperature SV: Artisan slider setDBint(2,10,{}), 0–250 °C on all three .aset files.
# Registry-only like the Modbus SVs: saved connection params cannot change it. Not part of heater or Replay.
for _key in ("giesen_standard", "giesen_w15a"):
    ROASTER_REGISTRY[_key]["temperature_setpoint_control"] = {
        "db": 2, "offset": 10, "area": 6, "type": 0, "div": 0,
        "min": 0, "max": 250, "unit": "C", "label": "Air temperature setpoint",
    }

# 나머지 Giesen: 배기압과 설정값을 읽기만 한다 (aset +S7 34/56/78). W1·W6A/W6E·W15A·W45A/W60A는 위에서 이미 갖는다.
def _giesen_extra(role: str, label: str, unit: str, db: int, offset: int, type_: int = 0, compensation: int = 0) -> dict[str, Any]:
    return {
        "role": role, "label": label, "unit": unit, "db": db, "offset": offset, "area": 6, "type": type_, "div": 0,
        **({"compensation": compensation} if compensation else {}),
        # Setpoints repeat what the sliders and measured values already show. Kept in the recording only.
        **({"record_only": True} if role.endswith("_setpoint") else {}),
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
        "giesen_w15e", "giesen_w30a", "giesen_w30a_pro", "giesen_sample",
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
    "joper_plc",  # Joper/PLC.aset
    "toper_v2",  # Toper/PLC_Control.aset
    "beango_cube_x",  # BeanGo Cube/X.aset
    "dutch_master_dmr5a",  # Dutch Master Roaster/DMR5-A.aset
    "dutch_master_dmr15a",  # Dutch Master Roaster/DMR15-A.aset
)
for _key in _ARTISAN_FETCH_MAX_BLOCKS:
    # A copy: some presets share one default_params dict.
    ROASTER_REGISTRY[_key]["default_params"] = {**ROASTER_REGISTRY[_key]["default_params"], "fetch_max_blocks": True}


# 문·쿨링 명령을 받는 S7 머신. 사이드카(machine_capability.door_action_support)와 화면(replay.ts)이 같이 읽는다.
#   "doors"        문·쿨링팬·교반기를 DB2.30 명령 워드로 쓴다. 근거: Artisan Giesen/W45A.aset, W60A.aset, W30A_PRO.aset.
#   "cooling_bits" 쿨링팬·교반기 비트만 쓴다. 근거: Artisan Giesen/{W1A,W1E,W6A,W6E,W15A,W15E,W30A}.aset 의
#                  setDBbool(3,0,0,x), setDBbool(3,0,1,x) 한 번씩. Sample WPE/WPG 에는 이 버튼이 없어 giesen_sample 은 넣지 않는다.
# 기종마다 직접 적는다. 원본 프리셋 정의에 적으면 그것을 복사한 변형(WxA, Sample, W140A)까지 물려받는다.
# default_params 밖에 둔다: 저장된 연결 설정으로 켤 수 없다.
for _key, _control in {
    "giesen_w45a_w60a": "doors",
    "giesen_w30a_pro": "doors",
    "giesen_w1": "cooling_bits",
    "giesen_standard": "cooling_bits",
    "giesen_w15a": "cooling_bits",
    "giesen_w15e": "cooling_bits",
    "giesen_w30a": "cooling_bits",
    "virtual": "doors",
}.items():
    ROASTER_REGISTRY[_key]["door_control"] = _control

# auto_status 채널(Artisan input6 discrete 284, bit 0)이 투입·배출을 알려 주는 머신. 이 필드가 있어야 앱이 그 비트로 투입·배출한다.
for _key in ("loring_smart_roast", "loring_smart_roast_auto"):
    ROASTER_REGISTRY[_key]["auto_bit"] = True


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
            # Feedback the real machine reads, with its units.
            "read_channels": {
                c["role"]: {"unit": c.get("unit", "")}
                for c in source["default_params"]["channels"]
                if c["role"] in {"heater", "fan", "drum"}
            },
            # The other readouts the real machine shows beside Heat / Fan / Drum (pressure, setpoints).
            "extra_channels": [
                {
                    "id": c["role"], "label": c.get("label") or c["role"], "unit": c.get("unit", ""),
                    **({"record_only": True} if c.get("record_only") else {}),
                }
                for c in source["default_params"]["channels"]
                if c["role"] not in {"BT", "ET", "heater", "fan", "drum"}
            ],
        },
        # Same air temperature SV field as the real key (limits and label only, no PLC address).
        **({"temperature_setpoint_control": {
            k: source["temperature_setpoint_control"][k] for k in ("min", "max", "unit", "label")
        }} if "temperature_setpoint_control" in source else {}),
        **({"door_control": source["door_control"]} if "door_control" in source else {}),
        "capabilities": ["heater", "fan", "drum"],
    }


ROASTER_REGISTRY["virtual_giesen_w1"] = _virtual_giesen(
    "giesen_w1", display_name="가상 머신 (Giesen W1A)", models=["W1A"],
)
ROASTER_REGISTRY["virtual_giesen_standard"] = _virtual_giesen(
    "giesen_standard", display_name="가상 머신 (Giesen W6A / W6E / W15A)", models=["W6A", "W6E", "W15A"],
)
ROASTER_REGISTRY["virtual_giesen_w45a_w60a"] = _virtual_giesen(
    "giesen_w45a_w60a",
    display_name="가상 머신 (Giesen W45A / W60A)",
    models=["W45A", "W60A"],
)


def _virtual_device(source_key: str) -> dict[str, Any]:
    """Stand-in that runs the real read-only adapter on a fake device (adapters/virtual_devices.py)."""
    source = ROASTER_REGISTRY[source_key]
    return {
        "display_name": f"가상 머신 ({source['display_name'].removesuffix(' (USB)')})",
        "brand": "Internal",
        "models": list(source["models"]),
        "protocol": "virtual",
        "default_params": {"emulates": source["protocol"], "device_params": dict(source["default_params"])},
        "capabilities": [],
    }


for _key in ("aillio_r1", "aillio_r1_ibts", "aillio_r2", "hb_standard", "hb_model_s"):
    ROASTER_REGISTRY[f"virtual_{_key}"] = _virtual_device(_key)

_virtual_loring = _virtual_device("loring_smart_roast")
_virtual_loring["capabilities"] = ["heater"]
_virtual_loring["auto_bit"] = ROASTER_REGISTRY["loring_smart_roast"]["auto_bit"]
_virtual_loring["default_params"]["device_params"] = copy.deepcopy(ROASTER_REGISTRY["loring_smart_roast"]["default_params"])
_virtual_loring_regs = _virtual_loring["default_params"]["device_params"]["modbus_registers"]
_virtual_loring_regs["heater"]["unit"] = "%"
ROASTER_REGISTRY["virtual_loring_smart_roast"] = _virtual_loring
