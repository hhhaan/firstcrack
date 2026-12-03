import json
from unittest import mock

from adapters.probat_ws import ProbatWSAdapter


async def test_air_temperature_nodes_become_extra_readings():
    adapter = ProbatWSAdapter(
        channel_nodes={
            "BT": "beanTemp",
            "ET": "ambientTemp",
            "heater": "burner",
            "AT": "intakeAirTemp",
            "exhaust_AT": "exhaustAirTemp",
            "cooling_AT": "coolingAirTemp",
        }
    )
    frame = {"id": 7, "data": {"beanTemp": 201.24, "ambientTemp": 230, "burner": 55, "exhaustAirTemp": 180.06}}
    adapter._ws = mock.AsyncMock()
    adapter._ws.recv.return_value = json.dumps(frame)

    with mock.patch("adapters.probat_ws.random.randint", return_value=7):
        reading = await adapter.read()

    assert (reading.bt, reading.et, reading.heater, reading.fan) == (201.2, 230.0, 55.0, None)
    assert reading.extra_readings == [
        {"id": "AT", "label": "Intake air", "unit": "°C", "value": None},
        {"id": "exhaust_AT", "label": "Exhaust air", "unit": "°C", "value": 180.1},
        {"id": "cooling_AT", "label": "Cooling air", "unit": "°C", "value": None},
    ]
