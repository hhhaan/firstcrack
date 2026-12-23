"""One scaling rule for Modbus and S7 channels: raw = value × multiplier + raw_offset."""

import math
from typing import Any


def finite_number(value: Any) -> bool:
    return not isinstance(value, bool) and isinstance(value, (int, float)) and math.isfinite(value)


def valid_scaling(spec: dict[str, Any]) -> bool:
    """multiplier: finite, nonzero (negative allowed). raw_offset: finite. Both optional."""
    if "multiplier" in spec and not (finite_number(spec["multiplier"]) and spec["multiplier"] != 0):
        return False
    return "raw_offset" not in spec or finite_number(spec["raw_offset"])


def unscale(value: float, cfg: dict[str, Any]) -> float:
    """Read side of raw = value × multiplier + raw_offset: value = (raw − raw_offset) / multiplier.

    raw here is the decoded number after div. Absent fields leave the value untouched.
    """
    if "multiplier" not in cfg and "raw_offset" not in cfg:
        return value
    return (value - cfg.get("raw_offset", 0)) / cfg.get("multiplier", 1)
