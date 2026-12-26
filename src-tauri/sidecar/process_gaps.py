"""When this process was not scheduled. The desktop host compares it with its own gaps.

Both processes late over the same time means the whole PC froze; only the host late means the app did.
A thread, not an asyncio task: a busy event loop is not a frozen process.
"""

import threading
import time
from collections import deque

CHECK_S = 0.25
GAP_S = 1.5


class ProcessGaps:
    def __init__(self) -> None:
        self._gaps: deque[tuple[float, float]] = deque(maxlen=8)
        self._last: float | None = None
        self._stop = threading.Event()
        self._thread = threading.Thread(target=self._run, name="process-gaps", daemon=True)

    def observe(self, now: float) -> None:
        if self._last is not None and now - self._last >= GAP_S:
            self._gaps.append((now, now - self._last))
        self._last = now

    def snapshot(self, now: float) -> list[dict[str, int]]:
        return [
            {"age_ms": round((now - ended) * 1000), "duration_ms": round(length * 1000)}
            for ended, length in list(self._gaps)
        ]

    def start(self) -> None:
        self._thread.start()

    def stop(self) -> None:
        self._stop.set()
        if self._thread.is_alive():
            self._thread.join(timeout=1)

    def _run(self) -> None:
        while not self._stop.wait(CHECK_S):
            self.observe(time.monotonic())
