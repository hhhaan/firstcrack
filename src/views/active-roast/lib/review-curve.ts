import { logEntryTimeSec } from '@features/active-roast/lib/serialize-roast-events';
import type { LogEntry } from '@shared/types/roast';

/**
 * Samples a saved-curve review draws. Like History, the curve stops at the End mark, else at Drop,
 * so a mark moved earlier on the saved record ends the review curve too.
 * The snapshot keeps every sample. Returns the same array when nothing is cut.
 */
export const reviewPointsThroughDrop = <T extends { time: number }>(points: T[], entries: LogEntry[] | null): T[] => {
    if (!entries) return points;
    const mark = entries.find((entry) => entry.event === 'End') ?? entries.find((entry) => entry.event === 'Drop');
    const end = mark ? logEntryTimeSec(mark) : null;
    if (end == null || !points.some((point) => point.time > end)) return points;
    return points.filter((point) => !(point.time > end));
};
