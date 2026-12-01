import { logEntryTimeSec } from '@features/active-roast/lib/serialize-roast-events';
import { pointsThrough } from '@shared/lib/roast-curve';
import type { LogEntry } from '@shared/types/roast';

/**
 * Samples a saved-curve review draws. Like History, the curve stops at the End mark, else at Drop,
 * so a mark moved earlier on the saved record ends the review curve too.
 * The snapshot keeps every sample. Returns the same array when nothing is cut.
 */
export const reviewPointsThroughDrop = <T extends { time: number }>(points: T[], entries: LogEntry[] | null): T[] => {
    if (!entries) return points;
    const mark = entries.find((entry) => entry.event === 'End') ?? entries.find((entry) => entry.event === 'Drop');
    return pointsThrough(points, mark ? logEntryTimeSec(mark) : null, (point) => point.time);
};
