"""Read-only Arduino TC4 serial protocol (HB-Roaster Standard / Model S).

Protocol reference: Artisan comm.py ARDUINOTC4temperature called with a fixed channel
string (HB_BTET "1300", ARC_BTET "3400"), and Machines/HB/{Standard,Model_S}.aset.
ASCII lines over serial, 8N1:
  CHAN;<4 digits>\\n → empty line or a line starting with '#'
  READ\\n            → "<ambient>,<t1>,<t2>[,...][,F]"
t1 and t2 are the first two physical channels named in the CHAN string. Artisan sends
CHAN before every READ on this path. HB's own Artisan guide (docs/research/hb) uses
Artisan's generic TC4 device instead, which also sends UNITS;C once; we send that once
on connect so the board answers in °C, and never send FILT. A reply that still ends in
the unit field "F" is converted, as Artisan does. Hardware validation is still required.

The boards answer two channels per READ (Artisan ARC_BTET note), so the other two
come from a second CHAN/READ (`extra_chan`, Artisan HB_DTIT "2400" / ARC_METIT "1200").
That round is optional: it runs only when BT/ET answered fast enough for both rounds
to fit in one 1 s poll, and is dropped until reconnect after three failures in a row.
A board that never answers CHAN costs a full timeout per round, so it reports BT/ET
only. The first READ field (board ambient sensor) is reported as well.

No OT1/OT2/IO3/PID command is ever sent.
"""

import asyncio
import math
import threading
import time
from typing import Any

from adapters.base import Reading
from control_guard import ControlUnavailable

_RESPONSE_WAIT = 0.1  # Same pause as Artisan between write and readline.
_RETRIES = 1  # Worst case 2 × (CHAN + READ) × 0.5 s = 2 s, below the manager's 3 s read timeout.
_BOOT_BUDGET = 6.0  # Arduino-style boards reset when the port opens.
_BOOT_RETRY_WAIT = 0.5
_EXTRA_BUDGET = 0.45  # Extra round only when BT/ET took less, so both fit in the 1 s poll.
_EXTRA_MAX_FAILURES = 3


def _temperatures(line: str) -> list[float | None]:
    """READ reply → °C per field. Blank, garbage, and out-of-range fields are None."""
    fields = [field.strip() for field in line.split(",")]
    fahrenheit = fields[-1] == "F"
    if fahrenheit:
        fields.pop()
    values: list[float | None] = []
    for field in fields:
        try:
            value = float(field)
        except ValueError:
            values.append(None)
            continue
        if fahrenheit:
            value = round((value - 32) / 1.8, 2)
        values.append(value if math.isfinite(value) and -50 <= value <= 1000 else None)
    return values


def _at(values: list[float | None], index: int) -> float | None:
    return values[index] if index < len(values) else None


def parse_read_line(line: str, bt_index: int, et_index: int) -> tuple[float, float]:
    """READ reply → (BT, ET) in °C. Blank, short, garbage, or out-of-range fields raise ValueError."""
    values = _temperatures(line)
    bt, et = _at(values, bt_index), _at(values, et_index)
    if bt is None or et is None:
        raise ValueError(f"TC4: no usable BT/ET in {line!r}")
    return bt, et


