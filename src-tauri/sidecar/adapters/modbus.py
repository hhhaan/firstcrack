import asyncio
import math
import struct
import time
import logging
from typing import Any
from pymodbus.framer import FramerType
from adapters.base import Reading
from adapters.block_plan import BLOCK_MAX_FAILURES as _BLOCK_MAX_FAILURES  # noqa: F401  (tests import it here)
from adapters.block_plan import Block, BlockReads
from adapters.block_plan import plan_blocks as _merge_spans
from control_guard import ControlUnavailable
from protocol_trace import TRACE

import config

_log = logging.getLogger(__name__)

# Optional reads (airflow and other extras) stop after this many failures in a row, until reconnect.
_EXTRA_MAX_FAILURES = 3
# Optional reads only start inside this window from the start of a read, so BT/ET keep a 1 s cadence.
# A plain T2 that never answered its airflow read stretched every sample to 3 s (2026-12-05).
_EXTRA_BUDGET_S = 0.5
# Channels are read in blocks, as Artisan's MODBUS optimizer does (on in 186 of 193 machine files).
# By default only touching addresses merge (Artisan min_blocks). A preset whose Artisan file sets
# fetch_max_blocks also reads the gaps, up to 100 registers per request (Artisan max_blocks).
# Merging and failure counting live in adapters.block_plan, shared with S7.
# Artisan modbusport.MAX_REGISTER_SEGMENT. The protocol limit is 125.
_BLOCK_MAX_REGISTERS = 100

_Block = Block  # func, unit_id, first register, register count


class _BlockFailed(IOError):
    """An optional channel's block failed in this read(). The channel itself was not asked."""


_INT32_MIN = -(2**31)
_INT32_MAX = 2**31 - 1


def _two_words(cfg: dict[str, Any]) -> bool:
    """FLOAT32, BCD32 and INT32 take two registers."""
    return bool(cfg.get("float", False) or cfg.get("bcd", False) or cfg.get("int32", False))


def _channel_words(cfg: dict[str, Any]) -> int:
    """Registers one read channel takes. A bit read (func 1, 2) is one request of count 1."""
    return 1 if cfg["func"] in (1, 2) else (2 if _two_words(cfg) else 1)


def _channel_span(cfg: dict[str, Any]) -> tuple[int, int, int, int]:
    """func, unit_id, first register, register count of one read channel."""
    return cfg["func"], cfg["unit_id"], cfg["register"], _channel_words(cfg)


def _finite_number(value: Any) -> bool:
    return not isinstance(value, bool) and isinstance(value, (int, float)) and math.isfinite(value)


def _valid_scaling(spec: dict[str, Any]) -> bool:
    """multiplier: finite, nonzero (negative allowed). raw_offset: finite. Both optional."""
    if "multiplier" in spec and not (_finite_number(spec["multiplier"]) and spec["multiplier"] != 0):
        return False
    return "raw_offset" not in spec or _finite_number(spec["raw_offset"])


def _unscale(value: float, cfg: dict[str, Any]) -> float:
    """Read side of raw = value × multiplier + raw_offset: value = (raw − raw_offset) / multiplier.

    raw here is the decoded number after div. Absent fields leave the value untouched.
    """
    if "multiplier" not in cfg and "raw_offset" not in cfg:
        return value
    return (value - cfg.get("raw_offset", 0)) / cfg.get("multiplier", 1)


def _raw_command(role: str, spec: dict[str, Any], value: float, multiplier: float = 1) -> int:
    """User value → register integer: clamp to min/max (user units), × multiplier + raw_offset, round.

    Rounding is Python round(), as Artisan's slider and writeSingle/writeLong do. A result outside the
    register type (UINT16 for single, INT32 for int32) is refused, never wrapped.
    """
    lo = spec.get("min")
    hi = spec.get("max")
    if lo is not None:
        value = max(float(lo), value)
    if hi is not None:
        value = min(float(hi), value)
    raw = value * multiplier
    if "raw_offset" in spec:
        raw += spec["raw_offset"]
    if not math.isfinite(raw):
        raise ValueError(f"쓰기 값이 유한하지 않음: role={role} value={raw}")
    payload = int(round(raw))
    if spec.get("int32") is True:
        if not _INT32_MIN <= payload <= _INT32_MAX:
            raise ValueError(f"INT32 쓰기 범위 밖: role={role} value={payload}")
    elif not 0 <= payload <= 65535:
        raise ValueError(f"INT16 쓰기 범위 밖: role={role} value={payload}")
    return payload


def plan_blocks(regs: dict[str, Any], fetch_max_blocks: bool = False) -> dict[tuple[int, int, int], _Block]:
    """Map each register channel to the block that covers it.

    Only touching addresses merge, unless fetch_max_blocks: then gaps are read too, as the preset's
    Artisan file does. Bit reads (func 1, 2) and channels with no neighbour stay single requests.
    """
    groups: dict[tuple[int, int], set[tuple[int, int]]] = {}
    for cfg in regs.values():
        if not cfg:
            continue
        func, unit_id, register, words = _channel_span(cfg)
        if func in (3, 4):
            groups.setdefault((func, unit_id), set()).add((register, words))
    return _merge_spans(groups, _BLOCK_MAX_REGISTERS, fetch_max_blocks)


