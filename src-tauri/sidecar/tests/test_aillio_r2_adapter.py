"""Bullet R2 USB stream decoding, resource ownership, and read-only behavior."""

import asyncio
import struct
import queue
import time
import threading
from types import SimpleNamespace

import pytest
import usb.core

from adapters.aillio_r2 import AillioR2Adapter, parse_aux_frame, parse_reading, parse_temperature_frame
from control_guard import ControlUnavailable


def temperature_frame(bt=201.25, et=160.4):
    frame = bytearray(64)
    frame[0] = 0xA0
    struct.pack_into("<f", frame, 4, bt)
    struct.pack_into("<f", frame, 16, 185.2)  # Bean probe must never become ET.
    struct.pack_into("<H", frame, 38, round(et * 10))
    frame[50:54] = bytes([14, 12, 0, 9])
    return bytes(frame)


def test_temperature_channels_use_ibts_and_exhaust():
    assert parse_temperature_frame(temperature_frame()) == (201.2, 160.4)


def _by_id(items):
    return {item["id"]: item for item in items}


def test_reading_carries_levels_and_every_decoded_value():
    frame = bytearray(temperature_frame())
    struct.pack_into("<f", frame, 8, 9.87)  # IBTS RoR
    struct.pack_into("<H", frame, 32, 2100)  # Fan RPM
    struct.pack_into("<H", frame, 34, 301)  # Inlet air 30.1
    struct.pack_into("<H", frame, 36, 2455)  # Hot air 245.5
    struct.pack_into("<H", frame, 42, 412)  # Humidity 41.2
    fans = bytearray(64)
    fans[0] = 0xA1
    struct.pack_into("<H", fans, 48, 62)
    power = bytearray(64)
    power[0] = 0xA2
    struct.pack_into("<H", power, 4, 1400)
    struct.pack_into("<H", power, 22, 13875)  # Active power 1387.5 W
    struct.pack_into("<H", power, 28, 2304)  # 230.4 V
    struct.pack_into("<H", power, 30, 6020)  # 6.02 A
    reading = parse_reading(bytes(frame), parse_aux_frame(bytes(fans)) + parse_aux_frame(bytes(power)))
    assert (reading.bt, reading.et) == (201.2, 160.4)  # BT/ET mapping is unchanged.
    assert (reading.heater, reading.fan, reading.drum) == (140.0, 120.0, 90.0)
    extras = _by_id(reading.extra_readings)
    shown = {key: (item["value"], item["unit"]) for key, item in extras.items() if not item.get("record_only")}
    assert shown == {
        "bean_probe": (185.2, "°C"),
        "hot_air": (245.5, "°C"),
        "inlet_air": (30.1, "°C"),
        "fan_rpm": (2100, "RPM"),
        "drum_rpm": (62, "RPM"),
        "power": (1387.5, "W"),
        "voltage": (230.4, "V"),
    }
    assert (extras["ibts_ror"]["value"], extras["humidity"]["value"], extras["current"]["value"]) == (9.9, 41.2, 6.0)
    assert extras["power_setpoint"]["value"] == 1400 and extras["energy"]["unit"] == ""


def test_aux_packets_of_other_types_or_sizes_give_nothing():
    assert parse_aux_frame(bytes([0xA3]) + bytes(63)) == []
    assert parse_aux_frame(bytes([0xA1]) + bytes(10)) == []


def test_r2_declares_level_feedback_without_a_percent_unit():
    import machine_capability as cap

    assert cap.read_units("aillio_r2", "aillio_r2", {}) == {"heater": "", "fan": "", "drum": ""}


@pytest.mark.parametrize("frame", [b"", temperature_frame()[:-1], bytes(64), temperature_frame(float("nan")), temperature_frame(float("inf")), temperature_frame(1001), temperature_frame(et=1001)])
def test_rejects_invalid_frames(frame):
    with pytest.raises(ValueError):
        parse_temperature_frame(frame)


class Endpoint:
    bEndpointAddress = 0x81

    def __init__(self):
        self.frames = [temperature_frame()]
        self.before_read = lambda: None

    @property
    def frames(self):
        return self._frames

    @frames.setter
    def frames(self, values):
        self._frames = queue.Queue()
        for value in values:
            self._frames.put(value)

    def read(self, size, timeout):
        assert size == 64 and 0 < timeout <= 1500
        self.before_read()
        try:
            return self._frames.get(timeout=timeout / 1000)
        except queue.Empty:
            raise usb.core.USBTimeoutError("no data") from None

    def write(self, *_args, **_kwargs):
        pytest.fail("Read-only adapter wrote a USB command")


