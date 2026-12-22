import { describe, expect, it } from 'vitest';
import { btAt, rorRange, temperatureRange } from './scale';

const point = (t: number, bt: number, et: number | null = null, ror: number | null = null) => ({ t, bt, et, ror });

describe('share card scale', () => {
    it('fits ET only when it is shown', () => {
        const points = [point(0, 200, 230), point(60, 100, 220)];
        expect(temperatureRange(points, false).max).toBeLessThan(220);
        expect(temperatureRange(points, true).max).toBeGreaterThan(230);
    });

    it('ignores the negative swing and lone spikes in the RoR scale', () => {
        const steady = Array.from({ length: 100 }, (_, t) => point(t, 100, null, 10));
        expect(rorRange([point(0, 200, null, -180), ...steady, point(101, 100, null, 900)])).toEqual({
            min: 0,
            max: 20,
        });
        expect(rorRange([point(0, 200)])).toBeNull();
    });

    it('reads BT between samples and holds the ends', () => {
        const points = [point(0, 200), point(10, 100)];
        expect(btAt(points, 5)).toBe(150);
        expect(btAt(points, 99)).toBe(100);
        expect(btAt([], 5)).toBeNull();
    });
});