def is_modbus_write_spec(spec: Any) -> bool:
    """주소가 있는 Modbus 쓰기인지.

    float 는 Artisan writeWord(FC16 FLOAT32, 레지스터 2개).
    single 은 Artisan writeSingle(FC6 INT16, 레지스터 1개). fc16_single 이면 Artisan writem(FC16, 1개).
    int32 는 Artisan writeLong(FC16 INT32, 레지스터 2개).
    min/max만 있는 맵과 종류 플래그가 하나가 아닌 맵은 주소가 아니다.
    잘못된 multiplier/raw_offset, float 의 raw_offset, single 이 아닌 fc16_single 도 주소가 아니다
    (그 role은 쓸 수 없다 — 잘못 환산해 쓰는 것보다 낫다).
    """
    if not isinstance(spec, dict):
        return False
    register = spec.get("register")
    if isinstance(register, bool) or not isinstance(register, int):
        return False
    single, floating, int32 = (spec.get(kind) is True for kind in ("single", "float", "int32"))
    if single + floating + int32 != 1:
        return False
    fc16_single = spec.get("fc16_single", False)
    if not isinstance(fc16_single, bool) or (fc16_single and not single):
        return False
    if floating:
        if "raw_offset" in spec:
            return False
    elif not _valid_scaling(spec):
        return False
    return 0 <= register <= (65535 if single else 65534)


def _bcd_decode(raw: int) -> int:
    """BCD 인코딩된 정수를 10진수로 변환. 예: 0x0212 → 212."""
    result = 0
    factor = 1
    while raw:
        result += (raw & 0xF) * factor
        raw >>= 4
        factor *= 10
    return result


async def _tcp_failure_cause(host: str, port: int) -> BaseException:
    """pymodbus logs the connect error and returns False; open a plain socket once to keep it.

    A Windows timeout, refusal and wrong subnet all looked alike in Sentry (Kaunas Loring, 2026-12-14).
    """
    timeout = config.MODBUS_TCP_PROBE_TIMEOUT
    try:
        _, writer = await asyncio.wait_for(asyncio.open_connection(host, port), timeout)
    except TimeoutError:
        return TimeoutError(f"no TCP reply within {timeout:g}s")
    except OSError as exc:
        return exc
    writer.close()
    return TimeoutError(
        f"TCP handshake exceeded {config.MODBUS_TCP_TIMEOUT:g}s but a {timeout:g}s probe connected"
    )


async def _serial_failure_cause(
    comport: str, baudrate: int, bytesize: int, parity: str, stopbits: float
) -> BaseException | None:
    """Open the port once as pymodbus does, so a missing or busy port keeps its pyserial error."""
    import serial

    def probe() -> None:
        serial.serial_for_url(
            comport, exclusive=True, baudrate=baudrate, bytesize=bytesize, parity=parity, stopbits=stopbits
        ).close()

    try:
        await asyncio.to_thread(probe)
    except Exception as exc:  # pyserial raises undocumented types (termios.error)
        return exc
    return None


