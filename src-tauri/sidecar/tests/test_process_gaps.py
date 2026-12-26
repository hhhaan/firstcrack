from aiohttp.test_utils import TestClient, TestServer

from main import create_app
from process_gaps import ProcessGaps


def test_only_a_late_check_is_a_gap():
    gaps = ProcessGaps()
    for now in (10.0, 10.25, 11.7, 17.7, 17.95):
        gaps.observe(now)
    assert gaps.snapshot(18.7) == [{"age_ms": 1000, "duration_ms": 6000}]


def test_keeps_the_latest_gaps_only():
    gaps = ProcessGaps()
    for index in range(20):
        gaps.observe(index * 2.0)
    assert len(gaps.snapshot(40.0)) == 8


async def test_the_host_can_ask_for_gaps():
    async with TestClient(TestServer(create_app())) as client:
        gaps = client.server.app["process_gaps"]
        gaps.stop()  # Its thread observes the real clock.
        gaps.observe(0.0)
        gaps.observe(3.0)
        response = await client.get("/process-gaps")
        assert response.status == 200
        assert (await response.json())["gaps"][0]["duration_ms"] == 3000
