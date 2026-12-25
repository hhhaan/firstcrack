"""RX primary probes, framed streaming and read-only BLE/TCP lifecycle."""

import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from pymodbus.framer.rtu import FramerRTU

from adapters import santoker_rx
from adapters.santoker_rx import SantokerRXAdapter
from control_guard import ControlUnavailable

# Independent known packets: BT 200.5 C and ET 250.0 C (unsigned big-endian / 10).
BT = bytes.fromhex("ee b5 f3 02 04 03 00 07 d5 33 d2 ff fc ff ff")
ET = bytes.fromhex("ee a5 f4 02 04 03 00 09 c4 f7 be ff fc ff ff")


def packet(target, value):
    body = b"\x02\x04\x03" + value.to_bytes(3, "big")
    return b"\xee\xb5" + bytes([target]) + body + FramerRTU.compute_CRC(body).to_bytes(2, "big") + b"\xff\xfc\xff\xff"


async def test_fragmented_coalesced_frames_ignore_legacy_probes_and_controls():
    adapter = SantokerRXAdapter()
    adapter._connected = True
    adapter._feed(b"noise" + BT[:4])
    adapter._feed(BT[4:] + packet(0xF1, 100) + packet(0xF2, 200) + ET + packet(0xFA, 50))
    reading = await adapter.read()
    assert (reading.bt, reading.et) == (200.5, 250.0)
    assert reading.heater is None and reading.fan is None and reading.drum is None
    assert reading.timestamp <= reading.et_timestamp
    adapter._feed(packet(0xF1, 9999) + packet(0xF2, 8888))
    later = await adapter.read()
    assert (later.bt, later.et, later.timestamp) == (200.5, 250.0, reading.timestamp)


async def test_crc_quirk_accepts_first_byte_corruption_but_rejects_second_and_tail():
    adapter = SantokerRXAdapter()
    adapter._connected = True
    quirk = bytearray(BT)
    quirk[-6] = 0
    adapter._feed(bytes(quirk) + ET)
    assert (await adapter.read()).bt == 200.5
    timestamp = adapter._samples[0xF3][1]
    bad_crc = bytearray(packet(0xF3, 3000))
    bad_crc[-5] ^= 1
    bad_tail = bytearray(packet(0xF3, 3000))
    bad_tail[-1] = 0
    adapter._feed(bytes(bad_crc) + bytes(bad_tail) + b"\xee\xb5\xf3\x02\x04\xff" + ET)
    assert adapter._samples[0xF3] == (200.5, timestamp)
    assert len(adapter._buffer) < 6
    adapter._feed(packet(0xF3, 2010))
    assert (await adapter.read()).bt == 201.0


async def test_stale_channels_keep_original_acquisition_time(monkeypatch):
    adapter = SantokerRXAdapter()
    adapter._connected = True
    monkeypatch.setattr(santoker_rx.time, "monotonic", lambda: 10)
    adapter._feed(ET)
    monkeypatch.setattr(santoker_rx.time, "monotonic", lambda: 14)
    adapter._feed(BT)
    reading = await adapter.read()
    assert (reading.bt, reading.et) == (200.5, -1)
    assert (reading.timestamp, reading.et_timestamp) == (14, 10)
    monkeypatch.setattr(santoker_rx.time, "monotonic", lambda: 18)
    with pytest.raises(TimeoutError):
        await adapter.read()


class FakeBLE:
    instances = []

    def __init__(self, device, **kwargs):
        self.device = device
        self.callback = kwargs["disconnected_callback"]
        self.services = SimpleNamespace(get_service=lambda _: SimpleNamespace(
            characteristics=[SimpleNamespace(uuid=santoker_rx._NOTIFY)],
        ))
        self.connect = AsyncMock()
        self.disconnect = AsyncMock()
        self.instances.append(self)

    async def start_notify(self, characteristic, callback):
        assert characteristic == santoker_rx._NOTIFY
        self.notify = callback
        callback(None, bytearray(BT + ET))


async def test_ble_explicit_identity_subscribes_without_writes_and_cleans_up(monkeypatch):
    monkeypatch.setattr("bleak.BleakClient", FakeBLE)
    adapter = SantokerRXAdapter(address="exact-device")
    await adapter.connect()
    client = adapter._ble
    assert client.device == "exact-device"
    assert (await adapter.read()).bt == 200.5
    with pytest.raises(ControlUnavailable):
        await adapter.control(heater=50)
    client.callback(client)
    with pytest.raises(ConnectionError):
        await adapter.read()
    await adapter.disconnect()
    client.disconnect.assert_awaited_once()
    client.notify(None, bytearray(BT + ET))
    assert not adapter._samples and not adapter.connected


