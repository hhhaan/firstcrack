"""Read-only Santoker X/R/RX Master streaming protocol, implemented from wire facts.

Reference: Artisan santoker.py and X_+_R_+_RX_Series_{Bluetooth,WiFi}.aset
(master, including 108874d2); v5.0.0 calls these R_Master_Series presets.
F3/F4 are primary BT/ET in tenths Celsius. F1/F2 are separate legacy probes.
No Artisan source code is incorporated. Hardware verification remains required.
"""

import asyncio
import logging
import time
from contextlib import suppress
from typing import Any

from pymodbus.framer.rtu import FramerRTU

from adapters.base import Reading
from control_guard import ControlUnavailable
from protocol_trace import TRACE

_log = logging.getLogger(__name__)
_SERVICE = "6e400001-b5a3-f393-e0a9-e50e24dcca9e"
_NOTIFY = "6e400003-b5a3-f393-e0a9-e50e24dcca9e"
_SAMPLE_TIMEOUT = 3.0
_STALE_AFTER = 3.0


class SantokerRXAdapter:
    def __init__(
        self,
        mode: str = "ble",
        address: str = "",
        host: str = "10.10.100.254",
        port: int = 20001,
        **_: Any,
    ) -> None:
        if mode not in ("ble", "tcp"):
            raise ValueError("Santoker RX: mode must be ble or tcp")
        if not isinstance(address, str):
            raise ValueError("Santoker RX: Bluetooth address must be text")
        if mode == "tcp" and (not isinstance(host, str) or not host.strip()):
            raise ValueError("Santoker RX: host is required")
        if mode == "tcp" and (isinstance(port, bool) or not isinstance(port, int) or not 1 <= port <= 65535):
            raise ValueError("Santoker RX: port must be 1–65535")
        self._mode = mode
        self._address = address.strip()
        self._host = host
        self._port = port
        self._ble: Any = None
        self._writer: asyncio.StreamWriter | None = None
        self._reader_task: asyncio.Task[None] | None = None
        self._connected = False
        self._buffer = bytearray()
        self._samples: dict[int, tuple[float, float]] = {}
        self._changed = asyncio.Event()

    async def connect(self) -> None:
        await self.disconnect()
        try:
            if self._mode == "ble":
                from bleak import BleakClient, BleakScanner

                device: Any = self._address
                if not device:
                    discovered = await BleakScanner.discover(
                        timeout=5, return_adv=True, service_uuids=[_SERVICE],
                    )
                    matches = [
                        peripheral for peripheral, advertisement in discovered.values()
                        if (advertisement.local_name or peripheral.name or "").upper() == "SANTOKER"
                        and _SERVICE in [uuid.lower() for uuid in advertisement.service_uuids]
                    ]
                    if len(matches) != 1:
                        raise ConnectionError(
                            "Santoker RX: expected one SANTOKER Bluetooth device; "
                            f"found {len(matches)}. Specify its address / UUID."
                        )
                    device = matches[0]
                client = BleakClient(
                    device, services=[_SERVICE], timeout=5,
                    disconnected_callback=self._on_ble_disconnect,
                )
                self._ble = client
                await asyncio.wait_for(client.connect(), 10)
                service = client.services.get_service(_SERVICE)
                if service is None or not any(c.uuid.lower() == _NOTIFY for c in service.characteristics):
                    raise ConnectionError("Santoker RX: notification service is missing")

                def notify(_sender: Any, data: bytearray) -> None:
                    if self._ble is client:
                        self._feed(bytes(data))

                self._connected = True
                await asyncio.wait_for(client.start_notify(_NOTIFY, notify), 2)
            else:
                reader, self._writer = await asyncio.wait_for(
                    asyncio.open_connection(self._host, self._port), 5,
                )
                self._connected = True
                self._reader_task = asyncio.create_task(self._consume(reader))
            # An open socket alone does not identify a working temperature stream.
            try:
                await asyncio.wait_for(self._wait_initial_samples(), _SAMPLE_TIMEOUT)
            except TimeoutError as error:
                raise TimeoutError("Santoker RX: no BT/ET temperature stream") from error
        except BaseException as error:
            await self.disconnect()
            # The manager words a bare timeout as a WiFi-host problem; BLE has no host.
            if self._mode == "ble" and isinstance(error, TimeoutError):
                raise ConnectionError(
                    "Santoker RX: 블루투스 응답 없음. 로스터 전원이 켜져 있고 가까이 있는지, "
                    "다른 앱에 연결돼 있지 않은지 확인하세요."
                ) from error
            raise

    async def _wait_initial_samples(self) -> None:
        while self._connected and not {0xF3, 0xF4} <= self._samples.keys():
            self._changed.clear()
            await self._changed.wait()
        if not self._connected:
            raise ConnectionError("Santoker RX: connection closed before temperature data")

    def _on_ble_disconnect(self, client: Any) -> None:
        if self._ble is client:
            self._connected = False
            self._changed.set()

    async def _consume(self, reader: asyncio.StreamReader) -> None:
        try:
            while chunk := await reader.read(1024):
                self._feed(chunk)
        except asyncio.CancelledError:
            raise
        except Exception:
            _log.exception("Santoker RX stream failed")
        finally:
            if self._reader_task is asyncio.current_task():
                self._connected = False
                self._changed.set()

    def _feed(self, data: bytes) -> None:
        self._buffer.extend(data)
        while len(self._buffer) >= 6:
            buf = self._buffer
            if buf[0] != 0xEE or buf[1] not in {0xA5, 0xB5} or buf[3:5] != b"\x02\x04":
                del buf[0]
                continue
            size = buf[5]
            if not 1 <= size <= 3:
                del buf[0]
                continue
            end = 12 + size
            if len(buf) < end:
                return
            frame = bytes(buf[:end])
            crc = FramerRTU.compute_CRC(frame[3:6 + size]).to_bytes(2, "big")
            # Firmware corrupts the first CRC byte; Artisan validates only the second.
            if frame[-4:] != b"\xff\xfc\xff\xff" or frame[-5] != crc[1]:
                del buf[0]
                continue
            del buf[:end]
            target = frame[2]
            if target not in {0xF3, 0xF4}:
                continue
            value = int.from_bytes(frame[6:6 + size], "big") / 10.0
            if value > 1000:  # Reject open-probe/sentinel values outside roasting temperatures.
                continue
            self._samples[target] = (value, time.monotonic())
            TRACE.record("rx", "santoker_rx", f"{'BT' if target == 0xF3 else 'ET'}={value}", frame)
            self._changed.set()

    async def read(self) -> Reading:
        if not self._connected:
            raise ConnectionError("Santoker RX: connection is closed")
        now = time.monotonic()
        bt, bt_time = self._samples.get(0xF3, (-1.0, 0.0))
        et, et_time = self._samples.get(0xF4, (-1.0, 0.0))
        if bt == -1.0 or now - bt_time > _STALE_AFTER:
            raise TimeoutError("Santoker RX: no recent BT sample")
        if now - et_time > _STALE_AFTER:
            et = -1.0
        return Reading(
            bt=bt, et=et, heater=None, fan=None, drum=None,
            timestamp=bt_time, et_timestamp=et_time,
        )

    async def disconnect(self) -> None:
        self._connected = False
        self._changed.set()
        task, self._reader_task = self._reader_task, None
        if task is not None:
            task.cancel()
            with suppress(asyncio.CancelledError):
                await task
        writer, self._writer = self._writer, None
        if writer is not None:
            writer.close()
            with suppress(Exception):
                await asyncio.wait_for(writer.wait_closed(), 2)
        client, self._ble = self._ble, None
        if client is not None:
            with suppress(Exception):
                await asyncio.wait_for(client.disconnect(), 2)
        self._buffer.clear()
        self._samples.clear()

    async def control(self, heater: float | None = None, fan: float | None = None, drum: float | None = None) -> None:
        raise ControlUnavailable("이 머신은 제어 쓰기를 지원하지 않습니다.")

    @property
    def connected(self) -> bool:
        return self._connected
