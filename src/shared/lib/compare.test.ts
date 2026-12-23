import { describe, expect, it } from 'vitest';
import { byCodeUnit } from './compare';

describe('byCodeUnit', () => {
    it('keeps the order of a plain sort, which locale collation would not', () => {
        const values = ['b', 'A', 'a_1', 'a1', 'B', '에', '', 'a'];
        expect([...values].sort(byCodeUnit)).toEqual([...values].sort());
        expect(byCodeUnit('a', 'a')).toBe(0);
    });
});
