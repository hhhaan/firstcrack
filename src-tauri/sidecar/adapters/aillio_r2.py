"""Read-only Bullet R2/R2 Pro USB telemetry.

Protocol reference: Artisan artisanlib/aillio_r2.py (0483:a4cd, interface 1).
The roaster streams 64-byte packets without a command handshake. A0 contains
IBTS bean temperature at byte 4 (float32 LE) and exhaust air at byte 38 (u16 /10).
No roast-control commands are sent. Requires USB for RoasTime mode; close other
roast software before connecting. Hardware validation is still required.
"""

import asyncio
import logging
import math
import struct
import threading
import time
from typing import Any

from adapters.base import Reading
from control_guard import ControlUnavailable

_log = logging.getLogger(__name__)
_VID = 0x0483
_PID = 0xA4CD
_INTERFACE = 1
_FRAME_SIZE = 64
_READ_BUDGET = 1.5  # Below the manager's 3 s timeout, including non-temperature packets.
_MAX_SAMPLE_AGE = 2.0


def parse_temperature_frame(frame: bytes) -> tuple[float, float]:
    if len(frame) != _FRAME_SIZE or frame[0] != 0xA0:
        raise ValueError("Aillio R2: invalid temperature packet")
    bt = struct.unpack_from("<f", frame, 4)[0]
    et = struct.unpack_from("<H", frame, 38)[0] / 10.0
    if not math.isfinite(bt) or not -50 <= bt <= 1000 or not 0 <= et <= 1000:
        raise ValueError("Aillio R2: invalid temperature value")
    return round(bt, 1), et


class AillioR2Adapter:
    def __init__(self, **_: Any) -> None:
        self._device: Any = None
        self._endpoint: Any = None
        self._claimed = False
        self._detached = False
        self._latest: Reading | None = None
        self._error: Exception | None = None
        self._worker: threading.Thread | None = None
        self._stop = threading.Event()
        self._state_lock = threading.Lock()
        # asyncio cancellation cannot stop native USB I/O; join before cleanup/reconnect.
        self._io_lock = threading.Lock()

    def _close_locked(self) -> None:
        import usb.util

        device, self._device = self._device, None
        self._endpoint = None
        if device is None:
            return
        try:
            if self._claimed:
                usb.util.release_interface(device, _INTERFACE)
        except Exception:
            _log.debug("Aillio R2: interface release failed", exc_info=True)
        finally:
            self._claimed = False
            if self._detached:
                try:
                    device.attach_kernel_driver(_INTERFACE)
                except Exception:
                    _log.debug("Aillio R2: kernel driver restore failed", exc_info=True)
            self._detached = False
            try:
                usb.util.dispose_resources(device)
            except Exception:
                _log.debug("Aillio R2: USB resource disposal failed", exc_info=True)

    def _disconnect_locked(self) -> None:
        self._stop.set()
        if self._worker is not None:
            self._worker.join(_READ_BUDGET + 0.5)
            if self._worker.is_alive():
                raise TimeoutError("Aillio R2: USB reader has not stopped")
            self._worker = None
        self._close_locked()
        with self._state_lock:
            self._latest = None
            self._error = None

    def _receive(self) -> None:
        # Drain the unsolicited stream even when the UI is not polling.
        while not self._stop.is_set():
            try:
                reading = self._read_packet()
            except Exception as exc:
                if not self._stop.is_set():
                    with self._state_lock:
                        self._error = exc
                return
            with self._state_lock:
                self._latest = reading

    def _read_packet(self) -> Reading:
        if self._endpoint is None:
            raise ConnectionError("Aillio R2: USB is not connected")
        deadline = time.monotonic() + _READ_BUDGET
        while (remaining := deadline - time.monotonic()) > 0:
            frame = bytes(self._endpoint.read(_FRAME_SIZE, timeout=max(1, int(remaining * 1000))))
            if len(frame) != _FRAME_SIZE:
                raise ValueError("Aillio R2: incomplete USB packet")
            if frame[0] != 0xA0:
                continue
            bt, et = parse_temperature_frame(frame)
            return Reading(bt=bt, et=et, heater=None, fan=None, drum=None, timestamp=time.monotonic())
        raise TimeoutError("Aillio R2: no temperature packet received")

    def _open(self) -> None:
        import libusb_package
        import usb.core
        import usb.util

        with self._io_lock:
            self._disconnect_locked()
            self._stop.clear()
            backend = libusb_package.get_libusb1_backend()
            if backend is None:
                raise ConnectionError("Aillio R2: bundled libusb backend is unavailable")
            devices = list(usb.core.find(find_all=True, idVendor=_VID, idProduct=_PID, backend=backend))
            if not devices:
                raise ConnectionError("Aillio R2 not found. Connect USB in USB for RoasTime mode and close other roast software.")
            if len(devices) > 1:
                raise ConnectionError("Multiple Aillio R2 devices found. Connect only the roaster you want to log.")
            self._device = devices[0]
            try:
                device = self._device
                try:
                    if device.is_kernel_driver_active(_INTERFACE):
                        device.detach_kernel_driver(_INTERFACE)
                        self._detached = True
                except NotImplementedError:
                    pass  # libusb does not expose kernel-driver operations on every OS.
                try:
                    configuration = device.get_active_configuration()
                except usb.core.USBError:
                    configuration = None
                if configuration is None or configuration.bConfigurationValue != 1:
                    device.set_configuration(1)
                    configuration = device.get_active_configuration()
                interface = configuration[(_INTERFACE, 0)]
                usb.util.claim_interface(device, _INTERFACE)
                self._claimed = True
                self._endpoint = next((endpoint for endpoint in interface
                    if usb.util.endpoint_direction(endpoint.bEndpointAddress) == usb.util.ENDPOINT_IN), None)
                if self._endpoint is None:
                    raise ConnectionError("Aillio R2: input endpoint not found")
                # A real temperature packet, rather than enumeration, confirms the link.
                reading = self._read_packet()
                with self._state_lock:
                    self._latest = reading
                self._worker = threading.Thread(target=self._receive, name="aillio-r2-usb", daemon=True)
                self._worker.start()
            except BaseException:
                self._close_locked()
                raise

    async def connect(self) -> None:
        try:
            await asyncio.to_thread(self._open)
        except BaseException:
            await self.disconnect()
            raise

    async def disconnect(self) -> None:
        def close() -> None:
            with self._io_lock:
                self._disconnect_locked()

        await asyncio.to_thread(close)

    async def read(self) -> Reading:
        with self._state_lock:
            if self._error is not None:
                raise ConnectionError("Aillio R2: USB telemetry stopped") from self._error
            reading = self._latest
        if reading is None or time.monotonic() - reading.timestamp > _MAX_SAMPLE_AGE:
            raise ConnectionError("Aillio R2: no fresh temperature packet")
        return reading

    async def control(self, heater: float | None = None, fan: float | None = None, drum: float | None = None) -> None:
        raise ControlUnavailable("이 머신은 제어 쓰기를 지원하지 않습니다.")

    @property
    def connected(self) -> bool:
        with self._state_lock:
            return self._device is not None and self._endpoint is not None and self._error is None
