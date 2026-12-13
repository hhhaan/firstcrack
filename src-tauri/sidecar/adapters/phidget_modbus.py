"""Phidget thermocouples and Modbus RTU on one machine, read only.

Mill City Roasters "Phidget & Delta/Shihlin controls" (Artisan) and Cropster MillCity
VERSION2A/2B/3: BT (and ET or a third probe) come from a Phidget board, while VFD frequency,
gas pressure and the panel's own temperatures come from Modbus.

Params are flat, as for the two adapters this one composes: every key goes to both, and each
takes its own (PhidgetAdapter: device_type, channel_bt/et, bt_*/et_*, server_*; ModbusAdapter:
mode, comport, baudrate, ..., modbus_registers). BT never comes from Modbus. ET comes from the
Phidget when channel_et is set, otherwise from modbus_registers["ET"] if present.
A third Phidget probe is optional: channel_it plus it_* overrides of the bt_* keys.

The Phidget is required: a BT failure fails the read. Modbus is not: when it fails, BT/ET keep
going with its values blank, and it is reconnected in the background.
"""

import asyncio
import logging
from contextlib import suppress
from typing import Any

import config
from adapters.base import Reading
from adapters.modbus import ModbusAdapter
from adapters.phidget import PhidgetAdapter
from control_guard import ControlUnavailable

_log = logging.getLogger(__name__)

_FEEDBACK_ROLES = ("heater", "fan", "drum")
# Longest a Modbus read may hold up BT. Healthy RTU reads take well under this; a silent device
# would otherwise cost 0.6 s per feedback channel (two 0.3 s attempts) and stretch the sampling.
_MODBUS_READ_BUDGET_S = 0.9
# Serial open + MODBUS_RTU_CONNECT_DELAY + an optional unit-bit read.
_MODBUS_CONNECT_TIMEOUT_S = 3.0
_IT_ID = "IT"


def _phidget_target(params: dict[str, Any], role: str) -> tuple[Any, Any, Any, Any]:
    """Model, serial, hub port, channel one Phidget role resolves to (None = any)."""
    model = params.get(f"{role}_device_type") or params.get("device_type", "TMP1101")
    serial = params.get(f"{role}_serial_number", params.get("serial_number"))
    default_channel = {"bt": 0, "et": 1}.get(role)
    return model, serial, params.get(f"{role}_hub_port"), params.get(f"channel_{role}", default_channel)


def _may_share_channel(a: tuple[Any, Any, Any, Any], b: tuple[Any, Any, Any, Any]) -> bool:
    return a[0] == b[0] and a[3] == b[3] and all(
        x is None or y is None or x == y for x, y in ((a[1], b[1]), (a[2], b[2]))
    )


