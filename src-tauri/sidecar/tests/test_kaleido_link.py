"""Kaleido 프레임과 세션. 소켓 없이 큐로 기기를 흉내 낸다."""

import asyncio

import pytest

from adapters.kaleido_link import KaleidoLink, frame, parse_status


class QueuePipe:
    def __init__(self) -> None:
        self.sent: asyncio.Queue[str] = asyncio.Queue()
        self.incoming: asyncio.Queue[str] = asyncio.Queue()
        self.closed = False

    async def send_line(self, line: str) -> None:
        await self.sent.put(line)

    async def next_line(self) -> str:
        return await self.incoming.get()

    async def aclose(self) -> None:
        self.closed = True


def test_frame_and_status_line():
    assert frame("PI") == "{[PI]}\n"
    assert frame("TU", "C") == "{[TU C]}\n"
    assert frame("RD", "A0") == "{[RD A0]}\n"

    assert parse_status("not a frame") is None
    assert parse_status("{1}") == {"sid": 1}
    assert parse_status("{1,TU:C}") == {"sid": 1, "TU": "C"}
    parsed = parse_status("{1,BT:180.5,ET:200,HP:0,FC:30.2,RC:10}")
    assert parsed == {"sid": 1, "BT": 180.5, "ET": 200.0, "HP": 0, "FC": 30, "RC": 10}


async def _script(pipe: QueuePipe, rounds: list[tuple[str, str]]) -> None:
    for command, reply in rounds:
        got = await asyncio.wait_for(pipe.sent.get(), 1)
        assert got == command
        await pipe.incoming.put(reply)


async def test_session_handshakes_then_samples_and_closes():
    pipe = QueuePipe()

    async def opener(**_: object) -> QueuePipe:
        return pipe

    link = KaleidoLink(opener)
    script = asyncio.create_task(
        _script(
            pipe,
            [
                ("{[PI]}\n", "{1}"),
                ("{[TU C]}\n", "{1,TU:C}"),
                ("{[SC AR]}\n", "{1,SC:AR}"),
                ("{[RD A0]}\n", "{1,BT:181.2,ET:210,HP:0,FC:40,RC:12}"),
                ("{[CL AR]}\n", "{1,SN:k}"),
            ],
        )
    )

    await link.start_session(unit="C", host="127.0.0.1", port=80, path="ws", serial=None)
    for _ in range(50):
        if link.snapshot().get("TU") == "C":
            break
        await asyncio.sleep(0.02)
    assert link.snapshot()["sid"] == 1
    assert link.snapshot()["TU"] == "C"

    assert await link.read_temperatures() == (181.2, 210.0)
    assert link.snapshot()["HP"] == 0

    await link.shutdown()
    await script
    assert pipe.closed is True

    with pytest.raises(ConnectionError):
        await link.read_temperatures()


async def test_unanswered_close_still_releases_the_pipe():
    pipe = QueuePipe()

    async def opener(**_: object) -> QueuePipe:
        return pipe

    link = KaleidoLink(opener)
    script = asyncio.create_task(
        _script(
            pipe,
            [
                ("{[PI]}\n", "{1}"),
                ("{[TU C]}\n", "{1,TU:C}"),
                ("{[SC AR]}\n", "{1,SC:AR}"),
            ],
        )
    )
    await link.start_session(unit="C", host="127.0.0.1", port=80, path="ws", serial=None)
    for _ in range(50):
        if link.snapshot().get("TU") == "C":
            break
        await asyncio.sleep(0.02)
    await script

    await link.shutdown()
    assert pipe.closed is True
    close_frame = await asyncio.wait_for(pipe.sent.get(), 1)
    assert close_frame == "{[CL AR]}\n"


class LingeringPipe(QueuePipe):
    """지정한 호출이 취소를 받고도 정리에 시간을 쓴다."""

    def __init__(self, slow: str) -> None:
        super().__init__()
        self.slow = slow
        self.waiting = asyncio.Event()
        self.cancelled = asyncio.Event()

    async def _linger(self) -> None:
        self.waiting.set()
        try:
            await asyncio.Event().wait()
        except asyncio.CancelledError:
            self.cancelled.set()
            await asyncio.sleep(0.05)
            raise

    async def send_line(self, line: str) -> None:
        if self.slow == "send_line":
            await self._linger()
        await super().send_line(line)

    async def next_line(self) -> str:
        if self.slow == "next_line":
            await self._linger()
        return await super().next_line()


# send_line은 부팅 태스크를, next_line은 읽기 태스크를 붙잡는다.
@pytest.mark.parametrize("slow", ["send_line", "next_line"])
async def test_cancelled_shutdown_propagates_and_closes_the_pipe(slow: str):
    pipe = LingeringPipe(slow)

    async def opener(**_: object) -> LingeringPipe:
        return pipe

    link = KaleidoLink(opener)
    await link.start_session(unit="C", host="127.0.0.1", port=80, path="ws", serial=None)
    await asyncio.wait_for(pipe.waiting.wait(), 1)

    shutdown = asyncio.create_task(link.shutdown())
    await asyncio.wait_for(pipe.cancelled.wait(), 1)
    shutdown.cancel()

    with pytest.raises(asyncio.CancelledError):
        await shutdown
    assert pipe.closed is True


class SlowClosePipe(QueuePipe):
    """release가 풀릴 때까지 닫기가 끝나지 않는다."""

    def __init__(self) -> None:
        super().__init__()
        self.closing = asyncio.Event()
        self.release = asyncio.Event()
        self.done = asyncio.Event()

    async def aclose(self) -> None:
        self.closing.set()
        await self.release.wait()
        await super().aclose()
        self.done.set()


async def test_cancel_during_close_propagates_without_aborting_the_close():
    pipe = SlowClosePipe()

    async def opener(**_: object) -> SlowClosePipe:
        return pipe

    link = KaleidoLink(opener)
    await link.start_session(unit="C", host="127.0.0.1", port=80, path="ws", serial=None)
    await asyncio.wait_for(pipe.sent.get(), 1)

    shutdown = asyncio.create_task(link.shutdown())
    await asyncio.wait_for(pipe.closing.wait(), 1)
    shutdown.cancel()

    # 취소는 닫기를 기다리지 않고 올라온다.
    with pytest.raises(asyncio.CancelledError):
        await asyncio.wait_for(shutdown, 1)
    assert pipe.closed is False

    pipe.release.set()
    await asyncio.wait_for(pipe.done.wait(), 1)
    assert pipe.closed is True
