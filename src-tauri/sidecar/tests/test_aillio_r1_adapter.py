"""Bullet R1 USB status decoding, the R1 / R1 IBTS channel swap, and read-only behavior."""

import struct

import pytest
import usb.core

from adapters.aillio_r1 import AillioR1Adapter, parse_status_frame
from control_guard import ControlUnavailable


def status_frame(probe=188.44, drum=221.06, valid=10):
    frame = bytearray(64)
    struct.pack_into("<f", frame, 0, probe)
    struct.pack_into("<f", frame, 8, drum)
    struct.pack_into("<f", frame, 4, 12.34)  # Probe rate of rise.
    struct.pack_into("<f", frame, 16, 140.26)  # Exhaust.
    frame[26:29] = bytes([3, 7, 9])  # Fan F3, heater P7, drum D9.
    struct.pack_into("<h", frame, 44, 2400)
    struct.pack_into("<h", frame, 48, 231)
    frame[41] = valid
    return bytes(frame)


def temps(reading):
    return reading.bt, reading.et


class _FakeDevice:
    def __init__(self, replies):
        self.replies = list(replies)
        self.writes: list[tuple[int, bytes]] = []
        self.due = 0  # Requests not answered yet; with none, a read times out.

    def write(self, endpoint, data, timeout=None):
        self.writes.append((endpoint, bytes(data)))
        self.due += 1

    def read(self, endpoint, length, timeout=None):
        assert endpoint == 0x81
        if not self.due:
            raise usb.core.USBTimeoutError("Operation timed out")
        self.due -= 1
        reply = self.replies.pop(0)
        if isinstance(reply, Exception):
            raise reply
        return reply


class _QueueingDevice:
    """Keeps every reply until it is read, so one late reply shifts all later ones."""

    def __init__(self):
        self.pending: list[bytes] = []
        self.late = False  # The next request times out although its reply still arrives afterwards.
        self.probe = 200.0

    def write(self, endpoint, data, timeout=None):
        self.pending.append(
            {
                b"\x30\x02": bytes(32),
                b"\x89\x01": bytes(36),
                b"\x30\x01": status_frame(probe=self.probe),
                b"\x30\x03": bytes(64),
            }[bytes(data)]
        )

    def read(self, endpoint, length, timeout=None):
        answered_late = self.late and timeout == 500  # Not the short read that discards leftovers.
        if answered_late or not self.pending:
            self.late = self.late and not answered_late
            raise usb.core.USBTimeoutError("Operation timed out")
        reply = self.pending.pop(0)
        if len(reply) > length:
            raise usb.core.USBError("Overflow")
        return reply

    def is_kernel_driver_active(self, interface):
        return False

    def get_active_configuration(self):
        return type("Config", (), {"bConfigurationValue": 1})()


@pytest.mark.parametrize("late_replies", [1, 2])
async def test_reads_after_a_late_reply_are_current_again(late_replies):
    adapter = AillioR1Adapter()
    device = adapter._device = _QueueingDevice()
    for _ in range(late_replies):
        device.late = True
        with pytest.raises(ConnectionError):
            await adapter.read()
    for probe in (201.0, 202.0, 203.0):
        device.probe = probe
        assert (await adapter.read()).bt == probe


async def test_connect_discards_replies_left_by_an_earlier_session(monkeypatch):
    device = _QueueingDevice()
    device.pending = [bytes(64)]
    adapter = AillioR1Adapter()
    monkeypatch.setattr(adapter, "_find", lambda: device)
    for name in ("claim_interface", "release_interface"):
        monkeypatch.setattr(f"usb.util.{name}", lambda dev, interface: None)
    monkeypatch.setattr("usb.util.dispose_resources", lambda dev: None)
    await adapter.connect()
    assert (await adapter.read()).bt == 200.0


def test_r1_reads_probe_as_bt_and_drum_as_et():
    assert temps(parse_status_frame(status_frame(), ibts=False)) == (188.4, 221.1)


def test_r1_ibts_swaps_the_two_channels():
    assert temps(parse_status_frame(status_frame(), ibts=True)) == (221.1, 188.4)


def test_levels_and_every_other_reported_value_are_read():
    reading = parse_status_frame(status_frame(), ibts=True)
    # Levels use Artisan's ×10 scale: P7 → 70, F3 → 30, D9 → 90.
    assert (reading.heater, reading.fan, reading.drum) == (70.0, 30.0, 90.0)
    assert {item["id"]: (item["value"], item["unit"]) for item in reading.extra_readings} == {
        "exhaust": (140.3, "°C"),
        "probe_ror": (12.3, "°C/min"),
        "fan_rpm": (2400, "RPM"),
        "voltage": (231, "V"),
    }


def test_a_garbage_extra_value_is_blank_and_does_not_reject_the_frame():
    frame = bytearray(status_frame())
    struct.pack_into("<f", frame, 16, float("nan"))
    reading = parse_status_frame(bytes(frame), ibts=False)
    assert temps(reading) == (188.4, 221.1)
    assert next(item for item in reading.extra_readings if item["id"] == "exhaust")["value"] is None


def test_r1_declares_level_feedback_without_a_percent_unit():
    import machine_capability as cap

    assert cap.read_units("aillio_r1", "aillio_r1_ibts", {}) == {"heater": "", "fan": "", "drum": ""}
    assert cap.control_writable("aillio_r1", "aillio_r1", {"write_map": {"heater": {"min": 0, "max": 100}}}) is False