@pytest.fixture
def usb_device(monkeypatch):
    endpoint = Endpoint()
    configuration = SimpleNamespace(bConfigurationValue=1)

    class Configuration:
        bConfigurationValue = 1

        def __getitem__(self, key):
            assert key == (1, 0)
            return configuration.endpoints

    configuration.endpoints = [endpoint]
    device = SimpleNamespace(
        get_active_configuration=lambda: Configuration(),
        is_kernel_driver_active=lambda interface: False,
        detach_kernel_driver=lambda interface: pytest.fail("Unexpected driver detach"),
        set_configuration=lambda number: pytest.fail("Active configuration was reset"),
    )
    events = []

    def find(**kwargs):
        assert kwargs == {"find_all": True, "idVendor": 0x0483, "idProduct": 0xA4CD, "backend": "bundled"}
        return [device]

    monkeypatch.setattr("libusb_package.get_libusb1_backend", lambda: "bundled")
    monkeypatch.setattr("usb.core.find", find)
    monkeypatch.setattr("usb.util.claim_interface", lambda dev, index: events.append("claim"))
    monkeypatch.setattr("usb.util.release_interface", lambda dev, index: events.append("release"))
    monkeypatch.setattr("usb.util.dispose_resources", lambda dev: events.append("dispose"))
    return SimpleNamespace(endpoint=endpoint, device=device, configuration=configuration, events=events)


async def test_connect_requires_temperature_then_reads_fresh_packet(usb_device):
    adapter = AillioR2Adapter()
    usb_device.endpoint.frames = [bytes([0xA1]) + bytes(63), temperature_frame(), temperature_frame(210, 170)]
    await adapter.connect()
    assert adapter.connected
    deadline = time.monotonic() + 1
    while (reading := await adapter.read()).bt != 210 and time.monotonic() < deadline:
        await asyncio.sleep(0.001)
    assert (reading.bt, reading.et) == (210, 170)
    assert (reading.heater, reading.fan, reading.drum) == (140.0, 120.0, 90.0)  # P14, F12, D9 ×10
    await adapter.disconnect()
    await adapter.disconnect()
    assert not adapter.connected
    assert usb_device.events == ["claim", "release", "dispose"]


@pytest.mark.parametrize("silence", ["usb_timeout", "aux_only"])
async def test_connect_failure_closes_resources(usb_device, monkeypatch, silence):
    from manager import _format_connection_error

    if silence == "usb_timeout":
        usb_device.endpoint.frames = []
    else:
        # Packets arrive, but never a temperature one, until the read budget runs out.
        monkeypatch.setattr("adapters.aillio_r2._READ_BUDGET", 0.05)
        usb_device.endpoint.frames = []
        usb_device.endpoint.before_read = lambda: usb_device.endpoint.frames.put(bytes([0xA1]) + bytes(63))
    adapter = AillioR2Adapter()
    with pytest.raises(ConnectionError, match="USB 응답 없음") as caught:
        await adapter.connect()
    assert not adapter.connected
    assert usb_device.events == ["claim", "release", "dispose"]
    # The user sees a USB hint, not the network one with an empty host.
    message = _format_connection_error(caught.value, "aillio_r2", {})
    assert message.startswith("Aillio R2: USB 응답 없음") and "네트워크" not in message


@pytest.mark.parametrize("error", [
    usb.core.USBError("Access denied (insufficient permissions)", errno=13),
    usb.core.USBError("Resource busy", errno=16),
])
async def test_claim_failure_tells_the_user_to_close_other_software(usb_device, monkeypatch, error):
    from manager import _format_connection_error

    def refuse_claim(dev, index):
        raise error

    monkeypatch.setattr("usb.util.claim_interface", refuse_claim)
    adapter = AillioR2Adapter()
    with pytest.raises(ConnectionError, match="RoasTime") as caught:
        await adapter.connect()
    assert caught.value.__cause__ is error
    assert not adapter.connected
    assert usb_device.events == ["dispose"]
    message = _format_connection_error(caught.value, "aillio_r2", {})
    assert "Errno" not in message and "RoasTime" in message


async def test_missing_input_endpoint_closes_resources(usb_device):
    usb_device.configuration.endpoints = []
    with pytest.raises(ConnectionError, match="input endpoint"):
        await AillioR2Adapter().connect()
    assert usb_device.events == ["claim", "release", "dispose"]


async def test_absent_device_is_not_connected(usb_device, monkeypatch):
    monkeypatch.setattr("usb.core.find", lambda **kwargs: [])
    adapter = AillioR2Adapter()
    with pytest.raises(ConnectionError, match="not found"):
        await adapter.connect()
    assert not adapter.connected
    assert usb_device.events == []


