"""TC4Adapter: Artisan HB_BTET / ARC_BTET와 같은 CHAN·READ 교환과 채널 순서, 읽기 전용."""

import asyncio
import threading
from types import SimpleNamespace

import pytest

from adapters.tc4 import TC4Adapter, parse_read_line
from control_guard import ControlUnavailable
from roaster_registry import ROASTER_REGISTRY


def _adapter(key: str) -> TC4Adapter:
    return TC4Adapter(**{**ROASTER_REGISTRY[key]["default_params"], "comport": "/dev/null"})


class _FakePort:
    def __init__(self, replies: list[bytes]) -> None:
        self.replies = replies
        self.writes: list[bytes] = []

    def reset_input_buffer(self) -> None: ...
    def flush(self) -> None: ...
    def close(self) -> None: ...

    def write(self, data: bytes) -> None:
        self.writes.append(data)

    def readline(self) -> bytes:
        return self.replies.pop(0) if self.replies else b""


@pytest.fixture(autouse=True)
def _no_waits(monkeypatch):
    monkeypatch.setattr("adapters.tc4._RESPONSE_WAIT", 0)
    monkeypatch.setattr("adapters.tc4._BOOT_RETRY_WAIT", 0)


def test_parse_read_line_rejects_blank_short_and_out_of_range():
    assert parse_read_line("24.5,150.0,200.0\r\n", 2, 1) == (200.0, 150.0)
    for line in ("", "24.5,150.0", "24.5,,200.0", "24.5,abc,200.0", "24.5,-1000,200.0", "24.5,nan,200.0"):
        with pytest.raises(ValueError):
            parse_read_line(line, 2, 1)


def test_a_fahrenheit_reply_is_converted():
    # Artisan's fixed-channel path checks the same trailing unit field.
    assert parse_read_line("77.0,392.0,302.0,F\r\n", 1, 2) == (200.0, 150.0)
    assert parse_read_line("25.0,200.0,150.0,C\r\n", 1, 2) == (200.0, 150.0)
    # 1112 °F is 600 °C: the range check applies after conversion.
    assert parse_read_line("77.0,1112.0,302.0,F\r\n", 1, 2) == (600.0, 150.0)


def extras(reading):
    return {item["id"]: (item["label"], item["value"]) for item in reading.extra_readings}


async def test_hb_standard_reads_inlet_as_et_and_channel_3_as_bt():
    adapter = _adapter("hb_standard")
    adapter._port = _FakePort([b"# Active channels set to 1300\r\n", b"24.5,150.0,200.0\r\n", b"#\r\n", b"24.5,180.0,210.0\r\n"])
    reading = await adapter.read()
    assert (reading.bt, reading.et) == (200.0, 150.0)
    assert reading.heater is None and reading.fan is None and reading.drum is None
    assert adapter._port.writes == [b"CHAN;1300\n", b"READ\n", b"CHAN;2400\n", b"READ\n"]
    assert extras(reading) == {"ambient": ("Ambient", 24.5), "ch2": ("CH2", 180.0), "ch4": ("CH4", 210.0)}


async def test_hb_model_s_reads_all_four_channels_and_the_board_sensor():
    adapter = _adapter("hb_model_s")
    # Empty CHAN reply is accepted.
    adapter._port = _FakePort([b"", b"24.5,200.0,150.0\r\n", b"", b"24.5,170.0,260.0\r\n"])
    reading = await adapter.read()
    assert (reading.bt, reading.et) == (200.0, 150.0)
    assert adapter._port.writes == [b"CHAN;3400\n", b"READ\n", b"CHAN;1200\n", b"READ\n"]
    assert extras(reading) == {"ambient": ("Ambient", 24.5), "ch1": ("Exhaust", 170.0), "ch2": ("Inlet", 260.0)}


