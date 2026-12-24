import { describe, expect, it } from 'vitest';
import { countUpAt } from './useCountUp';

describe('countUpAt', () => {
    it('runs from the old total to the new one and ends', () => {
        expect(countUpAt(0, 100, 200, null)).toBe(100);
        const middle = countUpAt(700, 100, 200, null);
        expect(middle).toBeGreaterThan(100);
        expect(middle).toBeLessThan(200);
        expect(countUpAt(1400, 100, 200, null)).toBeNull();
    });

    it('rests exactly on the goal it passes', () => {
        expect(countUpAt(1500, 100, 200, 150)).toBe(150);
        expect(countUpAt(2500, 100, 200, 150)).toBeGreaterThan(150);
        expect(countUpAt(3000, 100, 200, 150)).toBeNull();
    });
});
