import { describe, expect, it } from 'vitest';
import { depletionDays, runningBalances } from './outlook';

const now = Date.parse('2026-12-23T00:00:00Z');
const OLD = '2026-01-01T00:00:00Z';

describe('depletionDays', () => {
    it('divides stock by the 28-day pace and rounds down', () => {
        expect(depletionDays(9_600, 42_800, OLD, now)).toBe(6);
    });
    it('uses the age of a bean younger than the window, never under a week', () => {
        expect(depletionDays(10_000, 10_000, '2026-12-13T00:00:00Z', now)).toBe(10);
        expect(depletionDays(10_000, 10_000, '2026-12-22T00:00:00Z', now)).toBe(7);
    });
    it('is unknown without usage and zero for negative stock', () => {
        expect(depletionDays(5_000, 0, OLD, now)).toBeNull();
        expect(depletionDays(-500, 1_000, OLD, now)).toBe(0);
    });
});

describe('runningBalances', () => {
    it('walks back from the current stock, newest first', () => {
        const events = [{ delta_grams: -1_600 }, { delta_grams: -2_000 }, { delta_grams: 60_000 }];
        expect(runningBalances(events, 56_400)).toEqual([56_400, 58_000, 60_000]);
    });
});
