import asyncio
import math
import socket
import threading
import time
import logging
from collections.abc import Callable
from typing import Any

import config
from adapters.base import Reading, ReplyTimedOut
from adapters.block_plan import BLOCK_MAX_FAILURES as _BLOCK_MAX_FAILURES  # noqa: F401  (tests import it here)
from adapters.block_plan import Block, BlockReads
from adapters.block_plan import plan_blocks as _merge_spans
from adapters.s7_diagnostics import S7Diagnostics
from adapters.scaling import unscale, valid_scaling
from control_guard import ControlUnavailable
from protocol_trace import TRACE

_log = logging.getLogger(__name__)


class CommandReadbackMismatch(IOError):
    """Fresh command bytes differ; a retry may write again while it still owns control."""


class _ReplyGuard:
    """A snap7 client that is not used again once a reply is late.

    snap7 does not match a reply to its request, and python-snap7 pads or cuts the bytes to the
    requested size. After one receive timeout every later request therefore reads the answer to the
    one before it, and the length check cannot see it: BT and ET swap once, then BT reads 0.0 until
    the reconnect (FC-H). Only a new connection drops the late reply.
    """

    def __init__(self, client: Any) -> None:
        self._client = client
        self.lost = False

    def __getattr__(self, name: str) -> Any:
        return getattr(self._client, name)

    def get_connected(self) -> bool:
        return not self.lost and self._client.get_connected()

    def get_cpu_state(self) -> Any:
        return self._exchange(self._client.get_cpu_state)

    def db_read(self, *args: Any) -> Any:
        return self._exchange(self._client.db_read, *args)

    def read_area(self, *args: Any) -> Any:
        return self._exchange(self._client.read_area, *args)

    def db_write(self, *args: Any) -> Any:
        return self._exchange(self._client.db_write, *args)

    def write_area(self, *args: Any) -> Any:
        return self._exchange(self._client.write_area, *args)

    def write_area_after_loss(self, *args: Any) -> None:
        """Send a whole value on a lost connection. Its bytes do not depend on any reply."""
        self._client.write_area(*args)

    def renew(self, *address: Any) -> None:
        """Open a new connection with the same client. The late reply goes with the old one."""
        self._client.disconnect()
        self._client.connect(*address)
        time.sleep(0.2)  # as in connect()
        self.lost = False

    def _exchange(self, request: Callable[..., Any], *args: Any) -> Any:
        if self.lost:
            raise ReplyTimedOut("S7 connection dropped after a reply timed out")
        started = time.monotonic()
        try:
            result = request(*args)
        except Exception as exc:
            if self._late(started) or any(term in str(exc).lower() for term in ("timed out", "timeout", "recv")):
                self.lost = True
                raise ReplyTimedOut(f"S7 reply timed out: {exc}") from exc
            raise
        # Reads raise on an error code. Writes return it.
        if type(result) is int and result != 0 and self._late(started):
            self.lost = True
            raise ReplyTimedOut(f"S7 write reply timed out: code {result:#x}")
        return result

    @staticmethod
    def _late(started: float) -> bool:
        # The driver's own clock ticks in about 16 ms steps, so its timeout can end slightly early.
        return time.monotonic() - started >= 0.9 * config.S7_RECV_TIMEOUT_MS / 1000.0


def _is_lost(plc: Any) -> bool:
    return isinstance(plc, _ReplyGuard) and plc.lost


def _client_alive(plc: Any, diagnostics: S7Diagnostics | None = None) -> bool:
    """클라이언트가 살아있는 PLC에 붙어 있는지 확인 (네트워크 왕복 포함).

    get_connected()는 peer가 끊은 뒤에도 True를 돌려줄 수 있어(snap7 버그)
    CPU 상태 조회가 신뢰할 수 있는 신호다 — Artisan s7port.py 기준.
    비싸므로 connect 검증과 /status에서만 쓴다. 읽기 경로에서는 쓰지 않는다.
    """
    try:
        if diagnostics is not None:
            if plc is None or not diagnostics.call("connection_state", plc.get_connected):
                diagnostics.update(cpu_validation="disconnected")
                return False
            state = str(diagnostics.call("cpu_state", plc.get_cpu_state))
            diagnostics.update(cpu_validation="run" if state == "S7CpuStatusRun" else "not_run")
            return state == "S7CpuStatusRun"
        return (
            plc is not None
            and plc.get_connected()
            and str(plc.get_cpu_state()) == "S7CpuStatusRun"
        )
    except Exception:
        if diagnostics is not None:
            diagnostics.update(cpu_validation="error")
        return False


def _probe_tcp(host: str, port: int, timeout: float) -> None:
    """snap7 전 TCP 프로브 — Artisan s7port.connect()의 isOpen()과 같은 자리.

    도달 불가 IP에서 Cli_ConnectTo는 커널 SYN 타임아웃(macOS 75s)까지 블로킹되고
    PingTimeout(750ms)은 connect에 적용되지 않는다(실측). 소켓 예외는 그대로 올린다 —
    manager._format_connection_error가 refused/timed out/unreachable을 분류한다.
    """
    with socket.create_connection((host, port), timeout=timeout):
        pass


# Channels are read in byte blocks, as Artisan's S7 optimizer and Cropster's Giesen driver do. By
# default only touching bytes merge (Artisan min_blocks). A preset whose Artisan file sets
# fetch_max_blocks reads one range per DB, gaps included, up to 100 bytes (Artisan max_blocks).
# Merging and failure counting live in adapters.block_plan, shared with Modbus.
# Artisan s7port.MAX_REGISTER_SEGMENT. Fits the smallest negotiated PDU (222 data bytes).
_BLOCK_MAX_BYTES = 100

_Block = Block  # area, db, first byte, byte count


def _channel_span(ch: dict[str, Any]) -> tuple[int, int, int, int]:
    """area, db, first byte, byte count of one read channel. Merkers have no DB."""
    area = ch.get("area", 6)
    return area, ch["db"] if area == 6 else 0, ch["offset"], 4 if ch.get("type", 0) == 1 else 2


