"""Read-only Bullet R1 / R1 IBTS USB telemetry.

Protocol reference: Artisan artisanlib/aillio_r1.py and comm.py R1_DTBT / R1_BTIBTS.
USB 0483:5741 (rev3 0483:a27e), configuration 1, interface 1, OUT 0x03, IN 0x81.
The roaster answers each request; nothing is streamed.
  open:   30 02 → 32 bytes, 89 01 → 36 bytes (serial / roast count, discarded)
  sample: 30 01 → 64 bytes, 30 03 → 64 bytes
In the first sample packet, byte 41 == 10 marks a temperature frame; off-roast the
roaster mixes in another message about every 15 s, which is skipped.
  bytes 0:4  float32 LE  bean probe  (BT on the R1, shown as ET on the R1 IBTS)
  bytes 8:12 float32 LE  drum temp   (ET on the R1) or IBTS (BT on the R1 IBTS)

  bytes 4:8   float32 LE  bean probe rate of rise, °C/min
  bytes 16:20 float32 LE  exhaust temperature
  bytes 26-28 u8          fan (F1-F12), heater (P0-P9), drum (D1-D9) level
  bytes 44:46 int16 LE    fan RPM
  bytes 48:50 int16 LE    mains voltage
Levels are reported ×10, the scale Artisan charts them on (P7 → 70); they are steps,
not percent, so their unit is left unspecified.

Only those four 2-byte requests are ever written. `30 01 00 00` is the PRS button and
would advance the roaster state, so request bytes are never padded or extended.
Replies carry no request id, so one that arrives after its timeout would shift every
later reply. Leftovers are discarded on open and before the read after a failed one.
The state byte (29) and the undocumented PCB/IR/coil-fan fields are not reported.
Hardware validation is still required. Windows needs Aillio's WinUSB driver
(installed through RoasTime).
"""

import asyncio
import logging
import math
import struct
import threading
import time
from typing import Any

from adapters.base import DeviceNotFound, Reading
from control_guard import ControlUnavailable

_log = logging.getLogger(__name__)
_VID = 0x0483
_PIDS = (0x5741, 0xA27E)
_INTERFACE = 1
_CONFIGURATION = 1
_ENDPOINT_OUT = 0x03
_ENDPOINT_IN = 0x81
_INFO = ((b"\x30\x02", 32), (b"\x89\x01", 36))
_STATUS = (b"\x30\x01", b"\x30\x03")
_FRAME_SIZE = 64
_VALID_MARK = 10
_IO_TIMEOUT_MS = 500
_DRAIN_TIMEOUT_MS = 50
_DRAIN_READS = 8  # Bound only; a few failed reads leave at most a few replies.
_ATTEMPTS = 3  # One off-roast message can precede a temperature frame.


def _extra(reading_id: str, label: str, unit: str, value: float, low: float, high: float) -> dict[str, Any]:
    ok = math.isfinite(value) and low <= value <= high
    return {"id": reading_id, "label": label, "unit": unit, "value": round(value, 1) if ok else None}


def parse_status_frame(frame: bytes, ibts: bool) -> Reading:
    """First 64-byte status packet → Reading. Non-temperature frames raise ValueError."""
    if len(frame) != _FRAME_SIZE or frame[41] != _VALID_MARK:
        raise ValueError("Aillio R1: not a temperature frame")
    probe = struct.unpack_from("<f", frame, 0)[0]
    drum_temp = struct.unpack_from("<f", frame, 8)[0]
    if not all(math.isfinite(value) and -50 <= value <= 1000 for value in (probe, drum_temp)):
        raise ValueError("Aillio R1: invalid temperature value")
    bt, et = (drum_temp, probe) if ibts else (probe, drum_temp)
    fan, heater, drum = frame[26], frame[27], frame[28]
    return Reading(
        bt=round(bt, 1),
        et=round(et, 1),
        heater=heater * 10.0,
        fan=fan * 10.0,
        drum=drum * 10.0,
        timestamp=time.monotonic(),
        extra_readings=[
            _extra("exhaust", "Exhaust", "°C", struct.unpack_from("<f", frame, 16)[0], -50, 1000),
            _extra("probe_ror", "Probe RoR", "°C/min", struct.unpack_from("<f", frame, 4)[0], -500, 500),
            _extra("fan_rpm", "Fan RPM", "RPM", struct.unpack_from("<h", frame, 44)[0], 0, 30000),
            _extra("voltage", "Voltage", "V", struct.unpack_from("<h", frame, 48)[0], 0, 300),
        ],
    )


