"""Passive, bounded connection evidence. Native identifiers never enter context()."""
import asyncio
from collections import deque
import errno
import math
import os
from pathlib import Path
import threading
import time
from typing import Any

from hardware_diagnostics import exception_chain, failure_tags

# A cancelled enumeration may still be running in native code. Never stack scans behind it.
_SCAN_LOCK = threading.Lock()


def _port_key(value: str) -> str:
    return str(Path(value).resolve()) if value.startswith("/") else os.path.normcase(value)


def _scan_serial_ports(selected: str) -> tuple[float, str | None, list[tuple[str, tuple | None]]] | None:
    if not _SCAN_LOCK.acquire(blocking=False):
        return None
    try:
        from serial.tools import list_ports

        ports = []
        for port in list_ports.comports():
            identity = (port.vid, port.pid, port.serial_number, port.interface) if (
                port.vid is not None and port.pid is not None and port.serial_number
            ) else None
            ports.append((_port_key(port.device), identity))
        return time.monotonic(), _port_key(selected), ports
    except Exception:
        return time.monotonic(), None, []
    finally:
        _SCAN_LOCK.release()


def _ms(seconds: float) -> int:
    return round(max(0, min(86400, seconds)) * 1000)


def _usb_failure(exc: BaseException) -> str | None:
    import usb.core

    for cause in exception_chain(exc):
        if not isinstance(cause, usb.core.USBError):
            continue
        code, backend = cause.errno, cause.backend_error_code
        if code == errno.ENODEV or backend == -4:
            return "device_unavailable"
        if code in (errno.EACCES, errno.EPERM) or backend == -3:
            return "access_denied"
        if code == errno.EBUSY or backend == -6:
            return "busy"
        if code == errno.ETIMEDOUT or backend == -7:
            return "timeout"
        if code == errno.EPIPE or backend == -9:
            return "stalled"
        return "io_error"
    return None


