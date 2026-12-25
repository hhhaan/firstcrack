"""
Center 301 계측기 시리얼 프로토콜 (Santoker R 시리즈 USB). 읽기 전용.

출처: Artisan v4.2.0 comm.py CENTER303temperature (CENTER301이 같은 함수를 쓴다),
Machines/Santoker/R_Series_USB.aset (9600 8N1, timeout 0.4).
요청 0x41 한 바이트 → 응답 8바이트.
  byte 2: bit2=1이면 T1 정수, 0이면 ÷10. bit5는 T2에 같은 규칙.
  byte 3-4: T1 BCD, byte 5-6: T2 BCD. 첫 니블이 숫자가 아니면 버린다.
Artisan 반환 순서(tx, T1, T2 → ET, BT)를 따른다. 실기 미확인.
Santoker는 프로토콜 명세를 공개하지 않았다 (artisan discussions #2241).
"""

import asyncio
import threading
import time
from typing import Any

from adapters.base import Reading
from control_guard import ControlUnavailable

_REQUEST = b"\x41"
_FRAME_LEN = 8
_RESPONSE_WAIT = 0.1  # Artisan과 같은 대기
_RETRIES = 2


def _bcd(raw: bytes) -> float:
    digits = raw.hex()
    digits = digits if digits[0].isdigit() else digits[1:]
    # hex() 출력은 ASCII뿐이라 isdigit()이 0-9만 통과시킨다. "1e23" 같은 지수 해석을 막는다.
    if not digits.isdigit():
        raise ValueError(f"Center 301 BCD가 아님 ({raw.hex()})")
    return float(digits)


def parse_frame(frame: bytes) -> tuple[float, float]:
    """8바이트 응답 → (BT, ET). 숫자가 아닌 니블이 섞이면 ValueError."""
    if len(frame) != _FRAME_LEN:
        raise ValueError(f"Center 301 응답 길이 {len(frame)} (8 필요)")
    t1 = _bcd(frame[3:5])
    t2 = _bcd(frame[5:7])
    if not frame[2] & 0b0000_0100:
        t1 /= 10
    if not frame[2] & 0b0010_0000:
        t2 /= 10
    return t2, t1


class Center301Adapter:
    def __init__(
        self,
        comport: str = "",
        baudrate: int = 9600,
        bytesize: int = 8,
        parity: str = "N",
        stopbits: int = 1,
        timeout: float = 0.4,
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
        self._port: Any = None
        # read 타임아웃 뒤에도 스레드는 남는다. 재연결이 같은 포트를 동시에 만지지 않게 막는다.
        self._io_lock = threading.Lock()

    def _open(self) -> None:
        import serial

        if not self._settings["port"]:
            raise ValueError("Center 301: comport가 비어 있음.")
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

    def _exchange(self) -> tuple[float, float]:
        with self._io_lock:
            port = self._port
            if port is None:
                raise ConnectionError("Center 301 포트가 열려 있지 않습니다.")
            frame = b""
            for _ in range(_RETRIES + 1):
                port.reset_input_buffer()
                port.write(_REQUEST)
                port.flush()
                time.sleep(_RESPONSE_WAIT)
                frame = port.read(_FRAME_LEN)
                if len(frame) < _FRAME_LEN:
                    frame += port.read(_FRAME_LEN - len(frame))
                if len(frame) == _FRAME_LEN:
                    try:
                        return parse_frame(frame)
                    except ValueError:
                        continue
            raise ConnectionError(f"Center 301 응답 없음 또는 손상 ({frame.hex() or 'empty'})")

    async def connect(self) -> None:
        await asyncio.to_thread(self._open)
        try:
            # 포트만 열리고 기기가 말을 안 하면 연결로 치지 않는다.
            await asyncio.to_thread(self._exchange)
        except BaseException:
            await self.disconnect()
            raise

    async def disconnect(self) -> None:
        def close() -> None:
            with self._io_lock:
                self._close_locked()

        await asyncio.to_thread(close)

    async def read(self) -> Reading:
        bt, et = await asyncio.to_thread(self._exchange)
        return Reading(bt=bt, et=et, heater=None, fan=None, drum=None, timestamp=time.monotonic())

    async def control(self, heater: float | None = None, fan: float | None = None, drum: float | None = None) -> None:
        raise ControlUnavailable("이 머신은 제어 쓰기를 지원하지 않습니다.")

    @property
    def connected(self) -> bool:
        return self._port is not None
