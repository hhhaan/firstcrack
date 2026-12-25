import { describe, expect, it } from 'vitest';
import { countUpAt } from './useCountUp';

describe('countUpAt', () => {
    it('runs from the old total to the new one and ends', () => {
        expect(countUpAt(0, 100, 200)).toBe(100);
        const middle = countUpAt(700, 100, 200);
        expect(middle).toBeGreaterThan(100);
        expect(middle).toBeLessThan(200);
        expect(countUpAt(1400, 100, 200)).toBeNull();
    });
});