async def test_fahrenheit_extras_are_converted_too():
    adapter = _adapter("hb_model_s")
    adapter._port = _FakePort([b"#\r\n", b"77.0,392.0,302.0,F\r\n", b"#\r\n", b"77.0,356.0,500.0,F\r\n"])
    reading = await adapter.read()
    assert (reading.bt, reading.et) == (200.0, 150.0)
    assert extras(reading) == {"ambient": ("Ambient", 25.0), "ch1": ("Exhaust", 180.0), "ch2": ("Inlet", 260.0)}


async def test_a_line_cut_by_the_timeout_is_retried_not_read_as_a_short_number():
    adapter = _adapter("hb_standard")
    # BT is the last field: 200.0 cut to 20 would look like a Charge or Drop.
    adapter._port = _FakePort([b"#\r\n", b"24.5,150.0,20", b"#\r\n", b"24.5,150.0,200.0\r\n"])
    assert (await adapter.read()).bt == 200.0


@pytest.mark.parametrize(("chan_wait", "extra_rounds"), [(0.0, 1), (0.4, 0)])
async def test_the_extra_round_never_stretches_a_read_past_the_one_second_poll(monkeypatch, chan_wait, extra_rounds):
    clock = [0.0]

    def advance(seconds):
        clock[0] += seconds

    monkeypatch.setattr("adapters.tc4.time", SimpleNamespace(monotonic=lambda: clock[0], sleep=advance))
    monkeypatch.setattr("adapters.tc4._RESPONSE_WAIT", 0.1)

    class Port(_FakePort):
        def readline(self):
            if self.writes[-1].startswith(b"CHAN"):  # 0.4 s: no reply, so readline waits out its timeout.
                advance(chan_wait)
                return b"" if chan_wait else b"#\r\n"
            return b"24.5,200.0,150.0\r\n"

    adapter = _adapter("hb_model_s")
    adapter._port = Port([])
    assert (await adapter.read()).bt == 200.0
    assert adapter._port.writes.count(b"CHAN;1200\n") == extra_rounds
    assert clock[0] < 1.0


async def test_a_failed_extra_round_leaves_bt_et_intact_and_stops_after_three():
    adapter = _adapter("hb_model_s")
    good = [b"#\r\n", b"24.5,200.0,150.0\r\n"]
    adapter._port = _FakePort((good + [b"#\r\n", b"\r\n"]) * 3 + good)
    for _ in range(4):
        reading = await adapter.read()
        assert (reading.bt, reading.et) == (200.0, 150.0)
        assert extras(reading)["ch1"] == ("Exhaust", None)
    # The fourth read no longer spends a round on the silent channels.
    assert adapter._port.writes[-2:] == [b"CHAN;3400\n", b"READ\n"]
    assert adapter._port.writes.count(b"CHAN;1200\n") == 3


async def test_a_slow_bt_et_round_skips_the_extra_round(monkeypatch):
    monkeypatch.setattr("adapters.tc4._EXTRA_BUDGET", 0)
    adapter = _adapter("hb_model_s")
    adapter._port = _FakePort([b"#\r\n", b"24.5,200.0,150.0\r\n"])
    reading = await adapter.read()
    assert adapter._port.writes == [b"CHAN;3400\n", b"READ\n"]
    assert extras(reading)["ch2"] == ("Inlet", None)


async def test_chan_goes_before_every_read_and_a_bad_line_is_retried(monkeypatch):
    monkeypatch.setattr("adapters.tc4._EXTRA_BUDGET", 0)
    adapter = _adapter("hb_model_s")
    adapter._port = _FakePort([b"#\r\n", b"24.5,,\r\n", b"#\r\n", b"24.5,200.0,150.0\r\n"])
    reading = await adapter.read()
    assert (reading.bt, reading.et) == (200.0, 150.0)
    assert adapter._port.writes == [b"CHAN;3400\n", b"READ\n"] * 2


async def test_rejected_chan_or_blank_reads_never_become_a_temperature():
    adapter = _adapter("hb_model_s")
    adapter._port = _FakePort([b"ERR\r\n"] * 2)
    with pytest.raises(ConnectionError):
        await adapter.read()
    assert b"READ\n" not in adapter._port.writes
    adapter._port = _FakePort([])
    with pytest.raises(ConnectionError):
        await adapter.read()