def plan_blocks(channels: list[dict[str, Any]], fetch_max_blocks: bool = False) -> dict[tuple[int, int, int], _Block]:
    """Map each channel to the byte range that covers it and its neighbours in the same DB.

    Only touching bytes merge, unless fetch_max_blocks: then the bytes between channels are read
    too, as the preset's Artisan file does. A channel with no neighbour stays a single read.
    """
    groups: dict[tuple[int, int], set[tuple[int, int]]] = {}
    for ch in channels:
        area, db, offset, size = _channel_span(ch)
        groups.setdefault((area, db), set()).add((offset, size))
    return _merge_spans(groups, _BLOCK_MAX_BYTES, fetch_max_blocks)


class S7Adapter:
    """
    Siemens S7 PLC 어댑터 (Giesen, Probat S7 모델).
    python-snap7 직접 사용 (extern/s7port.py는 Qt에 깊게 결합돼 있어 사용 불가).

    channels: roaster_registry의 "channels" 배열 (읽기 전용)
      [{"role": "BT"|"ET"|"heater"|"fan", "db": N, "offset": N, "area": 6, "type": 0|1, "div": 0|1|2}, ...]
    type: 0=int (2 bytes), 1=float (4 bytes)
    area: Artisan 번호. 6=DB (db_read). 3=MK merkers (read_area). 생략은 6.
    div:  0=raw, 1=÷10, 2=÷100

    write_map: roaster_registry의 "write_map" (쓰기 전용, role → spec + min/max)
      읽기 채널과 셀이 다르다. Giesen은 heater 피드백 DB2.48 / 세트포인트 DB2.14.
      write_map에 없는 role은 쓰지 않는다(= 해당 머신 쓰기 미지원).

    snap7은 동기 API → run_in_executor로 이벤트 루프 블로킹 방지.
    read_retries=1, min_request_interval=0.04s (40ms) — artisan s7port.py 기준.
    """

    # INT16 인코딩 한계 — 스케일링 후 이 범위를 넘으면 랩어라운드로 엉뚱한 값이 써진다.
    _INT16_MIN = -32768
    _INT16_MAX = 32767

    def __init__(
        self,
        host: str = "127.0.0.1",
        port: int = 102,
        rack: int = 0,
        slot: int = 0,
        channels: list[dict[str, Any]] | None = None,
        write_map: dict[str, dict[str, Any]] | None = None,
        control_session: dict[str, Any] | None = None,
        fetch_max_blocks: bool = False,
        **_: Any,
    ) -> None:
        self._host = host
        self._port = port
        self._rack = rack
        self._slot = slot
        self._channels = channels or []
        self._validate_channels()
        self._write_map = write_map or {}
        # {db, offset, bit, value, release?, active_bit?}. 첫 제어 명령부터 읽을 때마다 다시 쓴다.
        # 기록만 하는 연결은 이 비트를 건드리지 않아 기계 조작권을 가져가지 않는다.
        self._control_session = control_session
        self._control_session_held = False
        self._plc: Any = None
        # snap7 클라이언트는 스레드 세이프하지 않다. read()의 asyncio.wait_for 타임아웃은
        # executor 스레드를 중단시키지 못하므로(manager H7), 타임아웃 직후 들어온 쓰기가
        # 아직 살아있는 읽기와 같은 클라이언트를 동시에 건드릴 수 있다 → 스레드 락으로 직렬화.
        self._io_lock = threading.Lock()
        # 세션 에폭. disconnect마다 +1 — snap7.connect()는 중단 불가라 취소된 연결
        # 시도가 executor 스레드에서 뒤늦게 완료될 수 있다. 바인딩 직전 에폭이
        # 다르면 그 클라이언트는 유령이므로 destroy하고 버린다.
        self._session: int = 0
        self._read_retries: int = 1
        self._min_interval: float = config.S7_MIN_REQUEST_INTERVAL
        self._last_request_ts: float = 0.0
        # 채널 캐시 — connect() 시 한 번만 계산
        self._bt_ch: dict[str, Any] | None = None
        self._et_ch: dict[str, Any] | None = None
        self._hp_ch: dict[str, Any] | None = None
        self._fc_ch: dict[str, Any] | None = None
        self._drum_ch: dict[str, Any] | None = None
        self._extra_channels = [
            channel
            for channel in self._channels
            if channel.get("role") not in {"BT", "ET", "heater", "fan", "drum"}
        ]
        self._extra_cursor = 0
        # Filled at connect(), like the channel cache. Empty = every channel on its own.
        self._fetch_max_blocks = fetch_max_blocks is True
        self._block_reads = BlockReads()

    def _validate_channels(self) -> None:
        if len(self._channels) > 128:
            raise ValueError("S7 channels supports at most 128 channels")
        roles: set[str] = set()
        for channel in self._channels:
            if not isinstance(channel, dict):
                raise ValueError("S7 channel must be an object")
            role = channel.get("role")
            if not isinstance(role, str) or not role or len(role) > 64 or role in roles:
                raise ValueError("S7 channel role must be unique and up to 64 characters")
            roles.add(role)
            for field, low, high in (
                ("db", 0, 65535),
                ("offset", 0, 2147483647),
                ("type", 0, 1),
                ("div", 0, 9),
            ):
                value = channel.get(field, 0 if field in {"type", "div"} else None)
                if isinstance(value, bool) or not isinstance(value, int) or not low <= value <= high:
                    raise ValueError(
                        f"S7 channel {role}.{field} must be an integer from {low} to {high}"
                    )
            if not valid_scaling(channel):
                raise ValueError(f"S7 channel {role}.multiplier must be finite and nonzero, raw_offset finite")
            compensation = channel.get("compensation", 0)
            if (
                isinstance(compensation, bool)
                or not isinstance(compensation, (int, float))
                or not math.isfinite(compensation)
                or not -1_000_000 <= compensation <= 1_000_000
            ):
                raise ValueError(f"S7 channel {role}.compensation must be finite")
            if "preserve_precision" in channel and not isinstance(
                channel["preserve_precision"], bool
            ):
                raise ValueError(f"S7 channel {role}.preserve_precision must be boolean")
            if channel.get("type", 0) == 1 and channel["offset"] > 2147483643:
                raise ValueError(f"S7 channel {role}.offset cannot fit a REAL value")
            for field in ("label", "unit"):
                if field in channel and (
                    not isinstance(channel[field], str) or len(channel[field]) > 1024
                ):
                    raise ValueError(
                        f"S7 channel {role}.{field} must be a string up to 1024 characters"
                    )
            area = channel.get("area", 6)
            if isinstance(area, bool) or not isinstance(area, int) or area not in (3, 6):
                raise ValueError(f"S7 channel {role}.area must be 3 (MK) or 6 (DB)")

    async def connect(self) -> None:
        import snap7  # type: ignore[import]

        if not self._channels:
            raise ValueError("channels가 비어 있음. roaster_registry 확인 필요.")

        session = self._session
        diagnostics = S7Diagnostics("connect")

        def _connect() -> None:
            diagnostics.call("tcp_probe", _probe_tcp, self._host, self._port, config.S7_PROBE_TIMEOUT_S)
            client = diagnostics.call("client_create", snap7.client.Client)
            # RecvTimeout 기본 3s → config 값. PLC가 응답 없이 hang하면 manager의
            # wait_for(3s)는 만료돼도 snap7 동기 호출이 잡은 executor 스레드는
            # 남는다 — 폴링마다 쌓이지 않게 블로킹 상한을 짧게 제한.
            diagnostics.call("configure", client.set_param, snap7.type.Parameter.RecvTimeout, config.S7_RECV_TIMEOUT_MS)
            diagnostics.call("connect", client.connect, self._host, self._rack, self._slot, self._port)
            time.sleep(0.2)  # Artisan: wait after connect for slow PLCs
            # 바인딩은 반드시 락 안에서 — 무락 재바인딩이면 락을 기다리던 구 세션
            # read가 깨어나 새 클라이언트를 읽고 그 결과가 새 연결에 귀속된다.
            # 에폭 검사도 여기(executor 스레드)에 있어야 한다. await 뒤에 두면
            # 취소된 코루틴이 아예 재개되지 않아 클라이언트가 그대로 샌다.
            if not diagnostics.call("lock", self._io_lock.acquire, timeout=config.S7_TEARDOWN_LOCK_TIMEOUT_S):
                client.destroy()
                raise ConnectionError("이전 S7 세션이 정리되지 않아 연결할 수 없습니다.")
            try:
                if session != self._session:  # 그 사이 disconnect/취소됨
                    client.disconnect()
                    client.destroy()
                    raise ConnectionError("연결 시도가 취소되었습니다.")
                self._plc = plc = _ReplyGuard(client)
                # 취소돼도 executor는 계속 돈다 — CPU 조회 중 destroy되지 않게 같은 락을 유지한다.
                if not _client_alive(plc, diagnostics):
                    raise ConnectionError(
                        f"S7 연결 실패: {self._host}:{self._port} (rack={self._rack}, slot={self._slot})"
                    )
                if session != self._session or self._plc is not plc:
                    raise ConnectionError("연결 시도가 취소되었습니다.")
            finally:
                self._io_lock.release()

        await diagnostics.run(_connect)
        self._bt_ch = next((c for c in self._channels if c.get("role") == "BT"), None)
        self._et_ch = next((c for c in self._channels if c.get("role") == "ET"), None)
        self._hp_ch = next((c for c in self._channels if c.get("role") == "heater"), None)
        self._fc_ch = next((c for c in self._channels if c.get("role") == "fan"), None)
        self._drum_ch = next((c for c in self._channels if c.get("role") == "drum"), None)
        self._plan_blocks()
        _log.info("S7Adapter connected: %s:%d", self._host, self._port)

    async def disconnect(self) -> None:
        # 1) 에폭 +1 — 진행 중인 connect가 뒤늦게 완료돼도 바인딩되지 않는다 (#208).
        # 2) _plc = None을 락보다 먼저 — 새 I/O를 즉시 차단한다(GIL 하 원자적).
        #    이 덕에 재연결 disconnect가 좀비 read 뒤에서 기다리지 않는다.
        self._session += 1
        plc = self._plc
        self._plc = None
        held, self._control_session_held = self._control_session_held, False

        def _teardown() -> None:
            if plc is None:
                return
            # 락 없이 destroy()하면 다른 executor 스레드가 db_read 중인 클라이언트를
            # 해제해버린다 — 락을 도입한 이유가 정확히 이 경우다.
            if not self._io_lock.acquire(timeout=config.S7_TEARDOWN_LOCK_TIMEOUT_S):
                # 사용 중인 클라이언트를 destroy()하면 네이티브 크래시 위험이 있다.
                # 참조를 포기하면 snap7 Client.__del__이 결국 정리한다.
                _log.warning(
                    "S7 disconnect: %.1fs 내 I/O 락을 얻지 못해 클라이언트 참조를 포기합니다.",
                    config.S7_TEARDOWN_LOCK_TIMEOUT_S,
                )
                return
            try:
                claimed = held
                if self._plc is None:
                    # A command that passed its session check just before this disconnect can mark its
                    # claim after `held` was taken. It has finished now that the lock is ours.
                    claimed, self._control_session_held = held or self._control_session_held, False
                spec = self._control_session
                if claimed and spec is not None and "release" in spec:
                    try:
                        if _is_lost(plc):
                            # The release rewrites a byte it has just read, so it needs a connection
                            # without the late reply. This may be the last chance to hand control back.
                            _probe_tcp(self._host, self._port, config.S7_PROBE_TIMEOUT_S)
                            plc.renew(self._host, self._rack, self._slot, self._port)
                        if plc.get_connected():
                            self._write_session_bit(plc, spec, spec["release"])
                    except Exception:
                        _log.warning("S7 control session release failed", exc_info=True)
                try:
                    plc.disconnect()
                except Exception:
                    _log.exception("S7 plc.disconnect() failed during teardown")
                    pass
                try:
                    plc.destroy()
                except Exception:
                    _log.exception("S7 plc.destroy() failed during teardown")
                    pass
            finally:
                self._io_lock.release()

        loop = asyncio.get_running_loop()
        await loop.run_in_executor(None, _teardown)
        self._bt_ch = self._et_ch = self._hp_ch = self._fc_ch = self._drum_ch = None

    def _throttle(self) -> None:
        """요청 간 최소 간격(40ms) 보장. 스레드에서 호출."""
        elapsed = time.monotonic() - self._last_request_ts
        if elapsed < self._min_interval:
            time.sleep(self._min_interval - elapsed)
        self._last_request_ts = time.monotonic()

    def _write_session_bit(
        self, plc: Any, spec: dict[str, Any], value: bool, before_write: Callable[[], None] | None = None,
    ) -> bytearray:
        """같은 바이트의 다른 비트를 보존한다. 쓰기 전 바이트를 돌려준다. 락 안에서 호출."""
        from snap7.util.setters import set_bool

        db, offset = spec["db"], spec["offset"]
        self._throttle()
        before = bytearray(plc.db_read(db, offset, 1))
        if len(before) != 1:
            raise IOError(f"S7 읽기 응답 크기 불일치: {len(before)} != 1")
        payload = bytearray(before)
        set_bool(payload, 0, spec["bit"], bool(value))
        self._throttle()
        if before_write is not None:
            before_write()
        TRACE.record("tx", "s7", f"session bit db={db} offset={offset} bit={spec['bit']} value={value}", bytes(payload))
        plc.db_write(db, offset, payload)
        return before

    def _begin_control_session(self, plc: Any, check_current: Callable[[], None]) -> None:
        """제어 쓰기 전에 원격 허용을 요청하고, 활성 비트가 있으면 켜질 때까지 기다린다. 락 안에서 호출."""
        from snap7.util.getters import get_bool

        spec = self._control_session
        if spec is None:
            return
        check_current()

        def claim() -> None:
            # Held from the write on, even if its reply is lost: the bit may be set. A disconnect during
            # the read before it saw no claim, so the write must not follow it.
            check_current()
            self._control_session_held = True

        before = self._write_session_bit(plc, spec, spec["value"], before_write=claim)
        active = spec.get("active_bit")
        if active is None or get_bool(before, 0, active):
            return
        deadline = time.monotonic() + config.S7_CONTROL_SESSION_WAIT_S
        while time.monotonic() < deadline:
            check_current()
            self._throttle()
            if get_bool(bytearray(plc.db_read(spec["db"], spec["offset"], 1)), 0, active):
                return
        raise ControlUnavailable("머신이 원격 제어를 허용하지 않았습니다. 조작반에서 원격 제어를 켜고 다시 시도하세요.")

    def _refresh_control_session(self, plc: Any, deadline: float) -> None:
        spec = self._control_session
        if spec is None or not self._control_session_held or time.monotonic() + 2 * self._attempt_cost() > deadline:
            return
        try:
            self._write_session_bit(plc, spec, spec["value"])
        except Exception as exc:
            _log.warning("S7 control session refresh failed: %s", exc)

    def _attempt_cost(self) -> float:
        """한 번의 db_read/db_write가 최악의 경우 잡아먹는 시간(초)."""
        return self._min_interval + config.S7_RECV_TIMEOUT_MS / 1000.0

    def _plan_blocks(self) -> None:
        self._block_reads.replan(plan_blocks(self._channels, self._fetch_max_blocks))

    def _read_bytes(
        self, plc: Any, area: int, db: int, offset: int, size: int, role: str,
        diagnostics: S7Diagnostics | None, attempt: int,
    ) -> bytearray:
        """One read on the wire, after the request spacing."""
        self._throttle()
        details = {"db": db, "offset": offset, "size": size, "attempt": attempt}
        if area == 3:
            from snap7.type import Area

            TRACE.record("tx", "s7", f"read_area MK offset={offset} size={size} role={role}")
            raw = (diagnostics.call("read", plc.read_area, Area.MK, 0, offset, size, details=details)
                   if diagnostics else plc.read_area(Area.MK, 0, offset, size))
            ba = bytearray(raw)
            TRACE.record("rx", "s7", f"read_area MK offset={offset} role={role}", bytes(ba))
        else:
            TRACE.record("tx", "s7", f"db_read db={db} offset={offset} size={size} role={role}")
            ba = bytearray(diagnostics.call("read", plc.db_read, db, offset, size, details=details)
                           if diagnostics else plc.db_read(db, offset, size))
            TRACE.record("rx", "s7", f"db_read db={db} offset={offset} role={role}", bytes(ba))
        if len(ba) != size:
            raise IOError(f"S7 읽기 응답 크기 불일치: {len(ba)} != {size}")
        return ba

    def _from_block(
        self, ch: dict[str, Any], plc: Any, blocks: dict[_Block, Any], deadline: float | None,
        diagnostics: S7Diagnostics | None,
    ) -> bytearray | Exception | None:
        """This channel's bytes out of its block, read once per read().

        None: the channel has no block, or no budget is left to fetch it. An exception: the block
        failed in this read().
        """
        area, db, offset, size = _channel_span(ch)
        block = self._block_reads.block_for((area, db, offset))
        if block is None:
            return None
        if block not in blocks:
            if deadline is not None and time.monotonic() + self._attempt_cost() > deadline:
                return None
            try:
                blocks[block] = self._read_bytes(plc, area, block[1], block[2], block[3], "block", diagnostics, 1)
            except Exception as exc:
                TRACE.record("err", "s7", f"block db={block[1]} offset={block[2]} size={block[3]}: {exc}")
                _log.warning(
                    "S7 block read failed, reading its channels one by one: db=%d offset=%d size=%d — %s",
                    block[1], block[2], block[3], exc,
                )
                blocks[block] = exc
        return BlockReads.part(blocks[block], block, offset, size)

    def _settle_blocks(self, blocks: dict[_Block, Any]) -> None:
        """Count each block's result for this read(), whether the read itself went through or not."""
        for block, failures in self._block_reads.settle(blocks):
            _log.warning(
                "S7 block db=%d offset=%d size=%d failed %d reads in a row; "
                "its channels are read one by one until reconnect",
                block[1], block[2], block[3], failures,
            )

    def _read_channel_sync(
        self,
        ch: dict[str, Any],
        plc: Any,
        deadline: float | None = None,
        *,
        preserve_precision: bool = False,
        diagnostics: S7Diagnostics | None = None,
        blocks: dict[_Block, Any] | None = None,
    ) -> float:
        """스레드에서 실행. snap7 db_read → float 변환. retry 포함.

        plc는 인자로 받는다 — self._plc를 시도마다 다시 보면 그 사이 disconnect가
        None을 넣어 AttributeError가 난다. 한 번의 read는 한 클라이언트만 본다.

        deadline(벽시계)이 주어지면 남은 예산이 1회분에 못 미칠 때 시도를 멈춘다.
        상한이 채널 수와 무관하게 고정되므로 6채널 머신이 추가돼도 예산이 안 깨진다.

        blocks: this read()'s block results. With it, the first attempt takes the value from the
        channel's block. A failed block uses up that first attempt when a retry is left, so a dead
        PLC still costs the same number of requests as before.
        """
        from snap7.util.getters import get_real, get_int  # type: ignore[import]

        db: int = ch["db"]
        offset: int = ch["offset"]
        area: int = ch.get("area", 6)  # 6=DB, 3=MK (Artisan s7port.areas)
        ch_type: int = ch.get("type", 0)  # 0=int(2B), 1=float(4B)
        div: int = ch.get("div", 0)
        temp_mode: str = ch.get("mode", "C")
        compensation: float = ch.get("compensation", 0)
        size = 4 if ch_type == 1 else 2

        planned = self._from_block(ch, plc, blocks, deadline, diagnostics) if blocks is not None else None
        role = ch.get("role", "?")
        last_exc: Exception = RuntimeError("S7 읽기 실패")
        attempted = False
        per_attempt = self._attempt_cost()
        for attempt in range(self._read_retries + 1):
            from_block = attempt == 0 and (
                isinstance(planned, bytearray) or (isinstance(planned, Exception) and self._read_retries > 0)
            )
            if not from_block and deadline is not None and time.monotonic() + per_attempt > deadline:
                if attempted:
                    break  # retry 여유 없음 — 직전 실패를 그대로 올린다
                if diagnostics is not None:
                    diagnostics.update(stage="read_budget", db=db, offset=offset)
                raise TimeoutError(
                    f"S7 읽기 예산 소진: db={db} offset={offset} — PLC 응답 없음"
                )
            attempted = True
            try:
                if from_block:
                    if isinstance(planned, Exception):
                        raise planned
                    ba = planned
                else:
                    ba = self._read_bytes(plc, area, db, offset, size, role, diagnostics, attempt + 1)
                if diagnostics is not None:
                    diagnostics.update(stage="decode", db=db, offset=offset)
                value = float(get_real(ba, 0) if ch_type == 1 else get_int(ba, 0))
                value /= 10.0 ** div
                value = unscale(value, ch)
                if temp_mode == "F":
                    value = (value - 32.0) * 5.0 / 9.0
                value += compensation
                if not math.isfinite(value):
                    raise ValueError("decoded S7 value is not finite")
                preserve_precision = preserve_precision or ch.get("preserve_precision", False)
                if not preserve_precision and ch.get("unit") not in ("%", "Pa", "Hz", "RPM"):
                    value = round(value, 1)
                TRACE.record(
                    "info", "s7",
                    f"decoded role={role} type={'REAL' if ch_type == 1 else 'INT'} "
                    f"div={div} mode={temp_mode}",
                    value,
                )
                return value
            except ReplyTimedOut:
                raise  # a retry here would read the late reply
            except Exception as exc:
                last_exc = exc
                TRACE.record("err", "s7", f"db={db} offset={offset} attempt={attempt + 1}: {exc}")
                _log.warning("S7 읽기 실패 (attempt %d/%d): db=%d offset=%d — %s",
                             attempt + 1, self._read_retries + 1, db, offset, exc)
        raise last_exc

    async def read(self) -> Reading:
        # 여기서는 핸들 유무만 확인한다. 실제 연결 검사(_client_alive)는 get_cpu_state()
        # 네트워크 왕복이라 이벤트 루프에서 하면 PLC 다운 시 aiohttp 전체가 멈춘다 (H5).
        if self._plc is None:
            raise ConnectionError("S7 PLC가 연결되지 않음")

        # 예산 시작은 락 획득 **이전** — 락 대기까지 상한에 포함해야
        # "executor 스레드가 manager의 wait_for 만료 전에 락을 놓는다"가 성립한다.
        deadline = time.monotonic() + config.S7_READ_BUDGET_S
        diagnostics = S7Diagnostics("read")

        def _read_all() -> tuple[
            float,
            float,
            float | None,
            float,
            float,
            list[dict[str, str | float | None]],
        ]:
            if not diagnostics.call("lock", self._io_lock.acquire, timeout=config.S7_IO_LOCK_TIMEOUT_S):
                raise TimeoutError("S7 I/O 락 획득 실패 — 이전 요청이 아직 진행 중입니다.")
            # Each block is requested when its first channel is read, so the order on the wire
            # stays BT, ET, feedback, optional.
            blocks: dict[_Block, Any] = {}
            try:
                plc = self._plc
                if plc is None:
                    raise ConnectionError("S7 PLC가 연결되지 않음")
                # get_connected()는 로컬 필드 확인(무비용)이라 읽기 경로에 둬도 된다.
                # 거짓 양성이 가능하므로 진짜 판정이 아니라 성능 가드일 뿐이다 —
                # 실제 판정은 아래 db_read 실패가 한다. (get_cpu_state는 왕복이라 제외)
                if _is_lost(plc):  # timed out on an optional channel or a command since the last read
                    raise ReplyTimedOut("S7 connection dropped after a reply timed out")
                if not plc.get_connected():
                    raise ConnectionError("S7 PLC가 연결되지 않음")
                bt = self._read_channel_sync(self._bt_ch, plc, deadline, diagnostics=diagnostics, blocks=blocks) if self._bt_ch else -1.0
                et = self._read_channel_sync(self._et_ch, plc, deadline, diagnostics=diagnostics, blocks=blocks) if self._et_ch else -1.0
                hp = self._read_channel_sync(self._hp_ch, plc, deadline, diagnostics=diagnostics, blocks=blocks) if self._hp_ch else None
                fc = self._read_channel_sync(self._fc_ch, plc, deadline, diagnostics=diagnostics, blocks=blocks) if self._fc_ch else 0.0
                drum = self._read_channel_sync(self._drum_ch, plc, deadline, diagnostics=diagnostics, blocks=blocks) if self._drum_ch else 0.0
                self._refresh_control_session(plc, deadline)
                values: dict[str, float | None] = {}
                start = (
                    self._extra_cursor % len(self._extra_channels)
                    if self._extra_channels
                    else 0
                )
                if self._extra_channels:
                    self._extra_cursor = (start + 1) % len(self._extra_channels)
                for channel in [
                    *self._extra_channels[start:],
                    *self._extra_channels[:start],
                ]:
                    if time.monotonic() + self._attempt_cost() > deadline:
                        break
                    role = channel["role"]
                    try:
                        value = self._read_channel_sync(
                            channel, plc, deadline, preserve_precision=True, diagnostics=diagnostics,
                            blocks=blocks,
                        )
                    except Exception as exc:
                        value = None
                        _log.warning("Optional S7 channel %s unavailable: %s", role, exc)
                    values[role] = value
                extra_readings = [
                    {
                        "id": channel["role"],
                        "label": channel.get("label") or channel["role"],
                        "unit": channel.get("unit", ""),
                        "value": values.get(channel["role"]),
                        **({"record_only": True} if channel.get("record_only") else {}),
                    }
                    for channel in self._extra_channels
                ]
                return bt, et, hp, fc, drum, extra_readings
            finally:
                self._settle_blocks(blocks)
                self._io_lock.release()

        bt, et, hp, fc, drum, extra_readings = await diagnostics.run(_read_all)
        return Reading(
            bt=bt,
            et=et,
            heater=hp,
            fan=fc,
            drum=drum,
            timestamp=time.monotonic(),
            extra_readings=extra_readings,
        )

    async def read_raw_channel(self, role: str) -> float | None:
        """읽기 채널 하나만 조회. heater 피드백(Giesen DB2.48)처럼 Reading에 담기지 않는
        값을 확인하는 용도. 미연결/미매핑이면 None."""
        ch = next((c for c in self._channels if c.get("role") == role), None)
        if ch is None or self._plc is None:
            return None

        deadline = time.monotonic() + config.S7_READ_BUDGET_S
        diagnostics = S7Diagnostics("read_raw")

        def _read_one() -> float:
            if not diagnostics.call("lock", self._io_lock.acquire, timeout=config.S7_IO_LOCK_TIMEOUT_S):
                raise TimeoutError("S7 I/O 락 획득 실패 — 이전 요청이 아직 진행 중입니다.")
            try:
                # 락 밖의 사전 검사와 여기 사이에 disconnect가 끼어들 수 있다
                plc = self._plc
                if plc is None:
                    raise ConnectionError("S7 PLC가 연결되지 않음")
                return self._read_channel_sync(ch, plc, deadline, diagnostics=diagnostics)
            finally:
                self._io_lock.release()

        return await diagnostics.run(_read_one)

    async def door_probe(
        self, write: int | None, *, is_current: Callable[[], bool] | None = None,
        write_gate: Callable[[bool], None] | None = None,
    ) -> dict[str, Any]:
        if write is None:
            return await self._read_actuator_probe("discharge_open", 2, 82, 6)
        if write not in (1, 2, 5, 6):
            raise ValueError("W60A door command must be 1, 2, 5, or 6")
        return await self._write_actuator_commands(((2, 30, write, None),), is_current=is_current, write_gate=write_gate)

    async def cooling_fan_probe(self, on: bool | None, *, bit_only: bool = False) -> dict[str, Any]:
        if on is None:
            return await self._read_actuator_probe("cool_fan", 3, 0, 0)
        if bit_only:  # classic Giesen (W30A.aset etc.): setDBbool(3,0,0,x)
            return await self._write_actuator_commands(((3, 0, on, 0),), "cool_fan")
        return await self._write_actuator_commands(
            ((2, 30, 8 if on else 10, None), (3, 0, on, 0), (2, 30, 0, None)),
            "cool_fan",
        )

    async def stirrer_probe(self, on: bool | None, *, bit_only: bool = False) -> dict[str, Any]:
        if bit_only:  # classic Giesen: setDBbool(3,0,1,x). No read probe: this stirrer bit is not DB2.83.1.
            if on is None:
                raise ValueError("classic Giesen stirrer has no read probe")
            return await self._write_actuator_commands(((3, 0, on, 1),), "stirrer")
        if on is None:
            return await self._read_actuator_probe("stirrer", 2, 83, 1)
        return await self._write_actuator_commands(
            ((2, 30, 7 if on else 9, None), (2, 83, on, 1), (2, 30, 0, None)),
            "stirrer",
        )

    async def _write_actuator_commands(
        self,
        commands: tuple[tuple[int, int, int | bool, int | None], ...],
        bit_name: str | None = None,
        *, is_current: Callable[[], bool] | None = None,
        write_gate: Callable[[bool], None] | None = None,
    ) -> dict[str, Any]:
        """W60A.aset commands: Artisan writeInt/writeBool RMW, one lock per command.

        is_current is liveness only and is checked again after the write. write_gate(stamp) may refuse and
        runs only before the write, so a command that reached write_area is never refused after the fact.
        """
        from snap7.type import Area
        from snap7.util.getters import get_bool, get_int
        from snap7.util.setters import set_bool, set_int

        plc, session = self._plc, self._session
        if plc is None:
            raise ConnectionError("S7 PLC가 연결되어 있지 않습니다.")
        diagnostics = S7Diagnostics("actuator")
        diagnostics.update(final_zero_reached=False if len(commands) > 1 else None)
        cancelled = threading.Event()

        def check_session() -> None:
            if self._plc is not plc or self._session != session:
                raise ConnectionError("S7 connection changed during actuator command")
            if is_current is not None and (cancelled.is_set() or not is_current()):
                raise ConnectionError("Replay discharge connection changed before actuator command")

        def execute() -> dict[str, Any]:
            result: dict[str, Any] = {
                # A lone bit write has no DB2.30 command code.
                "wrote": commands[0][2] if commands[0][3] is None else None,
                "command_before": None,
                "command_after": None,
                "command_held": None,
                "discharge_open_before": None,
                "discharge_open_after": None,
            }
            if bit_name is not None:
                result.update({f"{bit_name}_before": None, f"{bit_name}_after": None, f"{bit_name}_held": None})
            first_error: Exception | None = None
            for index, (db, offset, value, bit) in enumerate(commands):
                details = {"command_index": index + 1, "db": db, "offset": offset}
                if not diagnostics.call("lock", self._io_lock.acquire, timeout=config.S7_IO_LOCK_TIMEOUT_S, details=details):
                    raise TimeoutError("S7 I/O 락 대기 시간 초과")
                try:
                    check_session()
                    if write_gate is not None:
                        write_gate(False)
                    try:
                        self._throttle()
                        check_session()
                        if index > 0 and value == 0 and bit is None:
                            # The closing 0 does not depend on the old value. Artisan reads it first, but
                            # a late reply to that read would leave the command word set.
                            payload = bytearray(2)
                        else:
                            size = 2 if bit is None else 1
                            TRACE.record("tx", "s7", f"actuator read_area db={db} offset={offset} size={size}")
                            payload = diagnostics.call("read", plc.read_area, Area.DB, db, offset, size, details=details)
                            TRACE.record("rx", "s7", f"actuator read_area db={db} offset={offset}", bytes(payload))
                            if len(payload) != size:
                                if "first_failure" not in diagnostics.snapshot():
                                    diagnostics.update(first_failure={
                                        "stage": "read_validation", **details,
                                        "error_type": "OSError", "error_code": "short_read",
                                    })
                                raise IOError(f"read_area(DB,{db},{offset},{size}) returned {len(payload)} bytes")
                            if bit is None:
                                if index == 0:
                                    result["command_before"] = int(get_int(payload, 0))
                                set_int(payload, 0, int(value))
                            else:
                                result[f"{bit_name}_before"] = bool(get_bool(payload, 0, bit))
                                set_bool(payload, 0, bit, bool(value))
                            self._throttle()
                            check_session()
                        if write_gate is not None:
                            write_gate(True)
                        TRACE.record("tx", "s7", f"actuator write_area db={db} offset={offset}", bytes(payload))
                        if _is_lost(plc):
                            # Only the closing 0 gets here: a read on a lost connection raises.
                            # Send it unconfirmed.
                            plc.write_area_after_loss(Area.DB, db, offset, payload)
                        else:
                            diagnostics.call("write", plc.write_area, Area.DB, db, offset, payload, details=details)
                            diagnostics.wrote(final_zero=index == len(commands) - 1 and value == 0 and bit is None)
                    except Exception as exc:
                        # Artisan continues subsequent tokens; FC still reports delivery failure after the sequence.
                        if first_error is None:
                            first_error = exc
                        _log.warning("S7 actuator command failed db=%s offset=%s", db, offset, exc_info=True)
                    check_session()
                finally:
                    self._io_lock.release()
            if first_error is not None:
                raise first_error
            return result

        try:
            result = await diagnostics.run(execute)
        except asyncio.CancelledError:
            cancelled.set()
            raise
        result["diagnostics"] = diagnostics.snapshot()
        return result

    async def _read_actuator_probe(self, bit_name: str, db: int, offset: int, bit: int) -> dict[str, Any]:
        """Explicit diagnostics only; command buttons do not add these reads."""
        from snap7.util.getters import get_bool, get_int

        plc, session = self._plc, self._session
        if plc is None:
            raise ConnectionError("S7 PLC가 연결되어 있지 않습니다.")
        diagnostics = S7Diagnostics("actuator_read")

        def read() -> dict[str, Any]:
            if not diagnostics.call("lock", self._io_lock.acquire, timeout=config.S7_IO_LOCK_TIMEOUT_S):
                raise TimeoutError("S7 I/O 락 대기 시간 초과")
            try:
                result: dict[str, Any] = {
                    "wrote": None,
                    "command_held": None,
                    "discharge_open_before": None,
                    "discharge_open_after": None,
                }
                for phase in ("before", "after"):
                    for name, block, start, size in (("command", 2, 30, 2), (bit_name, db, offset, 1)):
                        details = {"phase": phase, "db": block, "offset": start, "size": size}
                        self._throttle()
                        if self._plc is not plc or self._session != session:
                            raise ConnectionError("S7 connection changed during actuator read")
                        TRACE.record("tx", "s7", f"actuator db_read db={block} offset={start} size={size}")
                        payload = diagnostics.call("read", plc.db_read, block, start, size, details=details)
                        TRACE.record("rx", "s7", f"actuator db_read db={block} offset={start}", bytes(payload))
                        if len(payload) != size:
                            diagnostics.update(first_failure={
                                "stage": "read_validation", **details,
                                "error_type": "OSError", "error_code": "short_read",
                            })
                            raise IOError(f"db_read({block},{start},{size}) returned {len(payload)} bytes")
                        result[f"{name}_{phase}"] = (
                            int(diagnostics.call("decode", get_int, payload, 0, details=details))
                            if name == "command" else
                            bool(diagnostics.call("decode", get_bool, payload, 0, bit, details=details))
                        )
                if self._plc is not plc or self._session != session:
                    raise ConnectionError("S7 connection changed during actuator read")
                if bit_name != "discharge_open":
                    result[f"{bit_name}_held"] = None
                return result
            finally:
                self._io_lock.release()

        result = await diagnostics.run(read)
        result["diagnostics"] = diagnostics.snapshot()
        return result

    def _confirm_command_bytes(
        self,
        role: str,
        target: dict[str, Any],
        command_payload: bytearray,
        connection: Any,
        diagnostics: S7Diagnostics | None = None,
    ) -> None:
        """이미 쓴 설정 셀을 새로 읽어 확인한다. 실측 채널이나 캐시는 쓰지 않는다."""
        block_number = target["db"]
        start_byte = target["offset"]
        self._throttle()
        TRACE.record("tx", "s7", f"write_readback db={block_number} offset={start_byte} role={role}")
        observed_payload = bytes(
            diagnostics.call("readback", connection.db_read, block_number, start_byte, len(command_payload),
                             details={"db": block_number, "offset": start_byte})
            if diagnostics else connection.db_read(block_number, start_byte, len(command_payload))
        )
        TRACE.record("rx", "s7", f"write_readback db={block_number} offset={start_byte} role={role}", observed_payload)
        if diagnostics is not None:
            diagnostics.update(
                readback_matched=observed_payload == bytes(command_payload),
                readback_role=role,
                readback_db=block_number,
                readback_offset=start_byte,
                readback_expected_hex=command_payload.hex(),
                readback_observed_hex=observed_payload.hex(),
            )
        if len(observed_payload) != len(command_payload):
            raise IOError(f"S7 설정값 읽기 길이 불일치: role={role}")
        # raw 0(AUTO)을 논리 0으로 clamp해 성공 처리하지 않도록 인코딩 바이트로 비교한다.
        if observed_payload != bytes(command_payload):
            TRACE.record("err", "s7", f"write_readback mismatch role={role}")
            raise CommandReadbackMismatch(f"S7 설정값 확인 불일치: role={role}")

    def _write_channel_sync(
        self, role: str, spec: dict[str, Any], value: float, plc: Any,
        *, confirm_first: bool = False, check_current: Callable[[], None] | None = None,
        diagnostics: S7Diagnostics | None = None,
    ) -> int | float:
        """스레드에서 실행. clamp → div 역스케일 → value_offset → 인코딩 → db_write.

        읽기의 역순이다(읽기는 ÷10^div, 쓰기는 ×10^div).
        verify_readback 맵은 같은 셀을 새로 읽어 인코딩 바이트까지 확인한다.
        반환값은 PLC에 쓴 raw 값이며 실측 화력 확인은 아니다.
        """
        from snap7.util.setters import set_int, set_real  # type: ignore[import]

        if not math.isfinite(value):
            raise ValueError(f"쓰기 값이 유한하지 않음: role={role} value={value}")

        db: int = spec["db"]
        offset: int = spec["offset"]
        ch_type: int = spec.get("type", 0)
        div: int = spec.get("div", 0)

        lo = spec.get("min")
        hi = spec.get("max")
        if lo is not None:
            value = max(float(lo), value)
        if hi is not None:
            value = min(float(hi), value)

        value_offset = spec.get("value_offset", 0)
        if (
            isinstance(value_offset, bool)
            or not isinstance(value_offset, (int, float))
            or not math.isfinite(value_offset)
        ):
            raise ValueError(f"Invalid value_offset: role={role} value_offset={value_offset}")
        scaled = value * 10.0 ** div + value_offset

        raw: int | float
        if ch_type == 1:
            raw = float(scaled)
            command_payload = bytearray(4)
            set_real(command_payload, 0, raw)
        else:
            raw = int(round(scaled))
            if not (self._INT16_MIN <= raw <= self._INT16_MAX):
                raise ValueError(f"INT16 범위 초과: role={role} raw={raw}")
            command_payload = bytearray(2)
            set_int(command_payload, 0, raw)

        if confirm_first and spec.get("verify_readback") is True:
            try:
                self._confirm_command_bytes(role, spec, command_payload, plc, diagnostics)
            except CommandReadbackMismatch:
                # A fresh mismatch permits one resend; read failures do not.
                pass
            else:
                return raw
        if check_current is not None:
            check_current()
        self._throttle()
        TRACE.record(
            "tx", "s7",
            f"db_write db={db} offset={offset} role={role} value={value} raw={raw}",
            bytes(command_payload),
        )
        if check_current is not None:
            check_current()
        if diagnostics is not None:
            diagnostics.call("write", plc.db_write, db, offset, command_payload,
                             details={"db": db, "offset": offset})
            diagnostics.wrote()
        else:
            plc.db_write(db, offset, command_payload)
        if spec.get("verify_readback") is True:
            self._confirm_command_bytes(role, spec, command_payload, plc, diagnostics)
        return raw

    async def control(
        self,
        heater: float | None = None,
        fan: float | None = None,
        drum: float | None = None,
        *,
        _confirm_first: bool = False,
        _is_current: Callable[[], bool] | None = None,
    ) -> None:
        """write_map에 매핑된 role만 PLC에 쓴다.

        write_map에 없는 role은 조용히 무시한다. _plc가 없으면 쓰지 못한 것이므로
        성공으로 빠져나가면 안 된다 — manager가 그걸 200으로 보고한다 (#270).
        """
        requested = {"heater": heater, "fan": fan, "drum": drum}
        targets = [
            (role, self._write_map[role], float(value))
            for role, value in requested.items()
            if value is not None and role in self._write_map
        ]
        if not targets:
            return
        await self._write_targets(
            targets, "retry_control" if _confirm_first else "control",
            confirm_first=_confirm_first, is_current=_is_current,
        )

    async def set_temperature_setpoint(self, value: float, spec: dict[str, Any]) -> None:
        """Machine air temperature SV (Giesen DB2.10). Separate from heater duty, PID and Replay."""
        if not spec or not isinstance(spec.get("db"), int) or not isinstance(spec.get("offset"), int):
            raise ControlUnavailable("이 머신은 온도 설정을 지원하지 않습니다.")
        if not math.isfinite(value) or not spec["min"] <= value <= spec["max"]:
            raise ValueError("온도 설정 범위 밖입니다.")
        await self._write_targets([("temperature_setpoint", spec, float(value))], "temperature_setpoint")

    async def _write_targets(
        self,
        targets: list[tuple[str, dict[str, Any], float]],
        label: str,
        *,
        confirm_first: bool = False,
        is_current: Callable[[], bool] | None = None,
    ) -> None:
        _confirm_first, _is_current = confirm_first, is_current
        if self._plc is None:
            raise ConnectionError("S7 PLC가 연결되지 않음")
        plc = self._plc
        session = self._session

        diagnostics = S7Diagnostics(label)

        def _check_session() -> None:
            if session != self._session or plc is not self._plc:
                raise ConnectionError("S7 제어 중 연결이 변경되었습니다.")
            if _is_current is not None and not _is_current():
                raise ConnectionError("S7 재시도 중 제어권이 변경되었습니다.")

        def _write_all() -> None:
            # One delivery attempt; the caller owns the bounded retry schedule.
            if not diagnostics.call("lock", self._io_lock.acquire, timeout=config.S7_IO_LOCK_TIMEOUT_S):
                raise TimeoutError("S7 I/O 락 획득 실패 — 이전 요청이 아직 진행 중입니다.")
            try:
                # 락을 기다리던 구 연결의 명령이 새 PLC에 쓰이지 않게 한다.
                _check_session()
                self._begin_control_session(plc, _check_session)
                for role, spec, value in targets:
                    self._write_channel_sync(
                        role, spec, value, plc,
                        confirm_first=_confirm_first, check_current=_check_session,
                        diagnostics=diagnostics,
                    )
                    _check_session()
            finally:
                self._io_lock.release()

        await diagnostics.run(_write_all)

    async def retry_control(self, role: str, value: float, is_current: Callable[[], bool]) -> None:
        """Confirm a possibly applied command before deciding whether to send it again."""
        await self.control(**{role: value}, _confirm_first=True, _is_current=is_current)

    @property
    def write_map(self) -> dict[str, dict[str, Any]]:
        """쓰기 가능한 role → spec. 빈 dict면 이 머신은 쓰기 미지원."""
        return self._write_map

    @property
    def connected(self) -> bool:
        """connect 검증과 /status 전용 — get_cpu_state() 왕복을 포함한다.

        읽기 경로에서는 절대 쓰지 않는다(예산 초과의 주범이었다).
        """
        return _client_alive(self._plc)  # await 중 교체될 수 있어 스냅샷으로 넘긴다
