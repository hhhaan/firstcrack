"""Fake Aillio, HB-Roaster and Loring hardware behind the real adapters.

The virtual machine gives BT/ET from its recorded curve. These fakes encode them as the
packets or serial lines the roaster would send, and the real adapter decodes them, so
channel order and scale use the shipped decoding. Other channels use plausible
stand-in values or the simulated batch clock. The byte layouts come from the adapters' own notes; this does
not show that real hardware answers the same way.
"""

import asyncio
import struct
from dataclasses import replace
from collections.abc import Callable
from types import SimpleNamespace
from typing import Any

from adapters.aillio_r1 import AillioR1Adapter
from adapters.aillio_r2 import AillioR2Adapter
from adapters.base import Reading
from adapters.modbus import ModbusAdapter
from adapters.tc4 import TC4Adapter

Sample = Callable[[], tuple[float, float]]  # → (BT, ET) °C

_FAN, _HEATER, _DRUM = 3, 7, 5  # F3, P7, D5


class _R1Usb:
    """Answers the two status requests. Any other request is a bug in the adapter."""

    def __init__(self, sample: Sample, ibts: bool) -> None:
        self._sample = sample
        self._ibts = ibts
        self._reply = b""

    def write(self, _endpoint: int, data: bytes, _timeout: int) -> None:
        if data == b"\x30\x01":
            self._reply = self._status()
        elif data == b"\x30\x03":
            self._reply = bytes(64)
        else:
            raise ValueError(f"Virtual R1: unexpected request {data.hex()}")

    def read(self, _endpoint: int, _length: int, _timeout: int) -> bytes:
        return self._reply

    def _status(self) -> bytes:
        bt, et = self._sample()
        probe, drum_temp = (et, bt) if self._ibts else (bt, et)
        frame = bytearray(64)
        # Bean probe, probe RoR, drum temperature (IBTS on the R1 IBTS).
        struct.pack_into("<fff", frame, 0, probe, 8.0, drum_temp)
        struct.pack_into("<f", frame, 16, 160.0)  # Exhaust.
        frame[26:29] = bytes((_FAN, _HEATER, _DRUM))
        frame[41] = 10  # Temperature frame mark.
        struct.pack_into("<h", frame, 44, 2400)  # Fan RPM.
        struct.pack_into("<h", frame, 48, 230)  # Mains voltage.
        return bytes(frame)


class _VirtualR1(AillioR1Adapter):
    def __init__(self, sample: Sample, ibts: bool = False, **_: Any) -> None:
        super().__init__(ibts=ibts)
        self._usb = _R1Usb(sample, ibts)

    def _open(self) -> None:
        self._device = self._usb

    def _close_locked(self) -> None:
        self._device = None


class _R2Usb:
    """Streams A1, A2, A0 in turn, without being asked."""

    def __init__(self, sample: Sample) -> None:
        self._sample = sample
        self._turn = 0

    def read(self, _size: int, timeout: int) -> bytes:
        packet = (self._fans, self._power, self._temperatures)[self._turn]()
        self._turn = (self._turn + 1) % 3
        return packet

    def _fans(self) -> bytes:
        frame = bytearray(64)
        frame[0] = 0xA1
        struct.pack_into("<H", frame, 48, 60)  # Drum RPM.
        return bytes(frame)

    def _power(self) -> bytes:
        frame = bytearray(64)
        frame[0] = 0xA2
        struct.pack_into("<HH", frame, 4, 1300, 6000)  # Setpoint W, line frequency ×100.
        struct.pack_into("<H", frame, 22, 12800)  # Active power ×10.
        struct.pack_into("<HH", frame, 28, 2300, 5600)  # Voltage ×10, current ×1000.
        return bytes(frame)

    def _temperatures(self) -> bytes:
        bt, et = self._sample()
        frame = bytearray(64)
        frame[0] = 0xA0
        # IBTS, IBTS RoR, IBTS ambient, bean probe, probe RoR, energy, air pressure difference.
        struct.pack_into("<7f", frame, 4, bt, 8.0, 35.0, bt - 5, 7.5, 0.4, 12.0)
        # Fan RPM, then inlet air, hot air, exhaust (ET), atmospheric pressure, humidity and its sensor temp ×10.
        struct.pack_into("<H6H", frame, 32, 2400, 280, 2600, round(et * 10), 10130, 450, 270)
        frame[50], frame[51], frame[53] = _HEATER, _FAN, _DRUM
        return bytes(frame)


class _VirtualR2(AillioR2Adapter):
    """Reads one packet group per poll instead of draining a stream on a thread."""

    def __init__(self, sample: Sample, **_: Any) -> None:
        super().__init__()
        self._usb = _R2Usb(sample)

    def _open(self) -> None:
        self._device = self._endpoint = self._usb

    def _close_locked(self) -> None:
        self._device = self._endpoint = None

    async def read(self) -> Reading:
        return await asyncio.to_thread(self._read_packet)