class PhidgetModbusAdapter:
    def __init__(self, **params: Any) -> None:
        regs = params.get("modbus_registers")
        if not isinstance(regs, dict) or not any(isinstance(c, dict) for c in regs.values()):
            raise ValueError("Phidget + Modbus: modbus_registers가 비어 있습니다.")
        if regs.get("BT") is not None:
            raise ValueError("Phidget + Modbus: BT는 Phidget에서만 읽습니다. modbus_registers에서 BT를 빼세요.")
        phidget_et = params.get("channel_et", 1) is not None
        if phidget_et and regs.get("ET") is not None:
            raise ValueError("Phidget + Modbus: ET를 Phidget과 Modbus 둘 다에서 읽을 수 없습니다.")
        self._regs = {role: cfg for role, cfg in regs.items() if isinstance(cfg, dict)}
        self._phidget = PhidgetAdapter(**params)
        self._modbus = ModbusAdapter(**params)

        self._it: PhidgetAdapter | None = None
        self._it_label = params.get("it_label") or _IT_ID
        channel_it = params.get("channel_it")
        if channel_it is not None:
            if _IT_ID in self._regs:
                raise ValueError("Phidget + Modbus: 세 번째 프로브와 modbus_registers의 IT가 겹칩니다.")
            if params.get("server_host"):
                # Both instances would register and remove the same Phidget Network Server.
                raise ValueError("Phidget + Modbus: 세 번째 프로브는 USB 연결에서만 지원합니다.")
            it_target = _phidget_target(params, "it")
            for role in ("bt", "et") if phidget_et else ("bt",):
                if _may_share_channel(it_target, _phidget_target(params, role)):
                    raise ValueError(f"Phidget + Modbus: 세 번째 프로브가 {role.upper()}와 같은 채널입니다.")
            it_params = {f"bt_{key[3:]}": value for key, value in params.items()
                         if key.startswith("it_") and key != "it_label"}
            self._it = PhidgetAdapter(
                device_type=params.get("device_type", "TMP1101"),
                channel_bt=channel_it,
                channel_et=None,
                serial_number=params.get("serial_number"),
                **it_params,
            )

        # Bumped by disconnect(): a stale reconnect task must not bind a client afterwards.
        self._session = 0
        # Set only after ModbusAdapter.connect() returns. modbus.connected turns true earlier,
        # before its register plan is reset.
        self._modbus_up = False
        self._modbus_failures = 0
        self._reconnect_task: asyncio.Task[None] | None = None

    def diagnostic_history(self) -> list[dict[str, Any]]:
        events = self._phidget.diagnostic_history()
        if self._it is not None:
            events += [{**event, "channel": "it"} for event in self._it.diagnostic_history()]
        return sorted(events, key=lambda event: event["age_ms"])[:12]

    async def connect(self) -> None:
        session = self._session
        modbus = asyncio.create_task(self._connect_modbus())
        try:
            await self._phidget.connect()
            if self._it is not None:
                try:
                    await self._it.connect()
                except asyncio.CancelledError:
                    raise
                except Exception as exc:
                    # Optional probe: blank until the next connect.
                    _log.warning("Phidget third probe unavailable: %s", exc)
            modbus_error = await modbus
        except BaseException:
            modbus.cancel()
            with suppress(asyncio.CancelledError, Exception):
                await modbus
            await self.disconnect()
            raise
        if session != self._session:
            return
        if modbus_error is None:
            self._modbus_up = True
            self._modbus_failures = 0
        else:
            self._modbus_failed(session, modbus_error)

    async def _connect_modbus(self) -> Exception | None:
        try:
            await asyncio.wait_for(self._modbus.connect(), _MODBUS_CONNECT_TIMEOUT_S)
            return None
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            return exc

    def _modbus_failed(self, session: int, exc: BaseException | str) -> None:
        """Drop the client and reconnect in the background. Once per failure streak in the log."""
        if session != self._session:
            return
        self._modbus_up = False
        self._modbus_failures += 1
        if self._modbus_failures == 1:
            _log.warning("Modbus unavailable; BT/ET continue without its channels: %s", exc)
        if self._reconnect_task is None or self._reconnect_task.done():
            self._reconnect_task = asyncio.create_task(self._reconnect_modbus(session))

    async def _reconnect_modbus(self, session: int) -> None:
        backoffs = config.RECONNECT_BACKOFFS
        while session == self._session:
            # Always drop the old client first: a reply that arrives after a cancelled request
            # would pass as the answer to the next one (same count, another unit).
            await self._close_modbus()
            await asyncio.sleep(backoffs[min(self._modbus_failures - 1, len(backoffs) - 1)])
            if session != self._session:
                return
            error = await self._connect_modbus()
            if session != self._session:
                await self._close_modbus()
                return
            if error is None:
                self._modbus_up = True
                return
            self._modbus_failures += 1
            _log.debug("Modbus reconnect failed (%d): %s", self._modbus_failures, error)

    async def _close_modbus(self) -> None:
        try:
            await self._modbus.disconnect()
        except Exception:
            _log.warning("Modbus close failed", exc_info=True)

    async def _read_modbus(self, session: int) -> Reading | None:
        if not self._modbus_up:
            return None
        try:
            reading = await asyncio.wait_for(self._modbus.read(), _MODBUS_READ_BUDGET_S)
        except asyncio.CancelledError:
            self._modbus_failed(session, "read cancelled")
            raise
        except Exception as exc:
            self._modbus_failed(session, exc if str(exc) else type(exc).__name__)
            return None
        values = [getattr(reading, role) for role in _FEEDBACK_ROLES if role in self._regs]
        values += [item.get("value") for item in reading.extra_readings]
        if "ET" in self._regs:
            values.append(reading.et if reading.et > 0 else None)
        # ModbusAdapter blanks a failed feedback channel instead of raising: all blank = silent device.
        if all(value is None for value in values):
            self._modbus_failed(session, "no channel answered")
            return None
        if self._modbus_failures:
            _log.info("Modbus back after %d failed attempts", self._modbus_failures)
            self._modbus_failures = 0
        return reading

    async def _read_it(self) -> float | None:
        if self._it is None:
            return None
        try:
            return (await self._it.read()).bt
        except asyncio.CancelledError:
            raise
        except Exception:
            return None

    def _blank_modbus_extras(self) -> list[dict[str, Any]]:
        return [
            {"id": role, "label": cfg.get("label") or role, "unit": cfg.get("unit", ""), "value": None}
            for role, cfg in self._regs.items()
            if role not in {"BT", "ET", *_FEEDBACK_ROLES}
        ]

    async def read(self) -> Reading:
        session = self._session
        # Concurrent, so a slow Modbus never adds to the Phidget read; a Phidget error leaves Modbus alone.
        phidget, modbus, it = await asyncio.gather(
            self._phidget.read(), self._read_modbus(session), self._read_it(), return_exceptions=True
        )
        for result in (modbus, it):
            if isinstance(result, BaseException):
                raise result
        if isinstance(phidget, BaseException):
            raise phidget

        et, et_timestamp = phidget.et, phidget.et_timestamp
        if "ET" in self._regs:
            et = modbus.et if modbus is not None else -1.0
            et_timestamp = modbus.timestamp if modbus is not None else None
        feedback = {
            role: (getattr(modbus, role) if modbus is not None else None)
            if role in self._regs else getattr(phidget, role)
            for role in _FEEDBACK_ROLES
        }
        extras = list(phidget.extra_readings)
        if self._it is not None:
            extras.append({"id": _IT_ID, "label": self._it_label, "unit": "°C", "value": it})
        extras += modbus.extra_readings if modbus is not None else self._blank_modbus_extras()
        return Reading(
            bt=phidget.bt,
            et=et,
            timestamp=phidget.timestamp,
            et_timestamp=et_timestamp,
            extra_readings=extras,
            **feedback,
        )

    async def disconnect(self) -> None:
        self._session += 1
        self._modbus_up = False
        self._modbus_failures = 0
        task, self._reconnect_task = self._reconnect_task, None
        if task is not None and task is not asyncio.current_task():
            task.cancel()
            with suppress(asyncio.CancelledError, Exception):
                await task
        results = await asyncio.gather(
            self._phidget.disconnect(),
            *([self._it.disconnect()] if self._it is not None else []),
            self._modbus.disconnect(),
            return_exceptions=True,
        )
        for result in results:
            if isinstance(result, Exception):
                _log.warning("Phidget + Modbus disconnect step failed: %s", result)

    async def control(self, heater: float | None = None, fan: float | None = None, drum: float | None = None) -> None:
        raise ControlUnavailable("이 머신은 제어 쓰기를 지원하지 않습니다.")

    @property
    def connected(self) -> bool:
        return self._phidget.connected