class ModbusAdapter:
    """
    MODBUS TCP/RTU 어댑터 (Diedrich, Easyster, Proaster, Trinitas, Probat Probatone, Loring).
    pymodbus 3.x AsyncModbusTcpClient / AsyncModbusSerialClient 사용.

    mode="tcp" → TCP (host, port)
    mode="udp" → UDP (host, port) — Artisan type=4
    mode="rtu" → Serial RTU (comport, baudrate)
    mode="ascii" → Serial ASCII (comport, baudrate) — Artisan type=1 장치

    modbus_registers: roaster_registry의 "modbus_registers" 필드.
      {
        "BT": {"register": N, "func": 1|2|3|4, "unit_id": N,
               "float": bool, "div": 0|1|2, "mode": "C"|"F",
               "signed": bool},
        "ET": {...} or None,
      }
    func=1 → Read Coils           (bit)
    func=2 → Read Discrete Inputs (bit)
    func=3 → Read Holding Registers
    func=4 → Read Input Registers
    float=True  → 2레지스터 IEEE 32-bit float (Diedrich CR/DR)
    div=1  → ÷10, div=2 → ÷100
    mode="F" → °F → °C 변환 (Diedrich, Loring)
    signed=True → 16-bit signed integer 해석 (int32와 함께면 INT32, 없으면 UINT32)
    int32=True  → 2레지스터 32-bit 정수 (Artisan FloatsAsInt, Sweet Coffee Gemma)
    multiplier / raw_offset → raw = 값 × multiplier + raw_offset 의 역: 값 = (raw − raw_offset) / multiplier.
        raw는 div까지 적용한 값. 그 뒤에 mode °F 변환과 compensation. 쓰기 맵과 같은 두 숫자다.

    word_order="little" (기본) → Artisan wordorderLittle=True와 동일.
                                  float/int32 2레지스터를 [low, high] 순서로 해석.
    word_order="big"           → [high, low] 순서.
    """

    def __init__(
        self,
        mode: str = "tcp",
        host: str = "127.0.0.1",
        port: int = 502,
        comport: str = "",
        baudrate: int = 9600,
        bytesize: int = 8,
        parity: str = "N",
        stopbits: float = 1,
        interval: float = 1.0,
        word_order: str = "little",
        byte_order: str = "big",
        modbus_registers: dict[str, Any] | None = None,
        write_map: dict[str, dict[str, Any]] | None = None,
        temperature_unit_bit: dict[str, Any] | None = None,
        connect_writes: list[dict[str, Any]] | None = None,
        disconnect_writes: list[dict[str, Any]] | None = None,
        watchdog: dict[str, Any] | None = None,
        version_channels: dict[str, Any] | None = None,
        fetch_max_blocks: bool = False,
        **_: Any,
    ) -> None:
        self._mode = mode.lower()
        self._host = host
        self._port = port
        self._comport = comport
        self._baudrate = baudrate
        self._bytesize = bytesize
        self._parity = parity
        self._stopbits = int(stopbits)
        self._interval = interval
        self._word_order = word_order.lower() if isinstance(word_order, str) else ""
        self._byte_order = byte_order.lower() if isinstance(byte_order, str) else ""
        self._regs: dict[str, Any] = modbus_registers or {}
        self._write_map: dict[str, dict[str, Any]] = write_map or {}
        # 머신이 화씨를 쓰는지 알려 주는 비트. 연결할 때 한 번 읽는다.
        self._temperature_unit_bit = temperature_unit_bit
        self._device_fahrenheit = False
        # Probatone 원격 모드: 연결 때 켜고 끊을 때 푼다. 감시 레지스터는 읽을 때마다 되돌려 보낸다.
        # 근거: Artisan Probat/Probatone.aset ON·OFF·Sampling 동작.
        self._connect_writes = connect_writes or []
        self._disconnect_writes = disconnect_writes or []
        self._watchdog = watchdog
        # 연결 때 버전 레지스터를 읽어 그 버전에만 있는 읽기 채널을 붙인다 (Cropster ProbatPlcSource).
        self._version_channels = version_channels
        self._base_regs = self._regs
        self._validate_registers()
        self._extra_cursor = 0
        # Consecutive failures per optional channel. A channel the machine never answers (plain T2
        # has no airflow unit) would cost every poll its full timeout and stretch the BT sampling.
        self._extra_failures: dict[str, int] = {}
        # ET failures since its last answer, and that answer as (value, Reading.timestamp).
        # A silent ET controller must not hide an answering BT (Pratter Autonics, 2026-12-16).
        self._et_failures = 0
        self._et_last: tuple[float, float] | None = None
        # Filled at connect(), once the version channels are known. Empty = every channel on its own.
        self._fetch_max_blocks = fetch_max_blocks is True
        self._block_reads = BlockReads()
        self._client: Any = None
        # Artisan 기본값: TCP readRetries=0, serial_readRetries=1.
        # 우리도 동일하게 모드별 차등 — 500ms 폴링 사이클 안에 들어오도록.
        # TODO(T36): RTU는 시리얼 응답이 본질적으로 느려서 500ms 폴링에는 빠듯함.
        #   채널 3개 retry 한 번 들어가면 worst-case 1.8s → 폴링 cycle 누락 가능.
        #   UI에서 RTU 머신 선택 시 pollIntervalMs를 자동으로 1000ms로 올리는 옵션 필요.
        #   (artisan 권장도 RTU=1s 폴링)
        # tcp/udp도 1회 재시도: Wi-Fi 브리지 등에서 250ms 스파이크 한 번에 read가
        # 실패하지 않도록. worst-case 5레지스터 × 2회 × 0.25s = 2.5s < READ_TIMEOUT 3s.
        self._read_retries: int = 1

    def _validate_registers(self) -> None:
        if self._word_order not in {"big", "little"} or self._byte_order not in {"big", "little"}:
            raise ValueError("word_order and byte_order must be 'big' or 'little'")
        if sum(channel is not None for channel in self._regs.values()) > 128:
            raise ValueError("modbus_registers supports at most 128 channels")
        self._validate_unit_bit()
        for role, channel in self._regs.items():
            if not isinstance(role, str) or not role or len(role) > 64:
                raise ValueError("modbus channel id must be a non-empty string up to 64 characters")
            if channel is None:
                continue
            if not isinstance(channel, dict):
                raise ValueError(f"modbus channel {role} must be an object")
            for field, low, high in (("register", 0, 65535), ("func", 1, 4), ("div", 0, 9)):
                value = channel.get(field, 0 if field == "div" else None)
                if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
                    raise ValueError(f"modbus channel {role}.{field} must be an integer from {low} to {high}")
            if not self._valid_unit_id(channel.get("unit_id")):
                raise ValueError(f"modbus channel {role}.unit_id must be an integer from 0 to 247 (255 on TCP/UDP)")
            if "int32" in channel:
                if not isinstance(channel["int32"], bool):
                    raise ValueError(f"modbus channel {role}.int32 must be boolean")
                if channel["int32"] and (
                    channel["func"] not in (3, 4)
                    or channel.get("float") or channel.get("bcd") or channel.get("bcd_as_int")
                ):
                    raise ValueError(f"modbus channel {role}.int32 needs func 3 or 4 and no float/bcd")
            if not _valid_scaling(channel):
                raise ValueError(f"modbus channel {role}.multiplier must be finite and nonzero, raw_offset finite")
            for field in ("word_order", "byte_order"):
                if field in channel and channel[field] not in {"big", "little"}:
                    raise ValueError(f"modbus channel {role}.{field} must be 'big' or 'little'")
            if "preserve_precision" in channel and not isinstance(
                channel["preserve_precision"], bool
            ):
                raise ValueError(f"modbus channel {role}.preserve_precision must be boolean")
            if _two_words(channel) and channel["register"] == 65535:
                raise ValueError(f"modbus channel {role}.register cannot fit two registers")
            compensation = channel.get("compensation", 0)
            if (
                isinstance(compensation, bool)
                or not isinstance(compensation, (int, float))
                or not math.isfinite(compensation)
                or not -1_000_000 <= compensation <= 1_000_000
            ):
                raise ValueError(f"modbus channel {role}.compensation must be finite")
            for field in ("label", "unit"):
                if field in channel and (not isinstance(channel[field], str) or len(channel[field]) > 1024):
                    raise ValueError(f"modbus channel {role}.{field} must be a string up to 1024 characters")

    def _valid_unit_id(self, unit_id: Any) -> bool:
        """0–247. 255 too on TCP/UDP (Sweet Coffee Gemma); on a serial bus 248–255 are reserved."""
        if isinstance(unit_id, bool) or not isinstance(unit_id, int):
            return False
        return 0 <= unit_id <= 247 or (unit_id == 255 and self._mode in ("tcp", "udp"))

    def _validate_unit_bit(self) -> None:
        """temperature_unit_bit: {register, unit_id, bit} of a holding register (func 3, default),
        or {func: 2, register, unit_id} for a discrete input. fahrenheit_when: the bit value that
        means °F (1 by default)."""
        spec = self._temperature_unit_bit
        if spec is None:
            return
        if not isinstance(spec, dict):
            raise ValueError("temperature_unit_bit must be an object")
        func = spec.get("func", 3)
        register = spec.get("register")
        if func not in (2, 3) or isinstance(func, bool):
            raise ValueError("temperature_unit_bit.func must be 2 or 3")
        if isinstance(register, bool) or not isinstance(register, int) or not 0 <= register <= 65535:
            raise ValueError("temperature_unit_bit.register must be an integer from 0 to 65535")
        if not self._valid_unit_id(spec.get("unit_id")):
            raise ValueError("temperature_unit_bit.unit_id is not a valid unit id")
        bit = spec.get("bit")
        if func == 3 and (isinstance(bit, bool) or not isinstance(bit, int) or not 0 <= bit <= 15):
            raise ValueError("temperature_unit_bit.bit must be an integer from 0 to 15")
        if spec.get("fahrenheit_when", 1) not in (0, 1) or isinstance(spec.get("fahrenheit_when"), bool):
            raise ValueError("temperature_unit_bit.fahrenheit_when must be 0 or 1")

    async def connect(self) -> None:
        from pymodbus.client import (  # type: ignore[import]
            AsyncModbusSerialClient,
            AsyncModbusTcpClient,
            AsyncModbusUdpClient,
        )

        if not self._regs:
            raise ValueError(
                "modbus_registers가 비어 있음. roaster_registry 확인 필요."
            )

        if self._mode in ("rtu", "ascii"):
            if not isinstance(self._comport, str) or not self._comport.strip():
                raise ValueError(
                    "Modbus 시리얼 연결에는 Serial Port가 필요합니다. 기기 설정에서 포트를 입력하세요."
                )

        if self._mode == "tcp":
            self._client = AsyncModbusTcpClient(
                host=self._host,
                port=self._port,
                # One request per attempt; _read_retries owns retrying (pymodbus default 3 hid 4×).
                retries=0,
                timeout=config.MODBUS_TCP_TIMEOUT,
            )
            _log.info(
                "ModbusAdapter connecting: TCP %s:%d timeout=%.1fs",
                self._host,
                self._port,
                config.MODBUS_TCP_TIMEOUT,
            )
        elif self._mode == "udp":
            self._client = AsyncModbusUdpClient(
                host=self._host,
                port=self._port,
                # Artisan: UDP는 retries>0이면 요청이 n번 중복 전송됨 → 반드시 0
                retries=0,
                timeout=config.MODBUS_TCP_TIMEOUT,
            )
            _log.info(
                "ModbusAdapter connecting: UDP %s:%d timeout=%.1fs",
                self._host,
                self._port,
                config.MODBUS_TCP_TIMEOUT,
            )
        else:
            framer = FramerType.ASCII if self._mode == "ascii" else FramerType.RTU
            self._client = AsyncModbusSerialClient(
                port=self._comport,
                framer=framer,
                baudrate=self._baudrate,
                bytesize=self._bytesize,
                parity=self._parity,
                stopbits=self._stopbits,
                # One request per attempt; _read_retries owns retrying (pymodbus default 3 hid 4×).
                retries=0,
                timeout=config.MODBUS_RTU_TIMEOUT,
            )
            _log.info(
                "ModbusAdapter connecting: Serial %s port=%s baudrate=%d bytesize=%d parity=%s stopbits=%g timeout=%.1fs",
                framer.name,
                self._comport,
                self._baudrate,
                self._bytesize,
                self._parity,
                self._stopbits,
                config.MODBUS_RTU_TIMEOUT,
            )

        is_net = self._mode in ("tcp", "udp")
        for attempt in range(config.MODBUS_CONNECT_ATTEMPTS):
            if attempt:
                _log.info("MODBUS 연결 재시도 %d/%d", attempt + 1, config.MODBUS_CONNECT_ATTEMPTS)
                await asyncio.sleep(config.MODBUS_CONNECT_RETRY_DELAY)
            await self._client.connect()
            if self._client.connected:
                break
        else:
            if self._mode == "tcp":
                cause = await _tcp_failure_cause(self._host, self._port)
            elif is_net:
                cause = None
            else:
                cause = await _serial_failure_cause(
                    self._comport, self._baudrate, self._bytesize, self._parity, self._stopbits
                )
            raise ConnectionError(
                f"MODBUS 연결 실패: "
                f"{'%s:%d' % (self._host, self._port) if is_net else self._comport}"
            ) from cause
        if is_net:
            await asyncio.sleep(0.3)  # Artisan: "avoid possible hickups on startup"
        else:
            await asyncio.sleep(config.MODBUS_RTU_CONNECT_DELAY)
        self._device_fahrenheit = False
        if self._temperature_unit_bit is not None:
            try:
                bit = await self._read_bit(self._temperature_unit_bit)
                self._device_fahrenheit = bit == (self._temperature_unit_bit.get("fahrenheit_when", 1) == 1)
            except Exception as exc:
                _log.warning("MODBUS temperature unit unavailable, assuming Celsius: %s", exc)
        self._regs = self._base_regs
        self._extra_failures = {}
        self._et_failures = 0
        self._et_last = None
        if self._version_channels:
            await self._apply_version_channels(self._version_channels)
        self._plan_blocks()
        for spec in self._connect_writes:
            # 원격 모드를 못 켜면 쓰기가 조용히 무시된다. 읽기 전용 프리셋을 쓰도록 연결을 실패시킨다.
            await self._mask_write("connect", spec)
        _log.info("ModbusAdapter connected OK (mode=%s)", self._mode)

    def _plan_blocks(self) -> None:
        self._block_reads.replan(plan_blocks(self._regs, self._fetch_max_blocks))

    async def _request(self, func: int, register: int, count: int, unit_id: int) -> Any:
        """One read request on the wire. Raises on an error response."""
        TRACE.record(
            "tx", "modbus",
            f"func={func} register={register}(0x{register:04X}) count={count} unit={unit_id}",
        )
        if func == 1:
            result = await self._client.read_coils(register, count=count, device_id=unit_id)
        elif func == 2:
            result = await self._client.read_discrete_inputs(register, count=count, device_id=unit_id)
        elif func == 3:
            result = await self._client.read_holding_registers(register, count=count, device_id=unit_id)
        else:
            result = await self._client.read_input_registers(register, count=count, device_id=unit_id)
        if result.isError():
            raise IOError(f"MODBUS 오류 응답: func={func} register={register} unit={unit_id} → {result}")
        # A late answer to an earlier, longer request must not pass as this one.
        if func in (3, 4) and len(result.registers) != count:
            raise IOError(
                f"MODBUS 응답 길이 불일치: register={register} unit={unit_id} "
                f"{len(result.registers)} != {count}"
            )
        return result

    async def _from_block(
        self, func: int, unit_id: int, register: int, count: int, blocks: dict[_Block, Any]
    ) -> list[int] | Exception | None:
        """This channel's registers out of its block, read once per read().

        None: the channel has no block. An exception: the block failed in this read().
        """
        block = self._block_reads.block_for((func, unit_id, register))
        if block is None:
            return None
        if block not in blocks:
            try:
                result = await self._request(func, block[2], block[3], unit_id)
                TRACE.record("rx", "modbus", f"block register={block[2]} raw", list(result.registers))
                blocks[block] = list(result.registers)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                TRACE.record("err", "modbus", f"block register={block[2]} count={block[3]}: {exc}")
                _log.warning(
                    "MODBUS block read failed, reading its channels one by one: register=%d count=%d unit=%d — %s",
                    block[2], block[3], unit_id, exc,
                )
                blocks[block] = exc
        return BlockReads.part(blocks[block], block, register, count)

    def _settle_blocks(self, blocks: dict[_Block, Any]) -> None:
        """Count each block's result for this read(), whether the read itself went through or not."""
        for block, failures in self._block_reads.settle(blocks):
            _log.warning(
                "MODBUS block register=%d count=%d unit=%d failed %d reads in a row; "
                "its channels are read one by one until reconnect",
                block[2], block[3], block[1], failures,
            )

    async def disconnect(self) -> None:
        if self._client is not None:
            for spec in self._disconnect_writes:
                try:
                    await self._mask_write("disconnect", spec)
                except Exception as exc:
                    _log.warning("MODBUS disconnect write 실패 (무시): %s", exc)
            client, self._client = self._client, None
            try:
                # 불량 시리얼 포트에서 close()가 행하면 이후 모든 lock이 막힌다
                await asyncio.wait_for(
                    asyncio.to_thread(client.close),
                    timeout=config.MODBUS_CLOSE_TIMEOUT,
                )
            except Exception as exc:
                _log.warning("MODBUS close 실패/타임아웃 (무시): %s", exc)

    async def _read_bit(self, spec: dict[str, Any]) -> bool:
        """Holding register 한 개의 비트 하나. func 2면 discrete input 하나 (bit 없음)."""
        if spec.get("func") == 2:
            value = await self._read_channel({
                "register": spec["register"], "func": 2, "unit_id": spec["unit_id"], "mode": "",
            })
            return bool(value)
        value = await self._read_channel({
            "register": spec["register"], "func": 3, "unit_id": spec["unit_id"], "mode": "",
        })
        return bool((int(value) >> spec["bit"]) & 1)

    async def _read_channel(
        self,
        cfg: dict[str, Any],
        *,
        preserve_precision: bool = False,
        retries: int | None = None,
        blocks: dict[_Block, Any] | None = None,
    ) -> float:
        """단일 채널(BT 또는 ET) 읽기. retry 포함.

        blocks: this read()'s block results. With it, the first attempt takes the value from the
        channel's block. A failed block uses up that first attempt, so a dead link still costs the
        same number of requests as before. With no retry left (optional channels) the value is
        skipped for this read(): one optional start never waits for two timeouts.
        """
        read_retries = self._read_retries if retries is None else retries
        register: int = cfg["register"]
        func: int = cfg["func"]
        unit_id: int = cfg["unit_id"]
        is_float: bool = cfg.get("float", False)
        div: int = cfg.get("div", 0)
        temp_mode: str = cfg.get("mode", "C")
        if temp_mode == "C" and self._device_fahrenheit:
            temp_mode = "F"
        word_order: str = cfg.get("word_order", self._word_order)
        byte_order: str = cfg.get("byte_order", self._byte_order)
        compensation: float = cfg.get("compensation", 0)
        is_signed: bool = cfg.get("signed", False)
        # func=1/2(bit): count=1, func=3/4: float/bcd(32bit)→2, bcd16/int→1
        is_bcd32 = cfg.get("bcd", False)
        is_bcd16 = cfg.get("bcd_as_int", False)
        is_int32 = cfg.get("int32", False)
        count = _channel_words(cfg)

        planned = (
            await self._from_block(func, unit_id, register, count, blocks)
            if blocks is not None and func in (3, 4)
            else None
        )
        if isinstance(planned, Exception) and read_retries == 0:
            raise _BlockFailed(str(planned)) from planned
        last_exc: Exception = RuntimeError("MODBUS 읽기 실패")
        for attempt in range(read_retries + 1):
            try:
                _log.debug(
                    "READ attempt %d: func=%d register=%d(0x%04X) count=%d unit=%d",
                    attempt + 1,
                    func,
                    register,
                    register,
                    count,
                    unit_id,
                )
                registers: list[int] = []
                if attempt == 0 and isinstance(planned, list):
                    registers = planned
                elif attempt == 0 and isinstance(planned, Exception):
                    raise planned
                else:
                    result = await self._request(func, register, count, unit_id)
                    # func=1/2: bit 반환
                    if func in (1, 2):
                        TRACE.record("rx", "modbus", f"register={register} bits", list(result.bits[:count]))
                        _log.debug("READ OK: bits=%s", result.bits)
                        if not result.bits:
                            raise IOError(f"MODBUS empty bit response at register {register}")
                        value = float(result.bits[0])
                    else:
                        registers = list(result.registers)
                        TRACE.record("rx", "modbus", f"register={register} raw", registers)
                        _log.debug("READ OK: registers=%s", registers)

                if func not in (1, 2) and is_float:
                    # word_order="little": [low_word, high_word] → 스왑 후 big-endian unpack
                    if word_order == "little":
                        raw = struct.pack(
                            ">HH", registers[1], registers[0]
                        )
                    else:
                        raw = struct.pack(
                            ">HH", registers[0], registers[1]
                        )
                    value = struct.unpack("<f" if byte_order == "little" else ">f", raw)[0]
                elif func not in (1, 2):
                    if is_int32:
                        # Same word/byte order rule as float: INT32 when signed, else UINT32.
                        if word_order == "little":
                            raw = struct.pack(">HH", registers[1], registers[0])
                        else:
                            raw = struct.pack(">HH", registers[0], registers[1])
                        raw_int = struct.unpack(
                            ("<" if byte_order == "little" else ">") + ("i" if is_signed else "I"), raw
                        )[0]
                    elif is_bcd32:
                        # 32-bit BCD: 2 registers (Artisan inputBCDs, Loring temp channels)
                        if word_order == "little":
                            raw32 = (registers[1] << 16) | registers[0]
                        else:
                            raw32 = (registers[0] << 16) | registers[1]
                        raw_int = _bcd_decode(raw32)
                    elif is_bcd16:
                        # 16-bit BCD: 1 register (Artisan inputBCDsAsInt, Loring drum %)
                        raw_int = _bcd_decode(registers[0])
                    elif is_signed and registers[0] >= 0x8000:
                        raw_int = registers[0] - 0x10000
                    else:
                        raw_int = registers[0]

                    value = float(raw_int)

                value /= 10.0 ** div
                value = _unscale(value, cfg)

                if temp_mode == "F":
                    value = (value - 32.0) * 5.0 / 9.0
                value += compensation
                if not math.isfinite(value):
                    raise ValueError("decoded MODBUS value is not finite")

                preserve_precision = preserve_precision or cfg.get("preserve_precision", False)
                if not preserve_precision and cfg.get("unit") not in ("%", "Pa", "Hz", "RPM"):
                    value = round(value, 1)
                TRACE.record(
                    "info", "modbus",
                    f"decoded register={register} float={is_float} bcd32={is_bcd32} "
                    f"bcd16={is_bcd16} int32={is_int32} signed={is_signed} div={div} mode={temp_mode} "
                    f"word_order={word_order} byte_order={byte_order}",
                    value,
                )
                return value
            except Exception as exc:
                last_exc = exc
                TRACE.record("err", "modbus", f"register={register} attempt={attempt + 1}: {exc}")
                _log.warning(
                    "MODBUS 읽기 실패 (attempt %d/%d): register=%d unit=%d — %s",
                    attempt + 1,
                    read_retries + 1,
                    register,
                    unit_id,
                    exc,
                )
        raise last_exc

    async def _read_feedback(
        self, role: str, cfg: dict[str, Any], blocks: dict[_Block, Any] | None = None
    ) -> float | None:
        """화력·팬·드럼 읽기 실패는 이번 샘플의 그 값만 비운다. 이미 읽은 BT·ET를 버리지 않는다."""
        try:
            return await self._read_channel(cfg, blocks=blocks)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            _log.warning("MODBUS %s channel unavailable: %s", role, exc)
            return None

    async def read(self) -> Reading:
        blocks: dict[_Block, Any] = {}
        try:
            return await self._read_once(blocks)
        finally:
            self._settle_blocks(blocks)

    async def _read_once(self, blocks: dict[_Block, Any]) -> Reading:
        """blocks: filled as each block is requested, when its first channel is read. The order on
        the wire stays BT, ET, feedback, optional."""
        if self._client is None or not self._client.connected:
            raise ConnectionError("MODBUS 클라이언트가 연결되지 않음")

        bt_cfg = self._regs.get("BT")
        et_cfg = self._regs.get("ET")
        heater_cfg = self._regs.get("heater")
        fan_cfg = self._regs.get("fan")
        drum_cfg = self._regs.get("drum")
        started = time.monotonic()
        deadline = started + config.READ_TIMEOUT * 0.95
        extras_deadline = started + _EXTRA_BUDGET_S
        request_timeout = config.MODBUS_RTU_TIMEOUT if self._mode in ("rtu", "ascii") else config.MODBUS_TCP_TIMEOUT

        bt = await self._read_channel(bt_cfg, blocks=blocks) if bt_cfg else -1.0
        et: float | None = -1.0
        et_error: Exception | None = None
        if et_cfg:
            try:
                # Once ET has gone blank, one attempt per poll keeps BT sampling on time.
                retries = 0 if self._et_failures > config.STALE_TOLERANCE_READS else None
                et = await self._read_channel(et_cfg, retries=retries, blocks=blocks)
                self._et_failures = 0
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                self._et_failures += 1
                et_error = exc
                et = None
                _log.warning("MODBUS ET unavailable (%d in a row): %s", self._et_failures, exc)
        heater = await self._read_feedback("heater", heater_cfg, blocks) if heater_cfg else None  # 레지스터 없음 = 채널 없음
        fan = await self._read_feedback("fan", fan_cfg, blocks) if fan_cfg else 0.0
        drum = await self._read_feedback("drum", drum_cfg, blocks) if drum_cfg else 0.0
        if self._watchdog:
            try:
                await self._echo_watchdog(self._watchdog)
            except asyncio.CancelledError:
                raise
            except Exception as exc:
                # 응답이 끊기면 로스터가 원격 조작을 푼다. 읽기는 계속한다.
                _log.warning("MODBUS watchdog echo 실패: %s", exc)

        extras = [
            (role, cfg)
            for role, cfg in self._regs.items()
            if role not in {"BT", "ET", "heater", "fan", "drum"} and cfg
        ]
        values: dict[str, float | None] = {}
        start = self._extra_cursor % len(extras) if extras else 0
        if extras:
            self._extra_cursor = (start + 1) % len(extras)
        for role, cfg in [*extras[start:], *extras[:start]]:
            value: float | None = None
            remaining = deadline - time.monotonic()
            failures = self._extra_failures.get(role, 0)
            # Start only if an unanswered request still ends inside the budget. The rotating start
            # gives skipped channels the first slot next time.
            fits = extras_deadline - time.monotonic() >= request_timeout
            # ponytail: off until reconnect; a real channel that drops 3 in a row stays blank until then.
            if remaining > 0 and fits and failures < _EXTRA_MAX_FAILURES:
                try:
                    # Optional: one attempt. Its value only goes blank for this sample.
                    value = await asyncio.wait_for(
                        self._read_channel(cfg, preserve_precision=True, retries=0, blocks=blocks), remaining
                    )
                    self._extra_failures[role] = 0
                except asyncio.CancelledError:
                    raise
                except _BlockFailed:
                    pass  # the block is at fault, not this channel; _settle_blocks counts it
                except Exception as exc:
                    self._extra_failures[role] = failures + 1
                    if failures + 1 >= _EXTRA_MAX_FAILURES:
                        _log.warning(
                            "Optional MODBUS channel %s failed %d times in a row; not read until reconnect: %s",
                            role, failures + 1, exc,
                        )
                    else:
                        _log.warning("Optional MODBUS channel %s unavailable: %s", role, exc)
            values[role] = value
        extra_readings = [
            {
                "id": role,
                "label": cfg.get("label") or role,
                "unit": cfg.get("unit", ""),
                "value": values.get(role),
            }
            for role, cfg in extras
        ]

        timestamp = time.monotonic()
        et_timestamp: float | None = None
        if et is not None:
            if et_cfg:
                self._et_last = (et, timestamp)
        elif self._et_last is not None and self._et_failures <= config.STALE_TOLERANCE_READS:
            # Hold like a failed BT read: the old timestamp keeps it out of the ET RoR window.
            et, et_timestamp = self._et_last
        else:
            et = -1.0
        return Reading(
            bt=bt,
            et=et,
            heater=heater,
            fan=fan,
            drum=drum,
            timestamp=timestamp,
            extra_readings=extra_readings,
            et_timestamp=et_timestamp,
            et_error=et_error,
        )

    def _word_pair(self, kind: str, value: float | int, spec: dict[str, Any]) -> list[int]:
        """FLOAT32 ("f") or INT32 ("i") as 2 holding registers. 읽기 워드·바이트 순서의 역."""
        word_order = spec.get("word_order", self._word_order)
        byte_order = spec.get("byte_order", self._byte_order)
        packed = struct.pack(("<" if byte_order == "little" else ">") + kind, value)
        high, low = struct.unpack(">HH", packed)
        return [low, high] if word_order == "little" else [high, low]

    def _float_registers(self, value: float, spec: dict[str, Any]) -> list[int]:
        """Artisan writeWord: FLOAT32, 2 holding registers."""
        return self._word_pair("f", value, spec)

    async def _write_float(self, role: str, spec: dict[str, Any], value: float) -> None:
        register = spec["register"]
        unit_id = spec.get("unit_id", 1)
        lo = spec.get("min")
        hi = spec.get("max")
        if lo is not None:
            value = max(float(lo), value)
        if hi is not None:
            value = min(float(hi), value)
        if spec.get("unit") == "C" and self._device_fahrenheit:
            value = value * 9.0 / 5.0 + 32.0
        payload = self._float_registers(value, spec)
        TRACE.record(
            "tx", "modbus",
            f"write_registers register={register} unit={unit_id} role={role} value={value}",
            payload,
        )
        result = await self._client.write_registers(register, payload, device_id=unit_id)
        if result.isError():
            raise IOError(f"MODBUS 쓰기 오류: role={role} register={register} → {result}")
        TRACE.record("rx", "modbus", f"write_registers register={register} role={role}")

    async def _apply_version_channels(self, spec: dict[str, Any]) -> None:
        """버전 값이 min 이상이면 없는 채널만 더한다. 못 읽으면 기본 채널만 쓴다."""
        try:
            result = await self._client.read_holding_registers(
                spec["register"], count=1, device_id=spec.get("unit_id", 1)
            )
            if result.isError():
                raise IOError(f"register={spec['register']} → {result}")
            version = result.registers[0]
        except Exception as exc:
            _log.warning("MODBUS version register unavailable, using base channels: %s", exc)
            return
        _log.info("MODBUS PLC version register=%s value=%s", spec["register"], version)
        if version >= spec["min"]:
            # 사용자가 직접 넣은 주소(예: et_register)는 덮지 않는다.
            added = {role: ch for role, ch in spec["channels"].items() if not self._base_regs.get(role)}
            self._regs = {**self._base_regs, **added}

    async def _mask_write(self, role: str, spec: dict[str, Any]) -> None:
        """Artisan mwrite: function 22, (current AND and) OR or."""
        register = spec["register"]
        unit_id = spec.get("unit_id", 1)
        TRACE.record(
            "tx", "modbus",
            f"mask_write_register register={register} unit={unit_id} role={role} and={spec['and']} or={spec['or']}",
        )
        result = await self._client.mask_write_register(
            address=register, and_mask=spec["and"], or_mask=spec["or"], device_id=unit_id
        )
        if result.isError():
            raise IOError(f"MODBUS mask 쓰기 오류: role={role} register={register} → {result}")
        TRACE.record("rx", "modbus", f"mask_write_register register={register} role={role}")

    async def _echo_watchdog(self, spec: dict[str, Any]) -> None:
        """Artisan read(1,12390);writeSingle(1,12289,_): 로스터가 낸 값을 그대로 돌려준다."""
        unit_id = spec.get("unit_id", 1)
        result = await self._client.read_holding_registers(spec["read"], count=1, device_id=unit_id)
        if result.isError():
            raise IOError(f"MODBUS watchdog 읽기 오류: register={spec['read']} → {result}")
        await self._write_single("watchdog", {"register": spec["write"], "unit_id": unit_id}, result.registers[0])

    async def _write_single(self, role: str, spec: dict[str, Any], value: float, *, multiplier: float = 1) -> None:
        """Artisan writeSingle: function 6, one holding register, rounded INT16."""
        await self._write_raw(role, spec, _raw_command(role, spec, value, multiplier))

    async def _write_raw(self, role: str, spec: dict[str, Any], payload: int) -> None:
        """An integer already converted and range-checked by _raw_command.

        single → FC6 (Artisan writeSingle); single + fc16_single → FC16 with one register (Artisan
        writem); int32 → FC16 with two registers (Artisan writeLong).
        """
        register = spec["register"]
        unit_id = spec.get("unit_id", 1)
        if spec.get("int32") is True or spec.get("fc16_single") is True:
            registers = self._word_pair("i", payload, spec) if spec.get("int32") is True else [payload]
            TRACE.record(
                "tx", "modbus",
                f"write_registers register={register} unit={unit_id} role={role} value={payload}",
                registers,
            )
            result = await self._client.write_registers(register, registers, device_id=unit_id)
            if result.isError():
                raise IOError(f"MODBUS 쓰기 오류: role={role} register={register} → {result}")
            TRACE.record("rx", "modbus", f"write_registers register={register} role={role}")
            return
        TRACE.record(
            "tx", "modbus",
            f"write_register register={register} unit={unit_id} role={role} value={payload}",
        )
        result = await self._client.write_register(register, payload, device_id=unit_id)
        if result.isError():
            raise IOError(f"MODBUS 쓰기 오류: role={role} register={register} → {result}")
        TRACE.record("rx", "modbus", f"write_register register={register} role={role}")

    async def set_temperature_setpoint(self, value: float, spec: dict[str, Any]) -> None:
        """External machine SV, independent of heater duty."""
        if not spec or not is_modbus_write_spec(spec) or not spec.get("single"):
            raise ControlUnavailable("이 머신은 온도 제한 설정을 지원하지 않습니다.")
        if self._client is None or not self._client.connected:
            raise ConnectionError("MODBUS가 연결되지 않음")
        if not math.isfinite(value) or not spec["min"] <= value <= spec["max"]:
            raise ValueError("온도 제한 설정 범위 밖입니다.")
        await self._write_single("temperature_setpoint", spec, value, multiplier=spec["multiplier"])

    async def control(
        self,
        heater: float | None = None,
        fan: float | None = None,
        drum: float | None = None,
    ) -> None:
        """write_map에 주소가 있는 role만 쓴다. 없으면 성공으로 빠지지 않는다."""
        requested = {"heater": heater, "fan": fan, "drum": drum}
        targets = [
            (role, self._write_map[role], float(value))
            for role, value in requested.items()
            if value is not None and is_modbus_write_spec(self._write_map.get(role))
        ]
        if not targets:
            raise ControlUnavailable("이 머신은 제어 쓰기를 지원하지 않습니다.")
        if self._client is None or not self._client.connected:
            raise ConnectionError("MODBUS가 연결되지 않음")
        # Every role's register value is converted and range-checked before the first write goes
        # out: a refused fan value must not leave the heater value already sent.
        payloads: dict[str, int] = {}
        for role, spec, value in targets:
            if not math.isfinite(value):
                raise ValueError(f"쓰기 값이 유한하지 않음: role={role} value={value}")
            if spec.get("float") is not True:
                payloads[role] = _raw_command(role, spec, value, spec.get("multiplier", 1))
        for _role, spec, _value in targets:
            requires = spec.get("requires_bit")
            if requires and await self._read_bit(requires) is not requires["value"]:
                raise ControlUnavailable(requires["message"])
        for role, spec, value in targets:
            if role in payloads:
                await self._write_raw(role, spec, payloads[role])
                if spec.get("single") is True and spec.get("then_mask"):
                    await self._mask_write(role, spec["then_mask"])
            else:
                await self._write_float(role, spec, value)

    @property
    def connected(self) -> bool:
        return self._client is not None and self._client.connected