async def test_multiple_roasters_are_rejected_before_claim(usb_device, monkeypatch):
    monkeypatch.setattr("usb.core.find", lambda **kwargs: [usb_device.device, usb_device.device])
    adapter = AillioR2Adapter()
    with pytest.raises(ConnectionError, match="Multiple Aillio R2"):
        await adapter.connect()
    assert not adapter.connected
    assert usb_device.events == []


async def test_unsupported_kernel_driver_api_is_allowed(usb_device):
    def unavailable(interface):
        raise NotImplementedError

    usb_device.device.is_kernel_driver_active = unavailable
    adapter = AillioR2Adapter()
    await adapter.connect()
    await adapter.disconnect()


async def test_detached_driver_is_restored(usb_device):
    usb_device.device.is_kernel_driver_active = lambda index: True
    usb_device.device.detach_kernel_driver = lambda index: usb_device.events.append("detach")
    usb_device.device.attach_kernel_driver = lambda index: usb_device.events.append("attach")
    adapter = AillioR2Adapter()
    await adapter.connect()
    await adapter.disconnect()
    assert usb_device.events == ["detach", "claim", "release", "attach", "dispose"]


async def test_disconnect_joins_native_reader_before_release(usb_device):
    entered, proceed = threading.Event(), threading.Event()
    calls = 0

    def block_worker_read():
        nonlocal calls
        calls += 1
        if calls > 1:
            entered.set()
            assert proceed.wait(2)

    usb_device.endpoint.before_read = block_worker_read
    adapter = AillioR2Adapter()
    await adapter.connect()
    assert await asyncio.to_thread(entered.wait, 1)
    close = asyncio.create_task(adapter.disconnect())
    await asyncio.sleep(0)
    # sleep(0) only schedules disconnect; release the reader once the worker has seen the stop flag.
    assert await asyncio.to_thread(adapter._stop.wait, 1)
    assert usb_device.events == ["claim"]
    usb_device.endpoint.frames.put(temperature_frame())
    proceed.set()
    await asyncio.wait_for(close, 1)
    assert usb_device.events == ["claim", "release", "dispose"]
    usb_device.endpoint.before_read = lambda: None
    usb_device.endpoint.frames = [temperature_frame()]
    await adapter.connect()
    await adapter.disconnect()


async def test_cancelled_connect_closes_resources(usb_device):
    entered, proceed = threading.Event(), threading.Event()

    def block_read():
        entered.set()
        assert proceed.wait(2)

    usb_device.endpoint.before_read = block_read
    adapter = AillioR2Adapter()
    connect = asyncio.create_task(adapter.connect())
    assert await asyncio.to_thread(entered.wait, 1)
    connect.cancel()
    await asyncio.sleep(0)
    proceed.set()
    with pytest.raises(asyncio.CancelledError):
        await connect
    assert not adapter.connected
    assert usb_device.events == ["claim", "release", "dispose"]


def test_non_temperature_packets_have_a_wall_clock_budget(monkeypatch):
    adapter = AillioR2Adapter()
    adapter._endpoint = Endpoint()
    adapter._endpoint.frames = [bytes([0xA2]) + bytes(63)]
    clock = iter([0, 0.5, 2])
    monkeypatch.setattr("adapters.aillio_r2.time", SimpleNamespace(monotonic=lambda: next(clock)))
    with pytest.raises(TimeoutError, match="no temperature"):
        adapter._read_packet()


async def test_stale_cached_sample_is_rejected():
    from adapters.base import Reading

    adapter = AillioR2Adapter()
    adapter._latest = Reading(200, 160, None, None, None, time.monotonic() - 3)
    with pytest.raises(ConnectionError, match="fresh temperature"):
        await adapter.read()


async def test_usb_failure_is_not_hidden_by_cached_sample(usb_device):
    adapter = AillioR2Adapter()
    await adapter.connect()
    # A malformed packet terminates the reader instead of serving the last sample forever.
    usb_device.endpoint.frames.put(b"bad")
    deadline = time.monotonic() + 1
    while adapter.connected and time.monotonic() < deadline:
        await asyncio.sleep(0.001)
    with pytest.raises(ConnectionError, match="telemetry stopped"):
        await adapter.read()
    await adapter.disconnect()


async def test_stream_keeps_draining_between_polls(usb_device):
    adapter = AillioR2Adapter()
    await adapter.connect()
    for temperature in (210, 220, 230):
        usb_device.endpoint.frames.put(temperature_frame(temperature, 175))
    deadline = time.monotonic() + 1
    while (reading := await adapter.read()).bt != 230 and time.monotonic() < deadline:
        await asyncio.sleep(0.001)
    assert reading.bt == 230
    assert time.monotonic() - reading.timestamp < 1
    await adapter.disconnect()


async def test_control_is_always_unavailable():
    with pytest.raises(ControlUnavailable):
        await AillioR2Adapter().control(heater=50, fan=50, drum=50)
