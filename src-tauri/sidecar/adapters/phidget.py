import asyncio
from collections import deque
import logging
import math
import threading
import time
from typing import Any

from adapters.base import Reading
from hardware_diagnostics import SensorDetached
from control_guard import ControlUnavailable

_log = logging.getLogger(__name__)
# 1051 channel 1 is the board ambient chip (Artisan shows it as ET); like TMP1100 only the TC input is offered.
_CHANNEL_MAX = {"TMP1100": 0, "TMP1101": 3, "1048": 3, "1046": 3, "1051": 0, "TMP1200": 0, "TMP1202": 0}
# Legacy USB boards: addressed by serial and channel, never a VINT hub port.
_USB_MODELS = ("1048", "1046", "1051")
_RTD_TYPES = {"PT100_3850", "PT100_3920", "PT1000_3850", "PT1000_3920"}
# Device ID, serial (hub serial for VINT), hub port, sensor channel.
_Address = tuple[int, int, int, int]
# One registration per process; the manager runs one adapter at a time.
_SERVER_NAME = "first-crack-phidget"


class _BridgeSampleUnavailable(ConnectionError):
    pass


# Optional analog inputs (read only). Numbers follow Cropster's Phidget sources; percentages and
# pascals are whole numbers there (round half to even, which Python's round() also does).
_ANALOG_ROLES = ("heater", "fan", "drum")
_ANALOG_INPUT_MAX = 7  # InterfaceKit analog index; a VINT hub port in sensor mode is channel 0
_PRESSURE_SENSORS = ("1136", "1137", "1138")
# Diedrich gas pressure choice -> divisor of (sensor value - 196); VOLTAGE_DIVIDER is sensor/950.
_DIEDRICH_GAS = {"WC6": 1.7, "WC7": 1.9, "WC11": 3.1, "VOLTAGE_DIVIDER": None}
# kind -> (default input channels, unit). Diedrich defaults: gas ch0, Air100 ch1, Air0 ch3.
_ANALOG_KINDS: dict[str, tuple[tuple[int, ...] | None, str]] = {
    "current_4_20": (None, "%"),
    "pressure_pa": (None, "Pa"),
    "pressure_percent": (None, "%"),
    "diedrich_gas": ((0,), "%"),
    "diedrich_air": ((1, 3), "%"),
}


def current_percent(milliamps: float, min_ma: float = 4.0, max_ma: float = 20.0) -> float:
    """Phidget 1132 sensor value (mA) to % of min–max current. Not clamped, as in Cropster."""
    return float(round((milliamps - min_ma) / (max_ma - min_ma) * 100))


def pressure_pa(kilopascals: float) -> float | None:
    """1136/1137/1138 sensor value (kPa) to Pa; outside -25000 < Pa < 50000 is not a reading."""
    pascals = float(round(kilopascals * 1000))
    return pascals if -25000 < pascals < 50000 else None


def pressure_percent(kilopascals: float, min_pa: float = 0.0, max_pa: float = 2000.0) -> float:
    return float(round((kilopascals * 1000 - min_pa) / (max_pa - min_pa) * 100))


def _ratio_sensor_value(ratio: float) -> int:
    """Voltage ratio (0–1) on the legacy 0–1000 sensor-value scale."""
    return round(ratio * 1000)


def diedrich_gas(ratio: float, gas_pressure: str) -> float:
    value = _ratio_sensor_value(ratio)
    divisor = _DIEDRICH_GAS[gas_pressure]
    if divisor is None:
        return float(round(value / 950 * 100))
    return float(round((value - 196) / divisor))


def diedrich_air(air100_ratio: float, air0_ratio: float) -> float | None:
    """Two switch inputs: Air100 only = 100, neither = 50, Air0 only = 0, both = no reading."""
    air100 = _ratio_sensor_value(air100_ratio) > 500
    air0 = _ratio_sensor_value(air0_ratio) > 500
    if air100 and air0:
        return None
    return 100.0 if air100 else 0.0 if air0 else 50.0