@pytest.mark.parametrize(
    "frame",
    [
        status_frame(valid=0),  # Off-roast message sent about every 15 s.
        status_frame()[:63],
        status_frame(probe=float("nan")),
        status_frame(drum=4000.0),
    ],
)
def test_non_temperature_frames_are_rejected(frame):
    with pytest.raises(ValueError):
        parse_status_frame(frame, ibts=False)


async def test_read_skips_an_off_roast_message_and_never_writes_a_control_command():
    adapter = AillioR1Adapter(ibts=True)
    adapter._device = _FakeDevice([status_frame(valid=0), bytes(64), status_frame(), bytes(64)])
    reading = await adapter.read()
    assert (reading.bt, reading.et) == (221.1, 188.4)
    assert reading.heater == 70.0
    # 30 01 00 00 is the PRS button; the poll must stay two bytes.
    assert adapter._device.writes == [(0x03, b"\x30\x01"), (0x03, b"\x30\x03")] * 2


async def test_read_fails_without_a_temperature_frame():
    adapter = AillioR1Adapter()
    adapter._device = _FakeDevice([status_frame(valid=0), bytes(64)] * 3)
    with pytest.raises(ConnectionError):
        await adapter.read()


async def test_usb_timeout_becomes_a_connection_error():
    adapter = AillioR1Adapter()
    adapter._device = _FakeDevice([usb.core.USBError("Operation timed out")])
    with pytest.raises(ConnectionError, match="USB"):
        await adapter.read()


async def test_open_sends_only_info_and_status_requests(monkeypatch):
    device = _FakeDevice([bytes(32), bytes(36), status_frame(), bytes(64)])
    device.is_kernel_driver_active = lambda interface: True

    def refuse_detach(interface):
        raise usb.core.USBError("Access denied")  # macOS without the entitlement.

    device.detach_kernel_driver = refuse_detach
    device.get_active_configuration = lambda: type("Config", (), {"bConfigurationValue": 1})()
    adapter = AillioR1Adapter()
    monkeypatch.setattr(adapter, "_find", lambda: device)
    monkeypatch.setattr("usb.util.claim_interface", lambda dev, interface: None)
    monkeypatch.setattr("usb.util.release_interface", lambda dev, interface: None)
    monkeypatch.setattr("usb.util.dispose_resources", lambda dev: None)
    await adapter.connect()
    assert adapter.connected
    assert [data for _, data in device.writes] == [b"\x30\x02", b"\x89\x01", b"\x30\x01", b"\x30\x03"]
    await adapter.disconnect()
    assert not adapter.connected


async def test_open_without_a_temperature_frame_releases_the_device(monkeypatch):
    device = _FakeDevice([bytes(32), bytes(36)] + [status_frame(valid=0), bytes(64)] * 3)
    device.is_kernel_driver_active = lambda interface: False
    device.get_active_configuration = lambda: type("Config", (), {"bConfigurationValue": 1})()
    adapter = AillioR1Adapter()
    monkeypatch.setattr(adapter, "_find", lambda: device)
    monkeypatch.setattr("usb.util.claim_interface", lambda dev, interface: None)
    monkeypatch.setattr("usb.util.release_interface", lambda dev, interface: None)
    monkeypatch.setattr("usb.util.dispose_resources", lambda dev: None)
    with pytest.raises(ConnectionError):
        await adapter.connect()
    assert not adapter.connected


async def test_claim_failure_tells_the_user_to_close_other_software(monkeypatch):
    device = _FakeDevice([])
    device.is_kernel_driver_active = lambda interface: False
    device.get_active_configuration = lambda: type("Config", (), {"bConfigurationValue": 1})()

    def refuse_claim(dev, interface):
        raise usb.core.USBError("Operation timed out")

    adapter = AillioR1Adapter()
    monkeypatch.setattr(adapter, "_find", lambda: device)
    monkeypatch.setattr("usb.util.claim_interface", refuse_claim)
    monkeypatch.setattr("usb.util.dispose_resources", lambda dev: None)
    with pytest.raises(ConnectionError, match="RoasTime"):
        await adapter.connect()
    assert not adapter.connected and device.writes == []


async def test_cancelled_connect_releases_the_claimed_interface(monkeypatch):
    import asyncio
    import threading

    opened, proceed, released = threading.Event(), threading.Event(), []
    device = _FakeDevice([bytes(32), bytes(36), status_frame(), bytes(64)])
    device.is_kernel_driver_active = lambda interface: False
    device.get_active_configuration = lambda: type("Config", (), {"bConfigurationValue": 1})()

    def slow_claim(dev, interface):
        opened.set()
        proceed.wait(2)

    adapter = AillioR1Adapter()
    monkeypatch.setattr(adapter, "_find", lambda: device)
    monkeypatch.setattr("usb.util.claim_interface", slow_claim)
    monkeypatch.setattr("usb.util.release_interface", lambda dev, interface: released.append(interface))
    monkeypatch.setattr("usb.util.dispose_resources", lambda dev: None)
    task = asyncio.create_task(adapter.connect())
    await asyncio.to_thread(opened.wait, 2)
    task.cancel()
    proceed.set()
    with pytest.raises(asyncio.CancelledError):
        await task
    assert released == [1] and not adapter.connected


async def test_control_is_refused():
    with pytest.raises(ControlUnavailable):
        await AillioR1Adapter().control(heater=50)
