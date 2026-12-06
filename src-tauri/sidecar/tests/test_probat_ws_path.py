import json
from unittest import mock

import pytest

from adapters.probat_ws import ProbatWSAdapter

# Artisan Prisma/PLC.aset: host 192.168.4.1, port 8080, empty path, BT/ET sent in tenths.
PRISMA_NODES = {"BT": "grano", "ET": "aire", "heater": "quemador", "drum": "tambor", "fan": "soplador"}


def test_default_url_unchanged():
    assert ProbatWSAdapter(host="10.0.0.5")._url() == "ws://10.0.0.5/WebSocket"
    assert ProbatWSAdapter(host="10.0.0.5", port=8080)._url() == "ws://10.0.0.5:8080/WebSocket"


def test_custom_path_and_port():
    # Empty path is a real value (Artisan builds ws://host:port/), not "use the default".
    assert ProbatWSAdapter(host="192.168.4.1", port=8080, ws_path="")._url() == "ws://192.168.4.1:8080/"
    assert ProbatWSAdapter(host="h", port=81, ws_path="/api/ws")._url() == "ws://h:81/api/ws"
    assert ProbatWSAdapter(host="h", ws_path="live")._url() == "ws://h/live"


@pytest.mark.parametrize("kwargs", [{"ws_path": None}, {"ws_path": "a b"}, {"channel_scales": {"BT": 0}},
                                    {"channel_scales": {"BT": "0.1"}}, {"channel_scales": [0.1]}])
def test_invalid_params(kwargs):
    with pytest.raises(ValueError):
        ProbatWSAdapter(channel_nodes=PRISMA_NODES, **kwargs)


async def test_connect_uses_configured_url():
    adapter = ProbatWSAdapter(host="192.168.4.1", port=8080, ws_path="", channel_nodes=PRISMA_NODES)
    with mock.patch("websockets.connect", new=mock.AsyncMock(return_value=mock.AsyncMock())) as connect:
        await adapter.connect()
    assert connect.call_args.args[0] == "ws://192.168.4.1:8080/"


async def test_prisma_frame_with_tenths_scale():
    adapter = ProbatWSAdapter(channel_nodes=PRISMA_NODES, ws_path="", port=8080,
                              channel_scales={"BT": 0.1, "ET": 0.1})
    frame = {"id": 7, "data": {"grano": 2013, "aire": 2456, "quemador": 55, "tambor": 40, "soplador": 70}}
    adapter._ws = mock.AsyncMock()
    adapter._ws.recv.return_value = json.dumps(frame)
    with mock.patch("adapters.probat_ws.random.randint", return_value=7):
        reading = await adapter.read()
    assert (reading.bt, reading.et, reading.heater, reading.drum, reading.fan) == (201.3, 245.6, 55.0, 40.0, 70.0)
    assert reading.extra_readings == []
