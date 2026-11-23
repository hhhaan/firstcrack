/**
 * Between batches, BT has bottomed out after Drop once it rises this far above its lowest valid
 * reading. Shared by the automatic Charge rearm, the automatic hopper, reheat and the PID loop.
 */
export const TURNAROUND_RISE_C = 5;

/** No automatic Charge path acts within this long of Drop. A floor, not a tuned value. */
export const TURNAROUND_FLOOR_MS = 60_000;

/**
 * Lowest BT that two consecutive valid readings both reached. A single dip or spike never lowers it,
 * so one bad reading cannot fake a bottom. Pass each reading once.
 */
const sustainedLow = (min: number, previous: number | null, current: number): number =>
    previous == null ? min : Math.min(min, Math.max(previous, current));

/** One wait's bottom search: the bottom so far, the last reading, and how many readings in a row sit 5°C above it. */
export type Turnaround = { min: number; last: number | null; rises: number };

export const newTurnaround = (): Turnaround => ({ min: Number.POSITIVE_INFINITY, last: null, rises: 0 });

/**
 * Count one reading. The caller passes each valid reading once, and only readings taken after the
 * floor. How many rises it needs before acting is the caller's rule.
 */
export const noteTurnaround = ({ min, last, rises }: Turnaround, bt: number): Turnaround => {
    const low = sustainedLow(min, last, bt);
    return { min: low, last: bt, rises: bt >= low + TURNAROUND_RISE_C ? rises + 1 : 0 };
};

/**
 * The first minute of a wait has passed on the host clock and on the sidecar read clock (seconds).
 * Both must hold: the host clock can be set forward. No read clock yet means not passed.
 */
export const turnaroundFloorPassed = (
    sinceMs: number,
    hostMs: number,
    sinceDevice: number | null,
    deviceTimestamp: number | null | undefined,
): boolean =>
    hostMs - sinceMs >= TURNAROUND_FLOOR_MS &&
    sinceDevice != null &&
    deviceTimestamp != null &&
    (deviceTimestamp - sinceDevice) * 1000 >= TURNAROUND_FLOOR_MS;
