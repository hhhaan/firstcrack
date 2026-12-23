import dataclasses
from collections.abc import Callable
from typing import Any, Protocol


@dataclasses.dataclass
class Reading:
    bt: float        # Bean Temperature °C  (-1.0 = no data)
    et: float        # Environment Temperature °C
    heater: float | None  # 0-100. None = 이 머신에 화력 피드백 채널이 없다 (0은 측정값 0)
    fan: float | None  # Read-map unit: motor output (%) or airflow pressure (Pa); None = no feedback
    drum: float | None  # RPM or %. None = 이 머신에 드럼 피드백 채널이 없다
    timestamp: float # time.monotonic()
    extra_readings: list[dict[str, str | float | bool | None]] = dataclasses.field(
        default_factory=list
    )
    et_timestamp: float | None = None  # Independent ET acquisition time; None uses timestamp.


class DeviceNotFound(ConnectionError):
    """No matching device was enumerated, e.g. the USB cable is out or the roaster is off.

    Raised only before a session opens. A device that drops during reads raises its own I/O error.
    """


class SensorReader(Protocol):
    """The read every adapter serves. An adapter that subclasses this is async by contract,
    even when it only returns the latest sample."""

    async def read(self) -> Reading: ...


class ProbeActuators(Protocol):
    """Outputs the manager awaits on adapters that have them. Subclass only when all four exist:
    the manager finds them with hasattr."""

    async def set_temperature_setpoint(self, value: float, spec: dict[str, Any]) -> None: ...

    async def door_probe(
        self, write: int | None, *, is_current: Callable[[], bool] | None = None,
        write_gate: Callable[[bool], None] | None = None,
    ) -> dict[str, Any]: ...

    async def cooling_fan_probe(self, on: bool | None) -> dict[str, Any]: ...

    async def stirrer_probe(self, on: bool | None) -> dict[str, Any]: ...