class ConnectionEnvironment:
    def __init__(self, protocol: str = "", params: dict[str, Any] | None = None) -> None:
        params = params or {}
        self.protocol = protocol
        mode = str(params.get("mode", "ble" if protocol == "santoker_rx" else "tcp")).lower()
        remote = isinstance(params.get("server_host"), str) and bool(params["server_host"].strip())
        self.transport = (
            "virtual" if protocol == "virtual" else
            "mixed" if protocol == "phidget_modbus" else
            ("tcp" if remote else "usb") if protocol == "phidget" else
            "usb" if protocol in {"aillio_r1", "aillio_r2"} else
            ("serial" if mode == "serial" else "tcp") if protocol == "kaleido" else
            "tcp" if protocol in {"s7", "probat_ws"} else
            ("tcp" if mode == "tcp" else "ble") if protocol == "santoker_rx" else
            mode if protocol == "modbus" and mode in {"tcp", "udp"} else
            "serial" if protocol in {"modbus", "center301", "tc4"} else "unknown"
        )
        serial_transport = self.transport == "serial" or (self.transport == "mixed" and mode in {"rtu", "ascii"})
        self._selected = params.get("comport") if serial_transport and isinstance(params.get("comport"), str) else None
        self._scan_pending = False
        self._identity: tuple | None = None
        self._identity_ambiguous = False
        self._port_state = "not_observed"
        self._port_location: str | None = None
        self._scan_at: float | None = None
        self._serial_history: deque = deque(maxlen=12)
        self._io_history: deque = deque(maxlen=20)
        self._usb_history: deque = deque(maxlen=12)
        self._last_usb_failure: str | None = None
        self._clock_history: deque = deque(maxlen=8)
        self._clock = (time.monotonic(), time.time())

    def observe_ports(self, sampled_at: float, selected: str | None, ports: list[tuple[str, tuple | None]]) -> None:
        self._scan_at = sampled_at
        if selected is None:
            if self._port_state != "enumeration_failed":
                self._serial_history.append((sampled_at, "enumeration_failed"))
            self._port_state = "enumeration_failed"
            return
        target = next((identity for path, identity in ports if path == selected), None)
        present = any(path == selected for path, _ in ports)
        if self._identity is None and present:
            self._identity = target
        matches = [path for path, identity in ports if self._identity is not None and identity == self._identity]
        if len(matches) > 1 and not self._identity_ambiguous:
            self._identity_ambiguous = True
            self._serial_history.append((sampled_at, "identity_ambiguous"))
        if present and (self._identity is None or target == self._identity):
            state, location = "selected_present", selected
        elif self._identity_ambiguous and matches:
            state, location = "identity_ambiguous", None
        elif len(matches) == 1:
            state, location = "port_changed", matches[0]
        else:
            state, location = "selected_device_changed" if present else "selected_missing", None
        if state != self._port_state or location != self._port_location:
            self._serial_history.append((self._scan_at, state))
        self._port_state, self._port_location = state, location

    def observe_clock(self) -> None:
        now, wall = time.monotonic(), time.time()
        monotonic_delta, wall_delta = now - self._clock[0], wall - self._clock[1]
        self._clock = now, wall
        # Neither event proves OS sleep: scheduling stalls and clock corrections also cause gaps.
        if monotonic_delta >= 5:
            self._clock_history.append((now, "scheduler_gap", _ms(monotonic_delta)))
        if abs(wall_delta - monotonic_delta) >= 5:
            self._clock_history.append((now, "wall_clock_divergence", _ms(abs(wall_delta - monotonic_delta))))

    async def _monitor_serial(self) -> None:
        while True:
            self._scan_pending = True
            try:
                result = await asyncio.to_thread(_scan_serial_ports, self._selected)
                if result is not None:
                    self.observe_ports(*result)
            except Exception:
                pass
            finally:
                self._scan_pending = False
            await asyncio.sleep(2)

    async def monitor(self) -> None:
        serial = asyncio.create_task(self._monitor_serial()) if self._selected else None
        try:
            while True:
                try:
                    self.observe_clock()
                except Exception:
                    pass
                await asyncio.sleep(2)
        finally:
            if serial is not None:
                serial.cancel()
                await asyncio.gather(serial, return_exceptions=True)

    def note_io(self, operation: str, seconds: float, exc: BaseException | None = None) -> None:
        try:
            if operation not in {"read", "connect"} or not math.isfinite(seconds):
                return
            outcome = failure_tags(exc, operation)["failure_reason"] if exc is not None else "success"
            self._io_history.append((time.monotonic(), operation, _ms(seconds), outcome))
            if exc is not None and self.protocol in {"aillio_r1", "aillio_r2"}:
                reason = _usb_failure(exc)
                if reason is not None and self._last_usb_failure != reason:
                    self._usb_history.append((time.monotonic(), reason))
                self._last_usb_failure = reason
            elif exc is None:
                self._last_usb_failure = None
        except Exception:
            pass

    def context(self, adapter: Any = None) -> dict[str, Any]:
        try:
            self.observe_clock()
            now = time.monotonic()
            facts: dict[str, Any] = {
                "transport": self.transport,
                "adapter_io": [{"age_ms": _ms(now - at), "operation": op, "duration_ms": ms, "outcome": outcome}
                               for at, op, ms, outcome in self._io_history],
                "clock_gaps": [{"age_ms": _ms(now - at), "event": event, "duration_ms": ms}
                               for at, event, ms in self._clock_history],
            }
            if self._selected:
                facts["serial_presence"] = self._port_state
                facts["serial_scan_pending"] = self._scan_pending
                facts["serial_identity_ambiguous"] = self._identity_ambiguous
                facts["serial_sample_age_ms"] = None if self._scan_at is None else _ms(now - self._scan_at)
                facts["serial_history"] = [{"age_ms": _ms(now - at), "event": event} for at, event in self._serial_history]
            if self._usb_history:
                facts["usb_failures"] = [{"age_ms": _ms(now - at), "reason": reason} for at, reason in self._usb_history]
            if self.protocol in {"phidget", "phidget_modbus"} and callable(getattr(adapter, "diagnostic_history", None)):
                facts["phidget_channels"] = adapter.diagnostic_history()
            return facts
        except Exception:
            return {}
