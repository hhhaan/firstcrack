import { describe, expect, it } from 'vitest';
import { normalizeHistoryColumns } from './history-columns';

describe('normalizeHistoryColumns', () => {
    it('keeps saved order, drops unknown ids, appends columns added later', () => {
        const { order, hidden } = normalizeHistoryColumns({
            order: ['level', 'gone', 'date', 'level'],
            hidden: ['dtr', 'bean', 'gone'],
        });
        expect(order.slice(0, 3)).toEqual(['level', 'date', 'roastTitle']);
        expect(order).toHaveLength(14);
        expect(new Set(order).size).toBe(14);
        // Bean cannot be hidden: it is the only column that absorbs leftover width.
        expect(hidden).toEqual(['dtr']);
    });

    it('falls back to defaults for garbage', () => {
        expect(normalizeHistoryColumns('x').order[0]).toBe('date');
        expect(normalizeHistoryColumns(null).hidden).toEqual([]);
    });
});
