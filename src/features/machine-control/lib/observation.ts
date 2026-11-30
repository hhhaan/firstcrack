/** Matches R04 `ObservationQuality`. Duplicated so this slice does not import another feature. */
export type ObservationQuality = 'valid' | 'stale' | 'retransmit' | 'null' | 'spike' | 'poll_error' | 'reconnecting';

/** Last-valid age above this holds ordinary writes. Replay stays on. */
export const PROPOSED_OBSERVATION_STALE_LIMIT_MS = 5_000;

/**
 * Ordinary writes hold: the last valid reading is older than the limit, or this generation has
 * none (`null`). An omitted reading time or clock skips the check.
 */
export const lastValidAgeHeld = (
    lastValidReceivedAtMs: number | null | undefined,
    nowMs: number | null | undefined,
): boolean =>
    lastValidReceivedAtMs !== undefined &&
    nowMs != null &&
    (lastValidReceivedAtMs === null || nowMs - lastValidReceivedAtMs > PROPOSED_OBSERVATION_STALE_LIMIT_MS);
