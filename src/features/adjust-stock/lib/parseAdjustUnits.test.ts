import { describe, expect, it } from 'vitest';
import { parseAdjustUnits } from './parseAdjustUnits';

describe('parseAdjustUnits', () => {
    it('accepts a positive whole number', () => {
        expect(parseAdjustUnits('3')).toBe(3);
        expect(parseAdjustUnits(' 12 ')).toBe(12);
    });

    it('rejects fractions instead of rounding them', () => {
        expect(parseAdjustUnits('1.5')).toBeNull();
        expect(parseAdjustUnits('2.0')).toBeNull();
    });

    it('rejects zero, negatives, empty and non-numeric input', () => {
        for (const raw of ['0', '-1', '', '  ', 'abc', '1e2', '3abc']) {
            expect(parseAdjustUnits(raw), raw).toBeNull();
        }
    });
});