def _parse_analog_channels(raw: Any) -> list[dict[str, Any]]:
    if raw is None:
        return []
    if not isinstance(raw, list):
        raise ValueError("Phidget analog_channels는 목록이어야 합니다.")
    configs: list[dict[str, Any]] = []
    names: set[str] = set()
    for item in raw:
        if not isinstance(item, dict):
            raise ValueError("Phidget analog_channels 항목은 객체여야 합니다.")
        kind = item.get("kind")
        if kind not in _ANALOG_KINDS:
            raise ValueError(f"Phidget 아날로그 채널: 지원하지 않는 종류입니다 ({kind}).")
        default_inputs, unit = _ANALOG_KINDS[kind]
        role, reading_id = item.get("role"), item.get("id")
        if (role is None) == (reading_id is None):
            raise ValueError("Phidget 아날로그 채널: role과 id 중 하나만 지정하세요.")
        if role is not None and role not in _ANALOG_ROLES:
            raise ValueError("Phidget 아날로그 채널 role은 heater, fan, drum 중 하나여야 합니다.")
        if reading_id is not None and (
            not isinstance(reading_id, str) or not reading_id or reading_id.lower() in ("bt", "et", *_ANALOG_ROLES)
        ):
            raise ValueError("Phidget 아날로그 채널 id가 올바르지 않습니다.")
        name = role or reading_id
        if name in names:
            raise ValueError(f"Phidget 아날로그 채널 {name}이(가) 중복됩니다.")
        names.add(name)
        label = item.get("label", reading_id)
        if role is None and not isinstance(label, str):
            raise ValueError("Phidget 아날로그 채널 label은 문자열이어야 합니다.")
        serial, hub_port = item.get("serial_number"), item.get("hub_port")
        if serial is not None and (type(serial) is not int or not 0 < serial <= 2147483647):
            raise ValueError("Phidget 아날로그 채널: serial은 양의 정수여야 합니다.")
        if hub_port is not None and (type(hub_port) is not int or not 0 <= hub_port <= 5):
            raise ValueError("Phidget 아날로그 채널: hub port는 0–5 정수여야 합니다.")
        if kind == "diedrich_air":
            inputs = (item.get("air100_channel", default_inputs[0]), item.get("air0_channel", default_inputs[1]))
            if hub_port is not None:
                raise ValueError("Phidget Diedrich 풍량은 두 입력을 쓰므로 hub port를 지정할 수 없습니다.")
        else:
            channel = item.get("channel", 0 if hub_port is not None else default_inputs and default_inputs[0])
            inputs = (channel,)
        # A hub port in sensor mode exposes its one analog input as channel 0.
        top = 0 if hub_port is not None else _ANALOG_INPUT_MAX
        if any(type(c) is not int or not 0 <= c <= top for c in inputs) or len(set(inputs)) != len(inputs):
            raise ValueError(f"Phidget 아날로그 채널 {name}: 입력 채널은 0–{top} 정수여야 합니다.")
        config: dict[str, Any] = dict(kind=kind, role=role, id=reading_id, label=label, unit=unit,
                                      inputs=inputs, serial=serial, hub_port=hub_port)
        if kind == "current_4_20":
            low, high = item.get("min_current", 4.0), item.get("max_current", 20.0)
            config["range"] = (low, high)
        elif kind in ("pressure_pa", "pressure_percent"):
            sensor = item.get("sensor")
            if sensor not in _PRESSURE_SENSORS:
                raise ValueError("Phidget 차압 센서는 1136, 1137, 1138 중 하나여야 합니다.")
            config["sensor"] = sensor
            if kind == "pressure_percent":
                config["range"] = (item.get("min_pressure", 0.0), item.get("max_pressure", 2000.0))
        elif kind == "diedrich_gas":
            gas_pressure = item.get("gas_pressure")
            if gas_pressure not in _DIEDRICH_GAS:
                raise ValueError("Phidget Diedrich 가스: gas_pressure는 WC6, WC7, WC11, VOLTAGE_DIVIDER 중 하나여야 합니다.")
            config["gas_pressure"] = gas_pressure
        bounds = config.get("range")
        if bounds is not None and not (
            all(type(v) in (int, float) and math.isfinite(v) for v in bounds) and bounds[0] < bounds[1]
        ):
            raise ValueError(f"Phidget 아날로그 채널 {name}: 최소값은 최대값보다 작은 숫자여야 합니다.")
        configs.append(config)
    return configs


