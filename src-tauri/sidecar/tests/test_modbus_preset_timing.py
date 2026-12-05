"""Every Modbus preset keeps BT/ET on time when its optional channels never answer.

A plain Trinitas T2 never answered the airflow read added in v1.3.32; each sample then took 3 s
instead of 1 s, and auto Charge and TP detection failed. A new optional channel must not do that again.
"""

import asyncio
import time
from unittest.mock import AsyncMock, MagicMock

import pytest

import config
from adapters.modbus import ModbusAdapter
from roaster_registry import ROASTER_REGISTRY

_CORE = {"BT", "ET", "heater", "fan", "drum"}
# The Active Roast poll interval. One read must finish inside it.
_POLL_S = 1.0

_PRESETS = sorted(
    key
    for key, entry in ROASTER_REGISTRY.items()
    if entry.get("protocol") == "modbus"
    and isinstance((entry.get("default_params") or {}).get("modbus_registers"), dict)
    and any(role not in _CORE and cfg for role, cfg in entry["default_params"]["modbus_registers"].items())
)


def test_presets_with_optional_channels_are_covered():
    assert "trinitas_t2_air" in _PRESETS
    assert "trinitas_t2" not in _PRESETS


@pytest.mark.parametrize("key", _PRESETS)
async def test_unanswered_optional_channels_keep_a_read_under_the_poll_interval(key):
    params = ROASTER_REGISTRY[key]["default_params"]
    regs = params["modbus_registers"]
    mode = params.get("mode", "tcp")
    timeout = config.MODBUS_RTU_TIMEOUT if mode in ("rtu", "ascii") else config.MODBUS_TCP_TIMEOUT
    optional = {(cfg["register"], cfg.get("unit_id", 1)) for role, cfg in regs.items() if role not in _CORE and cfg}
    core = {(cfg["register"], cfg.get("unit_id", 1)) for role, cfg in regs.items() if role in _CORE and cfg}

    adapter = ModbusAdapter(**params)
    client = AsyncMock()
    client.connected = True

    async def read(address, count=1, device_id=1, **_):
        if (address, device_id) in optional and (address, device_id) not in core:
            await asyncio.sleep(timeout)
            raise IOError("no response")
        response = MagicMock()
        response.isError.return_value = False
        response.registers = [0] * count
        response.bits = [False] * count
        return response

    for name in ("read_holding_registers", "read_input_registers", "read_coils", "read_discrete_inputs"):
        setattr(client, name, AsyncMock(side_effect=read))
    client.write_register = AsyncMock(return_value=MagicMock(isError=lambda: False))
    adapter._client = client
    adapter._plan_blocks()  # connect() does this

    started = time.monotonic()
    await adapter.read()

    assert time.monotonic() - started < _POLL_S
