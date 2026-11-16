# BBP preheat PID and hopper target (#1124, #1127)

Decisions from 2026-11-15–17 (PR #1174). Read before changing the wait PID,
its target, or the hopper opening rule.

## Wait PID

- A PID run carries `until: "drop" | "charge"`. The UI only starts `charge`
  runs, and only outside a roast (`!roasting`). `drop` keeps the old release
  rules and stays covered by tests.
- A `charge` run survives `/reset` and Drop auto-release. At Charge the
  frontend sends `/pid/off {mode: "charge", charge_age_s}`. The sidecar writes
  the duty from the tick at bean entry, not the duty after the bean-drop
  reaction. With no tick it writes the seed; after a safety fault it writes 0.
- Replay sees Charge only after the wait PID is off.
- Charge duty is one point, not an average. We have no measurement to size a
  window.

## Target temperature

- Default target = the selected reference's charge temperature:
  `roast_profiles.charge_temp_celsius`, or `charge_temp_celsius` of a history
  reference session. If neither exists, the slider falls back to 200°C.
- A reference recorded on another machine gives no default. The check is the
  same `replayMachineMismatch` that blocks Replay. Probe placement differs
  between machines, so its BT number is not a target here.
- The operator adjusts the target per batch with the PID `Target` slider. The
  slider value is not saved. It resets to the default when the PID turns off.
- Editing the stored profile value is not built yet. See open items.

### Why the stored charge temperature can be wrong

`chargeTemp` is the last BBP sample's BT before the Charge time
(`splitBatchBbp`). It can be off for three reasons. The order is by size.

1. **Late Charge.** A manual Charge pressed after the beans went in records
   BT that has already dropped. Auto Charge moves the time back to bean entry,
   but only as well as detection works (#448).
2. **Filter lag.** Charging while BT still rises records a lagged number. The
   PID PV (`_bt_pid_ema`) and the displayed BT use different filters.
3. **Thermal state.** The same BT after minutes of PID hold is not the same
   drum energy as BT passing upward. This is a repeatability error, not a
   number error.

Response: the profile value is only a default, and the operator can change
it. Item 3 would need a "hold for N minutes after reaching target" rule. That
is out of scope until real batches show the spread.

## Hopper opening

- Phase lock (`preheating` / `standby` only) was already on main.
- BT condition: `PV >= target − 2°C` (`HOPPER_TARGET_TOLERANCE_C`). 2°C is the
  same band as the history scorecard's charge temperature, so "target" means
  one thing everywhere. Tune it on the machine.
  - Wait PID running: target = PID `sv`, PV = the PID's own `pv`. This avoids
    a gate that never opens because two filters disagree.
  - Wait PID off: target = the reference charge temperature, PV = displayed BT.
  - No target (no reference, or another machine's): phase lock only.
- Once reached, the hopper stays open for that wait phase. A dip near the
  target does not close it. A different target or a phase change clears the
  latch (`hopperReachedTarget`).
- One selector (`selectHopperOpenAllowed`) drives both the button and the
  `canOpenHopper()` guard in `sidecar.ts`.

## Not doing

- Auto-opening the hopper when BT reaches the target, and auto-closing after
  Charge. The app cannot see beans in the hopper or a person watching, and
  this conflicts with the Giesen fill limits in #741.
- Enforcing the BT condition in the sidecar. The frontend guard is enough for
  now. The sidecar already knows the wait PID `sv` if this is needed later.
- Hold-time limits, output caps, and gain changes.

## Open items

- [ ] Wait PID FAULT while waiting does not retry the heater-0 write
      (`pidRelease` returns null for `charge` + `!roasting`). Return `zero`
      for `fault` there.
- [ ] Profile edit input for `charge_temp_celsius`. Re-deriving the profile
      from another source session overwrites it with that session's measured
      value (#352). A separate `charge_target_celsius` column would avoid
      that and needs a migration.
- [ ] Tolerance value from real batches.
- [ ] Hopper button location: it sits in the door popover, which is hard to
      reach for an action used every batch.
- [ ] `fill_open` success → Charge (Charge half of #1119).
