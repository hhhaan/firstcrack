"""Bounded sensor-only context for existing hardware error events; never writes to disk."""
from __future__ import annotations

import gzip
import json
import math
from collections import deque
from typing import Any

ATTACHMENT_FILENAME = "fc-sidecar-v1.json.gz"
EVENTS = frozenset({
    "read_failed_disconnected", "first_read_failed", "slow_sensor_read", "reconnect_failed",
})
WINDOW_SECONDS = 30.0
MAX_FRAMES = 128
MAX_JSON_BYTES = 64 * 1024
MAX_GZIP_BYTES = 32 * 1024
COOLDOWN_SECONDS = 60.0


def _number(value: Any) -> float | None:
    if type(value) not in (int, float):
        return None
    try:
        value = float(value)
    except (OverflowError, ValueError):
        return None
    return value if math.isfinite(value) else None


class DiagnosticCapture:
    def __init__(self) -> None:
        self.frames: deque[tuple[float, dict[str, Any]]] = deque(maxlen=MAX_FRAMES)
        self._attached_at: dict[str, float] = {}

    def clear_frames(self) -> None:
        self.frames.clear()

    def _prune(self, now: float) -> None:
        while self.frames and now - self.frames[0][0] > WINDOW_SECONDS:
            self.frames.popleft()

    def record(self, payload: dict[str, Any], now: float) -> None:
        if self.frames and now < self.frames[-1][0]:
            self.frames.clear()
        self._prune(now)
        # Copy only primitive allowlisted fields, never retain the source response.
        self.frames.append((now, {
            "bt": _number(payload.get("bt")),
            "et": _number(payload.get("et")),
            "ror": _number(payload.get("ror")) if payload.get("bt") is not None else None,
            "stale": payload.get("stale") is True,
            "reconnecting": payload.get("reconnecting") is True,
        }))

    def attachment(self, event: str, now: float) -> bytes | None:
        if event not in EVENTS:
            return None
        self._prune(now)
        last = self._attached_at.get(event)
        if last is not None and now - last < COOLDOWN_SECONDS:
            return None
        if not self.frames:
            return None
        if not any(frame["bt"] is not None and not frame["stale"] for _, frame in self.frames):
            terminal = self.frames[-1][1]
            if event != "first_read_failed" or terminal != {
                "bt": None, "et": None, "ror": None, "stale": False, "reconnecting": True,
            }:
                return None
        first = self.frames[0][0]
        frames = [
            {"t": max(0, min(30_000, int(round((at - first) * 1000)))), **frame}
            for at, frame in self.frames
        ]
        raw = json.dumps(
            {"version": 1, "event": event, "frames": frames},
            separators=(",", ":"), allow_nan=False,
        ).encode("utf-8")
        if len(raw) > MAX_JSON_BYTES:
            return None
        compressed = gzip.compress(raw, mtime=0)
        if len(compressed) > MAX_GZIP_BYTES:
            return None
        self._attached_at[event] = now
        return compressed