async def test_connect_waits_for_a_board_that_resets_on_open(monkeypatch):
    monkeypatch.setattr("adapters.tc4._EXTRA_BUDGET", 0)
    adapter = _adapter("hb_model_s")
    silent_rounds = [b""] * 4  # 2 tries × (CHAN, READ) with no answer while the board boots.
    awake = [b"#\r\n", b"24.5,200.0,150.0\r\n"]
    port = _FakePort(silent_rounds + awake + [b"# Units set to C\r\n"] + awake)
    monkeypatch.setattr(adapter, "_open", lambda: setattr(adapter, "_port", port))
    await adapter.connect()
    assert adapter.connected
    # Celsius is requested once, after the board answers; no FILT or output command follows.
    assert port.writes[-5:] == [b"CHAN;3400\n", b"READ\n", b"UNITS;C\n", b"CHAN;3400\n", b"READ\n"]
    assert port.writes.count(b"UNITS;C\n") == 1


def test_l3s_is_listed_under_model_s():
    assert "L3S" in ROASTER_REGISTRY["hb_model_s"]["models"]


async def test_silent_device_fails_connect(monkeypatch):
    monkeypatch.setattr("adapters.tc4._BOOT_BUDGET", 0)
    adapter = _adapter("hb_standard")
    monkeypatch.setattr(adapter, "_open", lambda: setattr(adapter, "_port", _FakePort([])))
    with pytest.raises(ConnectionError):
        await adapter.connect()
    assert not adapter.connected


def test_channel_outside_the_chan_string_is_rejected():
    with pytest.raises(ValueError):
        TC4Adapter(chan="1300", bt_channel=4, et_channel=1)
    with pytest.raises(ValueError):
        TC4Adapter(chan="13")


class _BlockingPort:
    """readline blocks on an Event, like a device that never answers."""

    def __init__(self, entered: threading.Event, release: threading.Event) -> None:
        self.entered, self.release, self.closed = entered, release, False

    def reset_input_buffer(self) -> None: ...
    def flush(self) -> None: ...
    def write(self, data: bytes) -> None: ...

    def close(self) -> None:
        self.closed = True

    def readline(self) -> bytes:
        self.entered.set()
        self.release.wait(5)
        return b""

async def test_cancelled_connect_during_the_exchange_closes_the_port(monkeypatch):
    monkeypatch.setattr("adapters.tc4._RESPONSE_WAIT", 0)
    entered, release = threading.Event(), threading.Event()
    port = _BlockingPort(entered, release)
    monkeypatch.setattr("serial.Serial", lambda **_: port)
    adapter = _adapter("hb_standard")
    task = asyncio.create_task(adapter.connect())
    assert await asyncio.to_thread(entered.wait, 5)
    task.cancel()
    release.set()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert adapter._port is None
    assert port.closed


async def test_cancelled_connect_while_the_port_is_opening_closes_the_late_port(monkeypatch):
    monkeypatch.setattr("adapters.tc4._RESPONSE_WAIT", 0)
    entered, release = threading.Event(), threading.Event()
    opened: list[_BlockingPort] = []

    def slow_serial(**_):
        entered.set()
        release.wait(5)  # asyncio.to_thread cannot interrupt this; the constructor returns after the cancel.
        opened.append(_BlockingPort(threading.Event(), threading.Event()))
        return opened[0]

    monkeypatch.setattr("serial.Serial", slow_serial)
    adapter = _adapter("hb_standard")
    task = asyncio.create_task(adapter.connect())
    assert await asyncio.to_thread(entered.wait, 5)
    task.cancel()
    release.set()
    with pytest.raises(asyncio.CancelledError):
        await task
    # _open holds _io_lock until the constructor returned and stored the port.
    await asyncio.to_thread(adapter._io_lock.acquire)
    adapter._io_lock.release()
    assert adapter._port is None
    assert opened[0].closed


async def test_control_is_refused():
    with pytest.raises(ControlUnavailable):
        await TC4Adapter().control(heater=50)
