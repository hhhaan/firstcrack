import json
from unittest import mock

from adapters.probat_ws import ProbatWSAdapter
from roaster_registry import ROASTER_REGISTRY


async def test_air_temperature_nodes_become_extra_readings():
    adapter = ProbatWSAdapter(channel_nodes=ROASTER_REGISTRY["probat_ws"]["default_params"]["channel_nodes"])
    frame = {"id": 7, "data": {"beanTemp": 201.24, "ambientTemp": 230, "burner": 55, "exhaustAirTemp": 180.06}}
    adapter._ws = mock.AsyncMock()
    adapter._ws.recv.return_value = json.dumps(frame)

    with mock.patch("adapters.probat_ws.random.randint", return_value=7):
        reading = await adapter.read()

    assert (reading.bt, reading.et, reading.heater, reading.fan) == (201.2, 180.1, 55.0, None)
    assert reading.extra_readings == [
        {"id": "AT", "label": "Intake air", "unit": "°C", "value": None},
        {"id": "ambient_AT", "label": "Ambient air", "unit": "°C", "value": 230.0},
        {"id": "cooling_AT", "label": "Cooling air", "unit": "°C", "value": None},
    ]
