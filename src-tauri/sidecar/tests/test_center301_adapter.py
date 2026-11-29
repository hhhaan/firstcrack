"""Center301Adapter: Artisan CENTER303temperature와 같은 프레임 해석, 읽기 전용."""

import pytest

from adapters.center301 import Center301Adapter, parse_frame
from control_guard import ControlUnavailable


def test_parse_frame_tenths_and_integer_flags():
    # byte2 = 0: 둘 다 ÷10. T1(ET)=0x1234 → 123.4, T2(BT)=0x0987 → 98.7
    assert parse_frame(bytes([0, 0, 0x00, 0x12, 0x34, 0x09, 0x87, 0])) == (98.7, 123.4)
    # bit2 → T1 정수, bit5 → T2 정수. 첫 니블이 숫자가 아니면 버린다.
    assert parse_frame(bytes([0, 0, 0x24, 0xA2, 0x05, 0x01, 0x99, 0])) == (199.0, 205.0)


def test_parse_frame_rejects_garbage():
    with pytest.raises(ValueError):
        parse_frame(bytes([0, 0, 0, 0x1A, 0xB4, 0, 0, 0]))
    with pytest.raises(ValueError):
        parse_frame(b"\x00" * 7)


class _FakePort:
    def __init__(self, replies: list[bytes]) -> None:
        self.replies = replies
        self.writes: list[bytes] = []

    def reset_input_buffer(self) -> None: ...
    def flush(self) -> None: ...
    def close(self) -> None: ...

    def write(self, data: bytes) -> None:
        self.writes.append(data)

    def read(self, n: int) -> bytes:
        return self.replies.pop(0) if self.replies else b""


async def test_read_retries_then_reports_bt_et(monkeypatch):
    monkeypatch.setattr("adapters.center301._RESPONSE_WAIT", 0)
    good = bytes([0, 0, 0x00, 0x15, 0x00, 0x20, 0x00, 0])
    adapter = Center301Adapter(comport="/dev/null")
    adapter._port = _FakePort([b"", b"", good])
    reading = await adapter.read()
    assert (reading.bt, reading.et) == (200.0, 150.0)
    assert reading.heater is None and reading.fan is None and reading.drum is None
    assert adapter._port.writes[0] == b"\x41"


async def test_silent_device_fails_connect(monkeypatch):
    monkeypatch.setattr("adapters.center301._RESPONSE_WAIT", 0)
    adapter = Center301Adapter(comport="/dev/null")
    monkeypatch.setattr(adapter, "_open", lambda: setattr(adapter, "_port", _FakePort([])))
    with pytest.raises(ConnectionError):
        await adapter.connect()
    assert not adapter.connected


async def test_control_is_refused():
    with pytest.raises(ControlUnavailable):
        await Center301Adapter().control(heater=50)