class _HbBoard:
    """TC4 serial port: answers CHAN, READ, and UNITS lines."""

    def __init__(self, sample: Sample, bt_channel: int, et_channel: int) -> None:
        self._sample = sample
        self._bt_channel = str(bt_channel)
        self._et_channel = str(et_channel)
        self._channels = ""
        self._reply = b""

    def reset_input_buffer(self) -> None:
        self._reply = b""

    def flush(self) -> None: ...

    def close(self) -> None: ...

    def write(self, data: bytes) -> None:
        command, _, value = data.decode().strip().partition(";")
        if command == "CHAN":
            self._channels = value.replace("0", "")
            self._reply = f"# Active channels set to {value}\r\n".encode()
        elif command == "READ":
            self._reply = (",".join(f"{v:.1f}" for v in self._temperatures()) + "\r\n").encode()
        elif command == "UNITS":
            self._reply = f"# Changed units to {value}\r\n".encode()
        else:
            raise ValueError(f"Virtual HB-Roaster: unexpected command {data!r}")

    def readline(self) -> bytes:
        reply, self._reply = self._reply, b""
        return reply

    def _temperatures(self) -> list[float]:
        bt, et = self._sample()
        # The channels that are neither BT nor ET sit at a fixed offset from ET.
        by_channel = {channel: et + 5.0 * int(channel) for channel in "1234"}
        by_channel |= {self._bt_channel: bt, self._et_channel: et}
        return [25.0, *(by_channel[channel] for channel in self._channels)]


class _VirtualTC4(TC4Adapter):
    """The in-memory board needs neither hardware waits nor worker threads."""

    def __init__(self, sample: Sample, **params: Any) -> None:
        super().__init__(**params)
        self._board = _HbBoard(sample, params["bt_channel"], params["et_channel"])

    def _open(self) -> None:
        self._port = self._board

    def _ask(self, port: Any, command: bytes) -> str:
        port.write(command)
        return port.readline().decode().strip()

    async def connect(self) -> None:
        self._open()

    async def disconnect(self) -> None:
        self._close_locked()

    async def read(self) -> Reading:
        return self._exchange()


class _LoringPlc:
    """Read-only Smart Roast holding registers and its roast-active discrete input."""

    def __init__(self, sample: Sample, auto_status: Callable[[], bool]) -> None:
        self._sample = sample
        self._auto_status = auto_status
        self.connected = False

    async def read_holding_registers(self, address: int, *, count: int, device_id: int) -> Any:
        if not self.connected or device_id != 1:
            raise ConnectionError("Virtual Loring PLC is not connected at unit 1")
        bt, et = self._sample()
        registers: dict[int, int] = {}
        # Smart Roast sends Fahrenheit ×10 as 32-bit BCD, low word first.
        for register, celsius in ((768, bt), (770, et + 20), (772, et - 15), (774, et)):
            bcd = int(str(round((celsius * 9 / 5 + 32) * 10)), 16)
            registers[register], registers[register + 1] = bcd & 0xFFFF, bcd >> 16
        registers[778] = 0x60  # Burner feedback: 16-bit BCD, 60 percent.
        return SimpleNamespace(registers=[registers.get(r, 0) for r in range(address, address + count)], isError=lambda: False)

    async def read_discrete_inputs(self, address: int, *, count: int, device_id: int) -> Any:
        if not self.connected or (address, count, device_id) != (284, 1, 1):
            raise ConnectionError("Virtual Loring PLC only has discrete input 284 at unit 1")
        return SimpleNamespace(bits=[self._auto_status()], isError=lambda: False)


class _VirtualLoring(ModbusAdapter):
    """Keep the production Modbus decoder and block plan; replace only its transport."""

    def __init__(self, sample: Sample, auto_status: Callable[[], bool], **params: Any) -> None:
        super().__init__(**params)
        self._plc = _LoringPlc(sample, auto_status)

    async def connect(self) -> None:
        self._client = self._plc
        self._plc.connected = True
        self._extra_cursor = 0
        self._extra_failures = {}
        self._plan_blocks()

    async def disconnect(self) -> None:
        self._plc.connected = False
        self._client = None

    async def read(self) -> Reading:
        reading = await super().read()
        return replace(reading, extra_readings=[
            {**item, "value": round(item["value"], 1)}
            if item["id"] in {"inlet", "stack"} and item["value"] is not None else item
            for item in reading.extra_readings
        ])


_DEVICES: dict[str, Callable[..., Any]] = {
    "aillio_r1": _VirtualR1,
    "aillio_r2": _VirtualR2,
    "tc4": _VirtualTC4,
    "modbus": _VirtualLoring,
}


def make_virtual_device(protocol: str, sample: Sample, params: dict[str, Any]) -> Any:
    return _DEVICES[protocol](sample, **params)