class TC4Adapter:
    def __init__(
        self,
        comport: str = "",
        baudrate: int = 115200,
        bytesize: int = 8,
        parity: str = "N",
        stopbits: int = 1,
        timeout: float = 0.4,
        chan: str = "3400",
        bt_channel: int = 3,
        et_channel: int = 4,
        extra_chan: str = "",
        extra_labels: list[str] | None = None,
        **_: Any,
    ) -> None:
        self._settings = {
            "port": comport,
            "baudrate": int(baudrate),
            "bytesize": int(bytesize),
            "parity": str(parity),
            "stopbits": float(stopbits),  # pyserial: 1.0 == 1
            "timeout": float(timeout),
        }
        chan = str(chan)
        if len(chan) != 4 or not chan.isdigit():
            raise ValueError("TC4: chan은 숫자 4자리여야 합니다.")
        self._chan_command = f"CHAN;{chan}\n".encode()
        # READ 응답의 0번은 보드 온도, 1번부터 CHAN 문자열 순서.
        self._bt_index = chan.index(str(int(bt_channel))) + 1
        self._et_index = chan.index(str(int(et_channel))) + 1
        extra_chan = str(extra_chan or "")
        if extra_chan and (len(extra_chan) != 4 or not extra_chan.isdigit()):
            raise ValueError("TC4: extra_chan은 숫자 4자리여야 합니다.")
        self._extra_command = f"CHAN;{extra_chan}\n".encode() if extra_chan else None
        labels = [str(label) for label in (extra_labels or [])][:2]
        self._extra_labels = labels + [f"CH{digit}" for digit in extra_chan[len(labels):2]]
        self._extra_ids = [f"ch{digit}" for digit in extra_chan[:2]]
        self._extra_failures = 0
        self._port: Any = None
        # read 타임아웃 뒤에도 스레드는 남는다. 재연결이 같은 포트를 동시에 만지지 않게 막는다.
        self._io_lock = threading.Lock()

    def _open(self) -> None:
        import serial

        if not self._settings["port"]:
            raise ValueError("TC4: comport가 비어 있음.")
        with self._io_lock:
            self._close_locked()
            self._port = serial.Serial(**self._settings)

    def _close_locked(self) -> None:
        port, self._port = self._port, None
        if port is not None:
            try:
                port.close()
            except Exception:
                pass

    def _ask(self, port: Any, command: bytes) -> str:
        port.reset_input_buffer()
        port.write(command)
        port.flush()
        time.sleep(_RESPONSE_WAIT)
        reply = port.readline()
        # readline also returns what arrived before its timeout; 200.0 cut to 20 is still a number.
        return reply.decode("utf-8", "ignore").strip() if reply.endswith(b"\n") else ""

    def _read_extras(self, port: Any) -> list[float | None]:
        line = self._ask(port, self._extra_command)
        if line and not line.startswith("#"):
            return [None, None]
        values = _temperatures(self._ask(port, b"READ\n"))
        return [_at(values, 1), _at(values, 2)]

    def _exchange(self) -> Reading:
        with self._io_lock:
            port = self._port
            if port is None:
                raise ConnectionError("TC4 포트가 열려 있지 않습니다.")
            started = time.monotonic()
            line = ""
            for _ in range(_RETRIES + 1):
                line = self._ask(port, self._chan_command)
                if line and not line.startswith("#"):
                    continue
                line = self._ask(port, b"READ\n")
                try:
                    bt, et = parse_read_line(line, self._bt_index, self._et_index)
                except ValueError:
                    continue
                timestamp = time.monotonic()
                extras = [{"id": "ambient", "label": "Ambient", "unit": "°C", "value": _at(_temperatures(line), 0)}]
                if self._extra_command is not None:
                    values: list[float | None] = [None, None]
                    if self._extra_failures < _EXTRA_MAX_FAILURES and timestamp - started < _EXTRA_BUDGET:
                        values = self._read_extras(port)
                        self._extra_failures = 0 if any(v is not None for v in values) else self._extra_failures + 1
                    extras += [
                        {"id": reading_id, "label": label, "unit": "°C", "value": value}
                        for reading_id, label, value in zip(self._extra_ids, self._extra_labels, values)
                    ]
                return Reading(bt=bt, et=et, heater=None, fan=None, drum=None, timestamp=timestamp, extra_readings=extras)
            raise ConnectionError(f"TC4 응답 없음 또는 손상 ({line!r})")

    def _set_celsius(self) -> None:
        with self._io_lock:
            if self._port is not None:
                self._ask(self._port, b"UNITS;C\n")  # Reply ('#...' or nothing) is not needed.

    def _first_exchange(self) -> None:
        deadline = time.monotonic() + _BOOT_BUDGET
        while True:
            try:
                self._exchange()  # Proves the board is awake before the unit is set.
                self._set_celsius()
                self._exchange()
                self._extra_failures = 0
                return
            except ConnectionError:
                if self._port is None or time.monotonic() >= deadline:
                    raise
                time.sleep(_BOOT_RETRY_WAIT)

    async def connect(self) -> None:
        try:
            await asyncio.to_thread(self._open)
            # 포트만 열리고 기기가 말을 안 하면 연결로 치지 않는다.
            await asyncio.to_thread(self._first_exchange)
        except BaseException:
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
        return self._port is not None
