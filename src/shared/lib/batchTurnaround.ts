/**
 * Between batches, BT has bottomed out after Drop once it rises this far above its lowest valid
 * reading. Shared by the automatic Charge rearm, reheat and the PID loop.
 */
export const TURNAROUND_RISE_C = 5;

/** No automatic Charge path acts within this long of Drop. A floor, not a tuned value. */
export const TURNAROUND_FLOOR_MS = 60_000;

/**
 * Lowest BT that two consecutive valid readings both reached. A single dip or spike never lowers it,
 * so one bad reading cannot fake a bottom. Pass each reading once.
 */
export const sustainedLow = (min: number, previous: number | null, current: number): number =>
    previous == null ? min : Math.min(min, Math.max(previous, current));