class PhidgetAdapter:
    """Phidget22 temperature channels, local (USB) or on one Phidget Network Server
    (e.g. a Wi-Fi VINT hub); BT is required and ET is optional."""

    _ATTACH_TIMEOUT_MS = 5000
    # Allow three worst-case 1s intervals before treating the SDK cache as stalled.
    _BRIDGE_STALE_SECONDS = 3.0
    # shortcut: callbacks arriving after 1s need reconnect; extend discovery if slow hubs require it.
    _DISCOVERY_SECONDS = 1.0
    # ponytail: unmeasured on a real hub; the server connects before channels attach. Raise if Wi-Fi hubs miss it.
    _REMOTE_DISCOVERY_SECONDS = 3.0

    def __init__(
        self,
        device_type: str = "TMP1101",
        channel_bt: int = 0,
        channel_et: int | None = 1,
        serial_number: int | None = None,
        **params: Any,
    ) -> None:
        host = params.get("server_host")
        host = host.strip() if isinstance(host, str) else host
        port = params.get("server_port")
        if host in (None, ""):
            host = None
        elif not isinstance(host, str) or len(host) > 253 or any(ch.isspace() for ch in host):
            raise ValueError("Phidget 네트워크 허브 주소가 올바르지 않습니다.")
        if port is None:
            port = 5661
        if type(port) is not int or not 0 < port <= 65535:
            raise ValueError("Phidget 네트워크 허브 포트는 1–65535 정수여야 합니다.")
        self._server: tuple[str, int] | None = None if host is None else (host, port)
        self._roles: dict[str, dict[str, Any]] = {}
        for role, channel in (("bt", channel_bt), ("et", channel_et)):
            if channel is None and role == "et":
                continue
            model = params.get(f"{role}_device_type", device_type)
            if model is None:
                model = device_type
            serial = params.get(f"{role}_serial_number", serial_number)
            hub_port = params.get(f"{role}_hub_port")
            tc = params.get(f"{role}_thermocouple_type", "K")
            rtd = params.get(f"{role}_rtd_type", "PT100_3850" if model == "1046" else "PT1000_3850")
            if model == "1046" and rtd is None:
                rtd = "PT100_3850"
            wire = params.get(f"{role}_rtd_wire_setup")
            if wire is None:
                wire = 4
            bridge_type = params.get(f"{role}_bridge_type", "divider")
            bridge_gain = params.get(f"{role}_bridge_gain", 1 if rtd == "PT1000_3850" or bridge_type == "wheatstone" else 8)
            bridge_polarity = params.get(f"{role}_bridge_polarity", "normal")
            data_interval = params.get(f"{role}_data_interval", 256)
            if not isinstance(model, str) or model not in _CHANNEL_MAX:
                raise ValueError(f"Phidget {role.upper()}: 지원하지 않는 모델입니다.")
            if type(channel) is not int or not 0 <= channel <= _CHANNEL_MAX[model]:
                raise ValueError(f"Phidget {role.upper()}: {model} 채널은 0–{_CHANNEL_MAX[model]} 정수여야 합니다.")
            if serial is not None and (type(serial) is not int or not 0 < serial <= 2147483647):
                raise ValueError(f"Phidget {role.upper()}: serial은 양의 정수여야 합니다.")
            if hub_port is not None and (type(hub_port) is not int or not 0 <= hub_port <= 5):
                raise ValueError(f"Phidget {role.upper()}: hub port는 0–5 정수여야 합니다.")
            if model in _USB_MODELS and hub_port is not None:
                raise ValueError(f"Phidget {role.upper()}: USB {model}에는 hub port를 지정하지 않습니다.")
            if not isinstance(tc, str) or tc not in {"K", "J", "E", "T"} or not isinstance(rtd, str) or rtd not in _RTD_TYPES:
                raise ValueError(f"Phidget {role.upper()}: 지원하지 않는 프로브 종류입니다.")
            if type(wire) is not int or wire not in (2, 3, 4):
                raise ValueError(f"Phidget {role.upper()}: RTD 배선은 2, 3, 4선이어야 합니다.")
            if model == "1046":
                if rtd not in ("PT100_3850", "PT1000_3850"):
                    raise ValueError(f"Phidget {role.upper()}: 1046은 PT100_3850, PT1000_3850만 지원합니다.")
                if not isinstance(bridge_type, str) or bridge_type not in ("divider", "wheatstone"):
                    raise ValueError(f"Phidget {role.upper()}: RTD 회로를 선택하세요.")
                if not isinstance(bridge_polarity, str) or bridge_polarity not in ("normal", "reversed"):
                    raise ValueError(f"Phidget {role.upper()}: bridge polarity는 normal 또는 reversed여야 합니다.")
                if type(bridge_gain) is not int or bridge_gain not in (1, 8, 16, 32, 64, 128):
                    raise ValueError(f"Phidget {role.upper()}: 지원하지 않는 bridge gain입니다.")
                if type(data_interval) is not int or not 1 <= data_interval <= 1000:
                    raise ValueError(f"Phidget {role.upper()}: data interval은 1–1000ms 정수여야 합니다.")
            self._roles[role] = dict(model=model, channel=channel, serial=serial, hub_port=hub_port,
                                     thermocouple_type=tc, rtd_type=rtd, rtd_wire_setup=wire,
                                     bridge_type=bridge_type, bridge_gain=bridge_gain,
                                     bridge_polarity=bridge_polarity, data_interval=data_interval)
        self._analog_configs = _parse_analog_channels(params.get("analog_channels"))
        self._addresses: dict[str, _Address] = {}
        self._sensor_bt: Any = None
        self._sensor_et: Any = None
        # Per analog config, one handle per input (None = could not be opened this session).
        self._analog: list[tuple[dict[str, Any], list[Any]]] = []
        self._connected = False
        self._session = 0
        self._state_lock = threading.Lock()
        self._cancel = threading.Event()
        self._diagnostic_events: deque = deque(maxlen=12)

    def _note_channel_event(self, sensor: Any, role: str, event: str, session: int) -> None:
        try:
            if getattr(sensor, "_fc_closing", False):
                return
            with self._state_lock:
                if session != self._session:
                    return
                link = "remote" if self._server is not None else "local"
                self._diagnostic_events.append((time.monotonic(), link, role, event))
        except Exception:
            pass

    def diagnostic_history(self) -> list[dict[str, Any]]:
        with self._state_lock:
            events = list(self._diagnostic_events)
        now = time.monotonic()
        return [{"age_ms": round(max(0, min(86400, now - at)) * 1000),
                 "link": link, "channel": role, "event": event}
                for at, link, role, event in events]

    @staticmethod
    def _address(sensor: Any) -> _Address:
        return (sensor.getDeviceID(), sensor.getDeviceSerialNumber(), sensor.getHubPort(), sensor.getChannel())

    def _discover(self, cancel: threading.Event) -> set[_Address]:
        from Phidget22.ChannelClass import ChannelClass  # type: ignore[import]
        from Phidget22.DeviceID import DeviceID  # type: ignore[import]
        from Phidget22.Devices.Manager import Manager  # type: ignore[import]

        addresses: set[_Address] = set()
        lock = threading.Lock()
        remote = self._server is not None

        def attached(_manager: Any, channel: Any) -> None:
            try:
                channel_class = channel.getChannelClass()
                if (channel_class == ChannelClass.PHIDCHCLASS_TEMPERATURESENSOR or
                    (channel_class == ChannelClass.PHIDCHCLASS_VOLTAGERATIOINPUT and
                     channel.getDeviceID() == DeviceID.PHIDID_1046)) and channel.getIsRemote() == remote:
                    with lock:
                        addresses.add(self._address(channel))
            except Exception:
                _log.warning("Phidget discovery channel unavailable", exc_info=True)

        def detached(_manager: Any, channel: Any) -> None:
            try:
                with lock:
                    addresses.discard(self._address(channel))
            except Exception:
                _log.warning("Phidget discovery detach unavailable", exc_info=True)

        manager = Manager()
        try:
            manager.setOnAttachHandler(attached)
            manager.setOnDetachHandler(detached)
            manager.open()
            # Manager emits existing channels asynchronously; collect before selecting.
            if cancel.wait(self._REMOTE_DISCOVERY_SECONDS if remote else self._DISCOVERY_SECONDS):
                raise ConnectionError("Phidget 연결 시도가 취소되었습니다.")
            with lock:
                return addresses.copy()
        finally:
            manager.close()

    def _resolve_addresses(self, available: set[_Address]) -> dict[str, _Address]:
        from Phidget22.DeviceID import DeviceID  # type: ignore[import]

        resolved = {}
        for role, config in self._roles.items():
            if role in self._addresses:
                resolved[role] = self._addresses[role]
                continue
            device_id = getattr(DeviceID, f"PHIDID_{config['model']}")
            matches = {address for address in available
                       if address[0] == device_id and address[3] == config["channel"]
                       and (config["serial"] is None or address[1] == config["serial"])
                       and (config["hub_port"] is None or address[2] == config["hub_port"])}
            if not matches:
                where = (f"네트워크 허브 {self._server[0]}:{self._server[1]}의 주소·Network Server 설정과 "
                         if self._server else "Control Panel에서 ")
                raise ConnectionError(f"Phidget {role.upper()} {config['model']} 채널을 찾을 수 없습니다. {where}모델·serial·hub port·채널을 확인하세요.")
            if len(matches) != 1:
                raise ConnectionError(f"Phidget {role.upper()}에 일치하는 장치가 여러 개입니다. serial과 hub port를 지정하세요.")
            resolved[role] = matches.pop()
        if resolved.get("bt") == resolved.get("et"):
            raise ValueError("Phidget BT와 ET는 서로 다른 센서 채널이어야 합니다.")
        return resolved

    def _configure_sensor(
        self, sensor: Any, role: str, address: _Address, addresses: dict[str, _Address] | None = None,
    ) -> None:
        from Phidget22.RTDType import RTDType  # type: ignore[import]
        from Phidget22.RTDWireSetup import RTDWireSetup  # type: ignore[import]
        from Phidget22.ThermocoupleType import ThermocoupleType  # type: ignore[import]

        if self._address(sensor) != address:
            raise ConnectionError(f"Phidget {role.upper()} 장치가 선택한 모델/주소와 다릅니다.")
        config = self._roles[role]
        if config["model"] == "1046":
            from Phidget22.BridgeGain import BridgeGain  # type: ignore[import]

            legacy = 100 <= sensor.getDeviceVersion() < 200
            if legacy:
                for other_role, other_address in (addresses or {}).items():
                    other = self._roles[other_role]
                    if (other_role != role and other["model"] == "1046" and other_address[1] == address[1]
                            and other["data_interval"] != config["data_interval"]):
                        raise ValueError(
                            f"Phidget 1046_0/0B (serial {address[1]}): BT와 ET가 측정 간격을 공유합니다. "
                            "BT와 ET의 측정 간격(ms)을 같게 설정한 뒤 다시 연결하세요."
                        )
            interval = max(config["data_interval"], sensor.getMinDataInterval())
            # Legacy firmware shares one board interval and rounds down to an 8ms step.
            if legacy:
                interval = max(8, interval // 8 * 8)
            sensor.setBridgeGain(getattr(BridgeGain, f"BRIDGE_GAIN_{config['bridge_gain']}"))
            sensor.setDataInterval(interval)
            sensor.setVoltageRatioChangeTrigger(0)
            sensor.setBridgeEnabled(True)
        elif config["model"] in ("1048", "1051", "TMP1100", "TMP1101"):
            sensor.setThermocoupleType(getattr(ThermocoupleType, f"THERMOCOUPLE_TYPE_{config['thermocouple_type']}"))
        else:
            sensor.setRTDType(getattr(RTDType, f"RTD_TYPE_{config['rtd_type']}"))
            sensor.setRTDWireSetup(getattr(RTDWireSetup, f"RTD_WIRE_SETUP_{config['rtd_wire_setup']}WIRE"))

    def _make_sensor(self, role: str, address: _Address, addresses: dict[str, _Address] | None = None) -> Any:
        from Phidget22.Devices.TemperatureSensor import TemperatureSensor  # type: ignore[import]
        from Phidget22.Devices.VoltageRatioInput import VoltageRatioInput  # type: ignore[import]

        bridge = self._roles[role]["model"] == "1046"
        sensor = VoltageRatioInput() if bridge else TemperatureSensor()
        try:
            sensor.setDeviceSerialNumber(address[1])
            if self._roles[role]["model"] not in _USB_MODELS:
                sensor.setHubPort(address[2])
            sensor.setChannel(address[3])
            remote = self._server is not None
            sensor.setIsLocal(not remote)
            sensor.setIsRemote(remote)
            if remote:
                sensor.setServerName(_SERVER_NAME)
            sensor._fc_closing = False
            session = self._session
            sensor._fc_configuration_error = None
            sensor._fc_sensor_error = None
            sensor._fc_initializing = True
            sensor._fc_sample_lock = threading.RLock()
            sensor._fc_last_sample_at = None
            sensor._fc_attached = False
            sensor._fc_configuring = False

            def attached(channel: Any) -> None:
                self._note_channel_event(channel, role, "attached", session)
                with channel._fc_sample_lock:
                    channel._fc_initializing = True
                    channel._fc_last_sample_at = None
                    channel._fc_sensor_error = None
                    channel._fc_attached = True
                    channel._fc_configuring = True
                try:
                    self._configure_sensor(channel, role, address, addresses)
                    with channel._fc_sample_lock:
                        channel._fc_configuration_error = None
                except Exception as exc:
                    with channel._fc_sample_lock:
                        channel._fc_configuration_error = exc
                finally:
                    with channel._fc_sample_lock:
                        channel._fc_configuring = False

            sensor.setOnAttachHandler(attached)
            if bridge:
                from Phidget22.ErrorEventCode import ErrorEventCode  # type: ignore[import]

                def error(channel: Any, code: int, description: str) -> None:
                    with channel._fc_sample_lock:
                        if code == ErrorEventCode.EEPHIDGET_OK or (
                            code == ErrorEventCode.EEPHIDGET_INVALIDSTATE and channel._fc_initializing
                        ):
                            return
                        channel._fc_last_sample_at = None
                        channel._fc_sensor_error = RuntimeError(f"Phidget 1046 ({code}): {description}")

                def changed(channel: Any, _ratio: float) -> None:
                    with channel._fc_sample_lock:
                        if not channel._fc_attached or channel._fc_configuring:
                            return
                        channel._fc_last_sample_at = time.monotonic()
                        channel._fc_sensor_error = None

                def detached(channel: Any) -> None:
                    self._note_channel_event(channel, role, "detached", session)
                    with channel._fc_sample_lock:
                        channel._fc_attached = False
                        channel._fc_last_sample_at = None
                        # Only a local USB detach is the sensor itself; a network detach may be the link.
                        channel._fc_sensor_error = (SensorDetached if not remote else ConnectionError)(
                            "Phidget 1046 센서가 분리되었습니다.")

                sensor.setOnErrorHandler(error)
                sensor.setOnVoltageRatioChangeHandler(changed)
                sensor.setOnDetachHandler(detached)
            else:
                try:
                    sensor.setOnDetachHandler(lambda channel: self._note_channel_event(channel, role, "detached", session))
                except Exception:
                    pass  # Optional diagnostics must not prevent a working channel opening.
            return sensor
        except BaseException:
            self._close_quietly(sensor)
            raise

    def _open_analog(self, config: dict[str, Any], index: int) -> Any:
        """Open one optional analog input without waiting for it.

        The SDK attaches (and reattaches) the channel when it appears; the attach handler sets the
        sensor type. Any failure leaves this input blank and never fails BT/ET.
        """
        from Phidget22.Devices.VoltageInput import VoltageInput  # type: ignore[import]
        from Phidget22.Devices.VoltageRatioInput import VoltageRatioInput  # type: ignore[import]

        kind = config["kind"]
        handle = None
        try:
            handle = VoltageInput() if kind == "current_4_20" else VoltageRatioInput()
            if config["serial"] is not None:
                handle.setDeviceSerialNumber(config["serial"])
            if config["hub_port"] is not None:
                handle.setHubPort(config["hub_port"])
                handle.setIsHubPortDevice(True)
            handle.setChannel(index)
            remote = self._server is not None
            handle.setIsLocal(not remote)
            handle.setIsRemote(remote)
            if remote:
                handle.setServerName(_SERVER_NAME)
            handle._fc_configuration_error = None

            def attached(channel: Any) -> None:
                try:
                    self._configure_analog(channel, config)
                    channel._fc_configuration_error = None
                except Exception as exc:
                    channel._fc_configuration_error = exc

            handle.setOnAttachHandler(attached)
            handle.open()
            return handle
        except Exception:
            _log.warning("Optional Phidget analog input %s ch%d unavailable", config["role"] or config["id"],
                         index, exc_info=True)
            self._close_quietly(handle)
            return None

    @staticmethod
    def _configure_analog(channel: Any, config: dict[str, Any]) -> None:
        kind = config["kind"]
        if kind == "current_4_20":
            from Phidget22.VoltageSensorType import VoltageSensorType  # type: ignore[import]

            channel.setSensorType(VoltageSensorType.SENSOR_TYPE_1132)
            channel.setSensorValueChangeTrigger(0)
        elif kind in ("pressure_pa", "pressure_percent"):
            from Phidget22.VoltageRatioSensorType import VoltageRatioSensorType  # type: ignore[import]

            channel.setSensorType(getattr(VoltageRatioSensorType, f"SENSOR_TYPE_{config['sensor']}"))
            channel.setSensorValueChangeTrigger(0)
        else:
            channel.setVoltageRatioChangeTrigger(0)

    @staticmethod
    def _analog_value(config: dict[str, Any], handles: list[Any]) -> float | None:
        """Convert one optional analog config; any missing input or SDK error is a blank value."""
        if any(handle is None for handle in handles):
            return None
        try:
            for handle in handles:
                if isinstance(handle._fc_configuration_error, Exception):
                    raise handle._fc_configuration_error
            kind = config["kind"]
            if kind == "diedrich_air":
                value = diedrich_air(float(handles[0].getVoltageRatio()), float(handles[1].getVoltageRatio()))
            elif kind == "diedrich_gas":
                value = diedrich_gas(float(handles[0].getVoltageRatio()), config["gas_pressure"])
            else:
                raw = float(handles[0].getSensorValue())
                if not math.isfinite(raw):
                    return None
                if kind == "current_4_20":
                    value = current_percent(raw, *config["range"])
                elif kind == "pressure_pa":
                    value = pressure_pa(raw)
                else:
                    value = pressure_percent(raw, *config["range"])
        except Exception as exc:
            _log.debug("Optional Phidget analog %s unavailable: %s", config["role"] or config["id"], exc)
            return None
        return value if value is None or math.isfinite(value) else None

    @staticmethod
    def _wait_for_temperature(sensor: Any, cancel: threading.Event, *, bridge: bool = False) -> None:
        from Phidget22.ErrorCode import ErrorCode  # type: ignore[import]

        # 1046_1 calibrates for approximately three seconds after opening.
        deadline = time.monotonic() + (5.0 if bridge else 1.0)
        get_value = (lambda: PhidgetAdapter._bridge_ratio(sensor)) if bridge else sensor.getTemperature
        retryable = (ErrorCode.EPHIDGET_UNKNOWNVAL, ErrorCode.EPHIDGET_INVALID) if bridge else (ErrorCode.EPHIDGET_UNKNOWNVAL,)
        while True:
            if cancel.is_set():
                raise ConnectionError("Phidget 연결 시도가 취소되었습니다.")
            try:
                if not bridge and isinstance(sensor._fc_configuration_error, Exception):
                    raise sensor._fc_configuration_error
                get_value()
                return
            except Exception as exc:
                # Attachment can precede the first conversion; other errors fail immediately.
                if (not isinstance(exc, _BridgeSampleUnavailable) and getattr(exc, "code", None) not in retryable) or time.monotonic() >= deadline:
                    raise
                cancel.wait(0.05)

    def _add_server(self) -> None:
        if self._server is None:
            return
        from Phidget22.Net import Net  # type: ignore[import]

        self._remove_server()  # a failed attempt may have left it registered
        Net.addServer(_SERVER_NAME, self._server[0], self._server[1], "", 0)

    def _remove_server(self) -> None:
        if self._server is None:
            return
        from Phidget22.Net import Net  # type: ignore[import]

        try:
            Net.removeServer(_SERVER_NAME)
        except Exception:
            pass  # not registered

    @staticmethod
    def _close_quietly(*sensors: Any) -> None:
        for sensor in sensors:
            if sensor is not None:
                try:
                    try:
                        sensor._fc_closing = True
                    except Exception:
                        pass
                    sensor.close()
                except Exception:
                    _log.exception("Phidget sensor close failed")

    async def connect(self) -> None:
        with self._state_lock:
            session = self._session
            cancel = self._cancel

        def open_sensors() -> None:
            sensors: dict[str, Any] = {}
            analog: list[tuple[dict[str, Any], list[Any]]] = []
            try:
                self._add_server()
                addresses = self._resolve_addresses(self._discover(cancel))
                for role, address in addresses.items():
                    if cancel.is_set():
                        raise ConnectionError("Phidget 연결 시도가 취소되었습니다.")
                    sensor = self._make_sensor(role, address, addresses)
                    sensors[role] = sensor
                    sensor.openWaitForAttachment(self._ATTACH_TIMEOUT_MS)
                    if self._roles[role]["model"] != "1046":
                        self._configure_sensor(sensor, role, address, addresses)
                    self._wait_for_temperature(sensor, cancel, bridge=self._roles[role]["model"] == "1046")
                    if self._roles[role]["model"] == "1046":
                        self._temperature(sensor, role)
                for config in self._analog_configs:
                    if cancel.is_set():
                        raise ConnectionError("Phidget 연결 시도가 취소되었습니다.")
                    analog.append((config, [self._open_analog(config, index) for index in config["inputs"]]))
                # Bind in the executor: a cancelled await may never resume (#208).
                with self._state_lock:
                    if session != self._session or cancel.is_set():
                        raise ConnectionError("Phidget 연결 시도가 취소되었습니다.")
                    self._sensor_bt = sensors["bt"]
                    self._sensor_et = sensors.get("et")
                    self._analog = analog
                    self._addresses = addresses
                    self._connected = True
            except BaseException:
                self._close_quietly(*sensors.values(), *(h for _, handles in analog for h in handles))
                with self._state_lock:
                    current = session == self._session
                # A stale attempt (#208) must not drop the registration a newer session uses.
                if current:
                    self._remove_server()
                raise

        try:
            await asyncio.get_running_loop().run_in_executor(None, open_sensors)
        except asyncio.CancelledError:
            await self.disconnect()
            raise

    async def disconnect(self) -> None:
        with self._state_lock:
            self._session += 1
            self._cancel.set()
            self._cancel = threading.Event()
            self._connected = False
            sensors = (self._sensor_bt, self._sensor_et, *(h for _, handles in self._analog for h in handles))
            self._sensor_bt = None
            self._sensor_et = None
            self._analog = []
        await asyncio.get_running_loop().run_in_executor(None, self._close_quietly, *sensors)
        await asyncio.get_running_loop().run_in_executor(None, self._remove_server)

    @staticmethod
    def _bridge_ratio(sensor: Any) -> float:
        with sensor._fc_sample_lock:
            for error in (sensor._fc_configuration_error, sensor._fc_sensor_error):
                if isinstance(error, Exception):
                    raise error
            arrived = sensor._fc_last_sample_at
            if arrived is None or time.monotonic() - arrived >= PhidgetAdapter._BRIDGE_STALE_SECONDS:
                raise _BridgeSampleUnavailable("Phidget 1046: 새 센서 측정값이 도착하지 않습니다.")
            # A change event can follow an overrange fault in the same packet; retain SDK validation.
            ratio = float(sensor.getVoltageRatio())
            sensor._fc_initializing = False
            return ratio

    def _temperature(self, sensor: Any, role: str) -> float:
        config = self._roles[role]
        if config["model"] != "1046":
            for attribute in ("_fc_configuration_error", "_fc_sensor_error"):
                error = getattr(sensor, attribute, None)
                if isinstance(error, Exception):
                    raise error
            return round(float(sensor.getTemperature()), 1)
        ratio = self._bridge_ratio(sensor)
        if config["rtd_type"] == "PT1000_3850" and config["bridge_type"] == "wheatstone":
            if config["bridge_polarity"] == "reversed":
                ratio = -ratio
            if not math.isfinite(ratio) or not -0.5 < ratio < 0.5:
                raise ValueError("Phidget 1046: PT1000 전압 비율이 유효하지 않습니다.")
            # Phidgets' three-1kΩ circuit: q = R/(1000+R) - 1/2 (V/V).
            resistance = 1000 * (1 + 2 * ratio) / (1 - 2 * ratio)
            return self._rtd_temperature(resistance, 1000.0)
        ratio = abs(ratio)
        if not math.isfinite(ratio) or not 0 < ratio < (0.5 if config["bridge_type"] == "wheatstone" else 1):
            raise ValueError("Phidget 1046: RTD 전압 비율이 유효하지 않습니다.")
        # 1kΩ PT100 circuits (as in Artisan's wiring), using Phidget22 V/V rather than legacy mV/V.
        resistance = (1000 * (1 - 2 * ratio) / (1 + 2 * ratio)
                      if config["bridge_type"] == "wheatstone" else 2000 * ratio / (1 - ratio))
        if config["rtd_type"] == "PT1000_3850":
            return self._rtd_temperature(resistance, 1000.0)
        return self._rtd_temperature(resistance, 100.0)

    @staticmethod
    def _rtd_temperature(resistance: float, r0: float) -> float:
        """IEC 60751 alpha 3850 for PT100 (r0=100) and PT1000 (r0=1000)."""
        name = "PT1000" if r0 == 1000.0 else "PT100"

        def cvd(temperature: float) -> float:
            # Callendar–Van Dusen, including the subzero term.
            return r0 * (1 + 3.9083e-3 * temperature - 5.775e-7 * temperature**2
                         - (4.183e-12 * (temperature - 100) * temperature**3 if temperature < 0 else 0))

        lower, upper = -200.0, 850.0
        # Allow floating-point roundoff when a valid endpoint passes through the bridge equation.
        tolerance = r0 * 1e-12
        if resistance < cvd(lower) - tolerance or resistance > cvd(upper) + tolerance:
            raise ValueError(f"Phidget 1046: {name} 온도가 -200–850°C 범위를 벗어났습니다.")
        for _ in range(40):
            middle = (lower + upper) / 2
            if cvd(middle) < resistance:
                lower = middle
            else:
                upper = middle
        return round((lower + upper) / 2, 1)

    async def read(self) -> Reading:
        bt_sensor, et_sensor, analog = self._sensor_bt, self._sensor_et, self._analog
        if bt_sensor is None:
            raise ConnectionError("Phidget 센서가 연결되지 않음")

        def read_temps() -> tuple[float, float, float, float | None, list[tuple[dict[str, Any], float | None]]]:
            if self._roles["bt"]["model"] == "1046":
                with bt_sensor._fc_sample_lock:
                    bt = self._temperature(bt_sensor, "bt")
                    timestamp = bt_sensor._fc_last_sample_at
            else:
                bt = self._temperature(bt_sensor, "bt")
                timestamp = time.monotonic()
            et_timestamp = None
            try:
                if et_sensor is None:
                    et = -1.0
                elif self._roles["et"]["model"] == "1046":
                    with et_sensor._fc_sample_lock:
                        et = self._temperature(et_sensor, "et")
                        et_timestamp = et_sensor._fc_last_sample_at
                else:
                    et = self._temperature(et_sensor, "et")
                    et_timestamp = time.monotonic()
            except Exception:
                et = -1.0
            # After BT: an optional input never delays or fails the temperatures.
            values = [(config, self._analog_value(config, handles)) for config, handles in analog]
            return bt, et, timestamp, et_timestamp, values

        bt, et, timestamp, et_timestamp, values = await asyncio.get_running_loop().run_in_executor(None, read_temps)
        if not analog:
            return Reading(bt=bt, et=et, heater=None, fan=None, drum=None, timestamp=timestamp, et_timestamp=et_timestamp)
        roles = {config["role"]: value for config, value in values if config["role"] is not None}
        extras: list[dict[str, str | float | None]] = [
            {"id": config["id"], "label": config["label"], "unit": config["unit"], "value": value}
            for config, value in values if config["role"] is None
        ]
        return Reading(bt=bt, et=et, heater=roles.get("heater"), fan=roles.get("fan"), drum=roles.get("drum"),
                       timestamp=timestamp, et_timestamp=et_timestamp, extra_readings=extras)

    async def control(self, heater: float | None = None, fan: float | None = None, drum: float | None = None) -> None:
        raise ControlUnavailable("이 머신은 제어 쓰기를 지원하지 않습니다.")

    @property
    def connected(self) -> bool:
        return self._connected
