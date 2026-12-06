/**
 * Between batches, BT has bottomed out after Drop once it rises this far above its lowest valid
 * reading. Shared by the automatic Charge rearm, the automatic hopper, reheat, the Charge-temperature
 * alarm and the PID loop. Mirrored with the first-minute floor in the sidecar's `door_shadow.py`.
 */
export const TURNAROUND_RISE_C = 5;

/** No automatic Charge path acts within this long of Drop. A floor, not a tuned value. */
const TURNAROUND_FLOOR_MS = 60_000;

/** A reading at or beyond these (°C) is a probe fault, never a bottom or a rise. */
const BOTTOM_MIN_C = 0;
const BOTTOM_MAX_C = 400;

/**
 * Lowest BT that two consecutive valid readings both reached. A single dip or spike never lowers it,
 * so one bad reading cannot fake a bottom.
 */
const sustainedLow = (min: number, previous: number | null, current: number): number =>
    previous == null ? min : Math.min(min, Math.max(previous, current));

/** One wait's bottom search: the bottom so far, the last reading, and how many readings in a row sit 5°C above it. */
type Turnaround = { min: number; last: number | null; rises: number };

const newTurnaround = (): Turnaround => ({ min: Number.POSITIVE_INFINITY, last: null, rises: 0 });

const noteTurnaround = ({ min, last, rises }: Turnaround, bt: number): Turnaround => {
    const low = sustainedLow(min, last, bt);
    return { min: low, last: bt, rises: bt >= low + TURNAROUND_RISE_C ? rises + 1 : 0 };
};

/**
 * Bottom evidence of one waiting period between Drop and the next Charge. Each user decides which
 * readings it admits (valid, fresh), when it acts on `seen`, and when the evidence starts over.
 */
export type WaitEvidence = {
    /** Host clock when the period started. */
    sinceMs: number;
    /** Sidecar read clock (seconds) of the first reading received in the period. null = none yet. */
    sinceDevice: number | null;
    /** Receipt and read clocks of the last reading noted. Each reading counts once. */
    lastReceivedAtMs: number;
    lastDevice: number;
    /** Readings after the first minute only. */
    seen: Turnaround;
};

type WaitReading = {
    bt: number;
    /** Host clock when the reading arrived. */
    receivedAtMs: number;
    /** Sidecar read clock of the reading, in seconds. */
    deviceTimestamp: number | null | undefined;
};

/**
 * A reading already on hand when the period starts may still start the read clock if it arrived at
 * `sinceMs` or later. It never counts toward the bottom: it is inside the first minute.
 */
export const newWaitEvidence = (sinceMs: number): WaitEvidence => ({
    sinceMs,
    sinceDevice: null,
    lastReceivedAtMs: Number.NEGATIVE_INFINITY,
    lastDevice: Number.NEGATIVE_INFINITY,
    seen: newTurnaround(),
});

/**
 * The first minute of the period has passed on the host clock and on the sidecar read clock.
 * Both must hold: the host clock can be set forward. No read clock yet means not passed.
 */
export const waitFloorPassed = (
    wait: WaitEvidence,
    hostMs: number,
    deviceTimestamp: number | null | undefined,
): boolean =>
    hostMs - wait.sinceMs >= TURNAROUND_FLOOR_MS &&
    wait.sinceDevice != null &&
    deviceTimestamp != null &&
    (deviceTimestamp - wait.sinceDevice) * 1000 >= TURNAROUND_FLOOR_MS;

/**
 * Note one admitted reading. Returns the same object when the reading is ignored: out of range,
 * without a read clock, or not newer than the last one on both clocks. `seen` changes only when the
 * reading counted, i.e. it arrived after the first minute.
 */
export const noteWaitReading = <T extends WaitEvidence>(
    wait: T,
    { bt, receivedAtMs, deviceTimestamp }: WaitReading,
): T => {
    if (
        !(bt > BOTTOM_MIN_C && bt < BOTTOM_MAX_C) ||
        !Number.isFinite(receivedAtMs) ||
        deviceTimestamp == null ||
        !Number.isFinite(deviceTimestamp) ||
        receivedAtMs <= wait.lastReceivedAtMs ||
        deviceTimestamp <= wait.lastDevice
    )
        return wait;
    // A reading cached from before the period would start the read clock early.
    const sinceDevice = wait.sinceDevice ?? (receivedAtMs >= wait.sinceMs ? deviceTimestamp : null);
    const next: T = { ...wait, sinceDevice, lastReceivedAtMs: receivedAtMs, lastDevice: deviceTimestamp };
    // A probe blip at Drop, or a late render of an early reading, is never the bottom.
    if (waitFloorPassed(next, receivedAtMs, deviceTimestamp)) next.seen = noteTurnaround(wait.seen, bt);
    return next;
};

/** Forget the bottom but keep the first minute already served. The reading on hand never counts. */
export const clearWaitBottom = <T extends WaitEvidence>(wait: T, cachedReceivedAtMs: number | null | undefined): T => ({
    ...wait,
    lastReceivedAtMs: Math.max(wait.lastReceivedAtMs, cachedReceivedAtMs ?? Number.NEGATIVE_INFINITY),
    seen: newTurnaround(),
});