@pytest.mark.parametrize("count", [0, 1, 2])
async def test_ble_discovery_requires_exactly_one_named_service_match(monkeypatch, count):
    monkeypatch.setattr("bleak.BleakClient", FakeBLE)
    devices = [SimpleNamespace(name="SANTOKER", address=str(i)) for i in range(count)]
    matches = {
        str(i): (device, SimpleNamespace(local_name="santoker", service_uuids=[santoker_rx._SERVICE]))
        for i, device in enumerate(devices)
    }
    # An unrelated UART peripheral must never become an automatic candidate.
    matches["other"] = (SimpleNamespace(name="other"), SimpleNamespace(
        local_name="other", service_uuids=[santoker_rx._SERVICE],
    ))
    monkeypatch.setattr("bleak.BleakScanner.discover", AsyncMock(return_value=matches))
    adapter = SantokerRXAdapter()
    if count == 1:
        await adapter.connect()
        assert adapter._ble.device is devices[0]
        await adapter.disconnect()
    else:
        with pytest.raises(ConnectionError, match=f"found {count}"):
            await adapter.connect()
        assert not adapter.connected


async def test_ble_subscribe_failure_and_cancellation_disconnect(monkeypatch):
    monkeypatch.setattr("bleak.BleakClient", FakeBLE)
    for error in [RuntimeError("notify failed"), asyncio.CancelledError()]:
        monkeypatch.setattr(FakeBLE, "start_notify", AsyncMock(side_effect=error))
        adapter = SantokerRXAdapter(address="exact-device")
        with pytest.raises(type(error)):
            await adapter.connect()
        FakeBLE.instances[-1].disconnect.assert_awaited_once()
        assert not adapter.connected and not adapter._samples


@pytest.mark.parametrize("silence", ["no_stream", "connect_timeout"])
async def test_ble_silence_tells_the_user_about_bluetooth_not_the_wifi_host(monkeypatch, silence):
    from manager import _format_connection_error
    from roaster_registry import ROASTER_REGISTRY

    class SilentBLE(FakeBLE):
        def __init__(self, device, **kwargs):
            super().__init__(device, **kwargs)
            if silence == "connect_timeout":
                self.connect = AsyncMock(side_effect=TimeoutError())

        async def start_notify(self, characteristic, callback):
            pass  # Subscribed, but the roaster never sends BT/ET.

    monkeypatch.setattr("bleak.BleakClient", SilentBLE)
    monkeypatch.setattr(santoker_rx, "_SAMPLE_TIMEOUT", 0.01)
    adapter = SantokerRXAdapter(address="exact-device")
    with pytest.raises(ConnectionError) as caught:
        await adapter.connect()
    assert not adapter.connected
    params = ROASTER_REGISTRY["santoker_rx"]["default_params"]
    message = _format_connection_error(caught.value, "santoker_rx", params)
    assert "블루투스" in message
    assert params["host"] not in message and "네트워크" not in message


async def test_tcp_passive_stream_and_eof():
    close = asyncio.Event()
    received = []

    async def serve(reader, writer):
        writer.write(b"junk" + BT[:7])
        await writer.drain()
        writer.write(BT[7:] + ET)
        await writer.drain()
        await close.wait()
        writer.close()
        await writer.wait_closed()
        received.append(await reader.read())

    server = await asyncio.start_server(serve, "127.0.0.1", 0)
    adapter = SantokerRXAdapter(mode="tcp", host="127.0.0.1", port=server.sockets[0].getsockname()[1])
    try:
        await adapter.connect()
        assert (await adapter.read()).et == 250.0
        task = adapter._reader_task
        close.set()
        await asyncio.wait_for(task, 1)
        with pytest.raises(ConnectionError):
            await adapter.read()
    finally:
        close.set()
        await adapter.disconnect()
        server.close()
        await server.wait_closed()
    assert received == [b""]


async def test_silent_socket_is_not_connected(monkeypatch):
    monkeypatch.setattr(santoker_rx, "_SAMPLE_TIMEOUT", 0.01)
    reader = asyncio.StreamReader()
    writer = SimpleNamespace(close=lambda: None, wait_closed=AsyncMock())
    monkeypatch.setattr(santoker_rx.asyncio, "open_connection", AsyncMock(return_value=(reader, writer)))
    adapter = SantokerRXAdapter(mode="tcp")
    with pytest.raises(TimeoutError):
        await adapter.connect()
    assert not adapter.connected and adapter._reader_task is None
    writer.wait_closed.assert_awaited_once()


@pytest.mark.parametrize("kwargs", [{"mode": "udp"}, {"mode": {}}, {"mode": []}, {"address": 123}, {"mode": "tcp", "host": ""}, {"mode": "tcp", "port": 0}, {"mode": "tcp", "port": True}])
def test_invalid_connection_parameters(kwargs):
    with pytest.raises(ValueError):
        SantokerRXAdapter(**kwargs)
