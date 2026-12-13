"""머신이 무엇을 읽고, 무엇을 쓰고, 어떤 문·냉각 명령을 받는지.

(protocol, roaster_key, 병합된 연결 파라미터)에서만 유도한다. 순수 함수만 둔다 —
I/O·어댑터 객체·manager 상태를 받지 않는다.

어댑터가 쓰기 가능 여부를 스스로 보고하게 하지 않는다. 읽기 전용 어댑터에도
control 스텁이 있어 hasattr(adapter, "control")는 항상 True다 (#270).
"""

from collections.abc import Mapping
from typing import Any

from adapters import WRITABLE_PROTOCOLS
from adapters.modbus import is_modbus_write_spec
from control_guard import COOLING_BIT_ROASTERS, DOOR_COMMAND_ROASTERS

_CONTROL_ROLES = {"heater", "fan", "drum"}
_BIT_ACTIONS = frozenset({"cooling_on", "cooling_off", "stirrer_on", "stirrer_off"})


def write_limits(protocol: str, params: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
    """쓰기 가능한 role → spec(min/max/unit). 빈 dict면 이 머신은 제어 불가.

    probat_ws는 node가 있는 항목만 주소다. min/max만 있는 맵은 쓰기가 아니다.
    """
    raw = dict(params.get("write_map") or {})
    if protocol == "probat_ws":
        return {
            role: spec
            for role, spec in raw.items()
            if isinstance(spec, dict) and isinstance(spec.get("node"), str) and spec["node"]
        }
    if protocol == "modbus":
        # min/max만 있는 클라이언트 맵은 주소가 아니다.
        return {role: spec for role, spec in raw.items() if is_modbus_write_spec(spec)}
    return raw


def protocol_writable(protocol: str) -> bool:
    """control()이 실제로 하드웨어에 쓰는 프로토콜인지."""
    return protocol in WRITABLE_PROTOCOLS


def control_writable(protocol: str, roaster_key: str, params: Mapping[str, Any]) -> bool:
    """실제로 하드웨어에 쓸 수 있는지. write_map ∩ WRITABLE_PROTOCOLS."""
    if roaster_key == "virtual_readonly":
        return False
    return bool(write_limits(protocol, params)) and protocol_writable(protocol)


def _phidget_analog_channels(params: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
    """Phidget analog inputs bound to a control role (heater/fan/drum). Unit: Pa for pressure_pa, else %."""
    items = params.get("analog_channels")
    return {
        item["role"]: {"kind": item.get("kind"), "unit": "Pa" if item.get("kind") == "pressure_pa" else "%"}
        for item in items if isinstance(item, dict) and item.get("role") in _CONTROL_ROLES
    } if isinstance(items, list) else {}


def read_channels(protocol: str, roaster_key: str, params: Mapping[str, Any]) -> dict[str, dict[str, Any]]:
    """Discover feedback independently of command write permissions."""
    if protocol == "probat_ws":
        return {
            role: {"node": node}
            for role, node in (params.get("channel_nodes") or {}).items()
            if role in _CONTROL_ROLES and isinstance(node, str) and node
        }
    if protocol == "kaleido":
        return {role: {"unit": "%"} for role in ("heater", "fan", "drum")}
    if protocol in ("aillio_r1", "aillio_r2"):
        # P/F/D level ×10 (Artisan's scale). Steps, not percent: the unit stays unspecified.
        return {role: {"unit": ""} for role in ("heater", "fan", "drum")}
    if protocol == "virtual" and params.get("emulates"):
        return read_channels(params["emulates"], roaster_key, params.get("device_params") or {})
    if protocol == "virtual":
        return {} if roaster_key == "virtual_readonly" else {
            role: spec
            for role, spec in {**write_limits(protocol, params), **(params.get("read_channels") or {})}.items()
            if role in _CONTROL_ROLES and isinstance(spec, dict)
        }
    analog = _phidget_analog_channels(params) if protocol in ("phidget", "phidget_modbus") else {}
    if protocol == "phidget":
        return analog
    modbus = protocol in ("modbus", "phidget_modbus")
    if modbus:
        channels = params.get("modbus_registers") or {}
    elif protocol == "s7":
        channels = {c.get("role"): c for c in params.get("channels", []) if isinstance(c, dict)}
    else:
        return {}
    return {
        **analog,
        **{
            role: channel for role, channel in channels.items()
            if role in _CONTROL_ROLES and isinstance(channel, dict)
            and ("register" in channel if modbus else "db" in channel and "offset" in channel)
        },
    }


def read_units(protocol: str, roaster_key: str, params: Mapping[str, Any]) -> dict[str, str]:
    """A present key declares feedback; an empty unit leaves its scale unspecified."""
    return {
        role: channel["unit"] if channel.get("unit") in ("%", "Pa", "Hz", "RPM") else ""
        for role, channel in read_channels(protocol, roaster_key, params).items()
    }


def publishes_control(protocol: str, roaster_key: str, params: Mapping[str, Any], role: str) -> bool:
    """읽기 전용 가상 머신은 화력·에어·드럼 샘플을 만들지 않는다.

    샘플이 있으면 우클릭으로 기록한 값이 컨트롤 그래프에 올라가지 않는다.
    """
    # 읽기 전용 가상 머신은 칼럼 범위만 같고, 제어 샘플은 없다.
    return not (
        roaster_key == "virtual_readonly"
        or (protocol == "virtual" and role not in read_channels(protocol, roaster_key, params))
    )


def door_action_support(protocol: str, roaster_key: str, action: str) -> tuple[bool, bool]:
    """(이 프로토콜·로스터가 action을 받는가, 쿨링·교반기 비트만 쓰는 변형인가).

    W45A/W60A·W30A PRO(S7)와 가상 시뮬레이터(virtual, virtual_giesen_w45a_w60a)는 모든 문·냉각 명령을 받는다.
    W1·W6·W15·W30A(S7)는 쿨링팬·교반기 비트만 받는다. 문 명령과 read는 거절한다.
    그 기종의 가상 머신(virtual_giesen_w1 등)도 같은 버튼만 받는다. 가상 어댑터에는 비트 변형이 없다.
    """
    giesen = roaster_key in DOOR_COMMAND_ROASTERS and protocol == "s7"
    simulator = roaster_key in {"virtual", "virtual_giesen_w45a_w60a"} and protocol == "virtual"
    bit_action = action in _BIT_ACTIONS
    bit_only = roaster_key in COOLING_BIT_ROASTERS and protocol == "s7" and bit_action
    virtual_bits = (
        protocol == "virtual" and roaster_key.removeprefix("virtual_") in COOLING_BIT_ROASTERS and bit_action
    )
    return giesen or simulator or bit_only or virtual_bits, bit_only
