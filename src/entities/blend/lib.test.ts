import { describe, expect, it } from 'vitest';
import { activeBlends, blendTotalRatio } from './lib';

describe('blendTotalRatio', () => {
    it('sums ratio_pct', () => {
        expect(blendTotalRatio([{ ratio_pct: 40 }, { ratio_pct: 60 }])).toBe(100);
        expect(blendTotalRatio([])).toBe(0);
        expect(blendTotalRatio([{ ratio_pct: Number.NaN }])).toBe(0);
    });
});

describe('activeBlends', () => {
    it('hides archived blends unless a form already saved them', () => {
        const blends = [
            { id: 'a', archived_at: null },
            { id: 'b', archived_at: '2026-11-27T00:00:00Z' },
        ];
        expect(activeBlends(blends).map((b) => b.id)).toEqual(['a']);
        expect(activeBlends(blends, ['b']).map((b) => b.id)).toEqual(['a', 'b']);
    });
});
