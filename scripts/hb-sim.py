#!/usr/bin/env python3
"""HB-Roaster Model S on a fake USB serial port (macOS / Linux).

The app connects with the real "HB-Roaster Model S (USB)" preset, so pyserial, the TC4
adapter, and reconnect all run as shipped. The "가상 머신 (HB-Roaster Model S)" preset
skips the serial port, so it cannot lose USB. BT/ET follow the same recorded curve.

    src-tauri/sidecar/.venv/bin/python scripts/hb-sim.py

Add a machine: HB / Model S, Serial Port = the path printed at start. Then type:

    u  unplug USB (the port disappears)
    p  plug it back in under the same name
    n  plug it back in under another name, as a different USB socket does
    c  toggle: the board answers CHAN, or stays silent
    r  jump to the Charge drop
    q  quit

Not known from real hardware: whether the board answers CHAN. One customer Mac measured
612-626 ms per read (Sentry, 2026-12-11), which fits both settings of `c`.
Unplugging gives EIO here; real USB gave ENXIO (Sentry FC-6). The app handles both alike.

`u` makes a Tauri-spawned sidecar report to Sentry like a customer's. To avoid that:
SIDECAR_DISABLE_SENTRY=1 pnpm tauri dev
"""

import asyncio
import os
import select
import sys
import tempfile
import threading
import time
import tty
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "src-tauri" / "sidecar"))

from adapters.virtual import _BBP_END, VirtualMachineAdapter  # noqa: E402
from adapters.virtual_devices import _HbBoard  # noqa: E402
from roaster_registry import ROASTER_REGISTRY  # noqa: E402

PORT = str(Path(tempfile.gettempdir()) / "cu.usbserial-130")
OTHER_PORT = str(Path(tempfile.gettempdir()) / "cu.usbserial-140")
READ_DELAY = 0.2  # READ conversion time that gives ~0.6 s per app read when CHAN is answered.


class HbSim:
    def __init__(self, port: str = PORT, other_port: str = OTHER_PORT) -> None:
        self._ports = (port, other_port)
        self.port: str | None = None
        self.answers_chan = True
        self._curve = VirtualMachineAdapter()
        asyncio.run(self._curve.connect())
        params = ROASTER_REGISTRY["hb_model_s"]["default_params"]
        self._board = _HbBoard(self._curve._curve_temperatures, params["bt_channel"], params["et_channel"])
        self._master = -1
        self._thread: threading.Thread | None = None

    def plug(self, other: bool = False) -> None:
        self.unplug()
        port = self._ports[other]
        if os.path.lexists(port) and not os.path.islink(port):
            raise FileExistsError(f"{port} is not a simulator port")
        master, slave = os.openpty()
        tty.setraw(slave)
        Path(port).unlink(missing_ok=True)  # Left by a killed run.
        os.symlink(os.ttyname(slave), port)
        self._master, self.port = master, port
        self._thread = threading.Thread(target=self._serve, args=(master, slave), daemon=True)
        self._thread.start()

    def unplug(self) -> None:
        if self.port is None:
            return
        Path(self.port).unlink(missing_ok=True)
        self.port, self._master = None, -1
        if self._thread is not None:
            self._thread.join()

    def jump_to_charge(self) -> None:
        self._curve._connect_time = time.monotonic() - _BBP_END

    def _serve(self, master: int, slave: int) -> None:
        """Owns both ends: closing them here is what the app sees as USB removal."""
        pending = b""
        try:
            while self._master == master:
                if not select.select([master], [], [], 0.05)[0]:
                    continue
                pending += os.read(master, 256)
                while b"\n" in pending:
                    line, pending = pending.split(b"\n", 1)
                    self._answer(master, line)
        finally:
            os.close(master)
            os.close(slave)

    def _answer(self, master: int, line: bytes) -> None:
        try:
            self._board.write(line)
        except ValueError as exc:
            print(exc)
            return
        reply = self._board.readline()
        if line.startswith(b"CHAN") and not self.answers_chan:
            return
        if line.startswith(b"READ") and self.answers_chan:
            time.sleep(READ_DELAY)
        os.write(master, reply)


def main() -> None:
    sim = HbSim()
    sim.plug()
    print(__doc__.split("Then type:")[1].split("Not known")[0])
    try:
        while True:
            chan = "answers CHAN" if sim.answers_chan else "silent on CHAN"
            key = input(f"[{sim.port or 'unplugged'} | {chan}] > ").strip().lower()
            if key == "u":
                sim.unplug()
            elif key in ("p", "n"):
                sim.plug(other=key == "n")
            elif key == "c":
                sim.answers_chan = not sim.answers_chan
            elif key == "r":
                sim.jump_to_charge()
            elif key == "q":
                break
    except (EOFError, KeyboardInterrupt):
        pass
    finally:
        sim.unplug()


if __name__ == "__main__":
    main()