class AillioR1Adapter:
    def __init__(self, ibts: bool = False, **_: Any) -> None:
        self._ibts = bool(ibts)
        self._device: Any = None
        self._claimed = False
        self._detached = False
        self._last_read_failed = False
        # A timed-out read keeps its thread; reconnect must not touch the device with it.
        self._io_lock = threading.Lock()

    def _request(self, command: bytes, length: int) -> bytes:
        self._device.write(_ENDPOINT_OUT, command, _IO_TIMEOUT_MS)
        return bytes(self._device.read(_ENDPOINT_IN, length, _IO_TIMEOUT_MS))

    def _discard_leftovers(self) -> None:
        import usb.core

        for _ in range(_DRAIN_READS):
            try:
                self._device.read(_ENDPOINT_IN, _FRAME_SIZE, _DRAIN_TIMEOUT_MS)
            except usb.core.USBError:
                return  # Nothing left, or a real fault that the next request reports.

    def _sample(self) -> Reading:
        if self._device is None:
            raise ConnectionError("Aillio R1: USB is not connected")
        for _ in range(_ATTEMPTS):
            frame = self._request(_STATUS[0], _FRAME_SIZE)
            self._request(_STATUS[1], _FRAME_SIZE)  # Second half carries no temperature.
            try:
                return parse_status_frame(frame, self._ibts)
            except ValueError:
                continue
        raise ConnectionError("Aillio R1: no temperature frame received")

    def _exchange(self) -> Reading:
        import usb.core

        with self._io_lock:
            try:
                if self._last_read_failed and self._device is not None:
                    self._discard_leftovers()
                self._last_read_failed = True
                reading = self._sample()
                self._last_read_failed = False
                return reading
            except usb.core.USBError as exc:
                raise ConnectionError("Aillio R1: USB 응답 없음. 케이블과 전원을 확인하세요.") from exc

    def _close_locked(self) -> None:
        import usb.util

        device, self._device = self._device, None
        if device is None:
            return
        try:
            if self._claimed:
                usb.util.release_interface(device, _INTERFACE)
        except Exception:
            _log.debug("Aillio R1: interface release failed", exc_info=True)
        finally:
            self._claimed = False
            if self._detached:
                try:
                    device.attach_kernel_driver(_INTERFACE)
                except Exception:
                    _log.debug("Aillio R1: kernel driver restore failed", exc_info=True)
            self._detached = False
            try:
                usb.util.dispose_resources(device)
            except Exception:
                _log.debug("Aillio R1: USB resource disposal failed", exc_info=True)

    def _find(self) -> Any:
        import libusb_package
        import usb.core

        backend = libusb_package.get_libusb1_backend()
        if backend is None:
            raise ConnectionError("Aillio R1: bundled libusb backend is unavailable")
        devices = [
            device
            for pid in _PIDS
            for device in usb.core.find(find_all=True, idVendor=_VID, idProduct=pid, backend=backend)
        ]
        if not devices:
            raise DeviceNotFound("Aillio R1 not found. Connect USB and close RoasTime and other roast software.")
        if len(devices) > 1:
            raise ConnectionError("Multiple Aillio R1 devices found. Connect only the roaster you want to log.")
        return devices[0]

    def _open(self) -> None:
        import usb.core
        import usb.util

        with self._io_lock:
            self._close_locked()
            device = self._device = self._find()
            try:
                try:
                    if device.is_kernel_driver_active(_INTERFACE):
                        device.detach_kernel_driver(_INTERFACE)
                        self._detached = True
                except (NotImplementedError, usb.core.USBError):
                    # Artisan also continues here; claim_interface decides.
                    _log.debug("Aillio R1: kernel driver detach skipped", exc_info=True)
                try:
                    configuration = device.get_active_configuration()
                except usb.core.USBError:
                    configuration = None
                if configuration is None or configuration.bConfigurationValue != _CONFIGURATION:
                    device.set_configuration(_CONFIGURATION)
                usb.util.claim_interface(device, _INTERFACE)
                self._claimed = True
                self._discard_leftovers()
                self._last_read_failed = False
                for command, length in _INFO:
                    self._request(command, length)
                # A real temperature frame, rather than enumeration, confirms the link.
                self._sample()
            except usb.core.USBError as exc:
                self._close_locked()
                raise ConnectionError(
                    "Aillio R1: USB를 열 수 없습니다. RoasTime 등 다른 로스팅 프로그램을 닫고 다시 연결하세요."
                ) from exc
            except BaseException:
                self._close_locked()
                raise

    async def connect(self) -> None:
        try:
            await asyncio.to_thread(self._open)
        except BaseException:
            # A cancelled connect leaves _open running; release what it claimed.
            await self.disconnect()
            raise

    async def disconnect(self) -> None:
        def close() -> None:
            with self._io_lock:
                self._close_locked()

        await asyncio.to_thread(close)

    async def read(self) -> Reading:
        return await asyncio.to_thread(self._exchange)

    async def control(self, heater: float | None = None, fan: float | None = None, drum: float | None = None) -> None:
        raise ControlUnavailable("이 머신은 제어 쓰기를 지원하지 않습니다.")

    @property
    def connected(self) -> bool:
        return self._device is not None
