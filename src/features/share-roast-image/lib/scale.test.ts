import { describe, expect, it } from 'vitest';
import { btAt, curveBoxes, placeLabel, rorRange, temperatureRange, ticksIn, timeTicks } from './scale';

const point = (t: number, bt: number, et: number | null = null, ror: number | null = null) => ({ t, bt, et, ror });

describe('share card scale', () => {
    it('keeps round ticks inside the range', () => {
        expect(ticksIn({ min: 87, max: 243 }, 4)).toEqual([100, 150, 200]);
        expect(timeTicks(605)).toEqual([0, 120, 240, 360, 480, 600]);
    });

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

    it('moves a label off its neighbour and drops it when nothing is free', () => {
        const bounds = { x: 0, y: 0, w: 100, h: 100 };
        const size = { w: 20, h: 10 };
        const first = placeLabel({ x: 50, y: 50 }, size, 5, bounds, []);
        expect(first).toEqual({ x: 55, y: 55, ...size });
        expect(placeLabel({ x: 50, y: 50 }, size, 5, bounds, first ? [first] : [])).toEqual({ x: 25, y: 35, ...size });
        expect(placeLabel({ x: 50, y: 50 }, size, 5, bounds, [bounds])).toBeNull();
    });

    it('keeps a label off a falling curve', () => {
        const curve = curveBoxes([
            { x: 10, y: 50 },
            { x: 20, y: 90 },
        ]);
        const bounds = { x: 0, y: 0, w: 100, h: 100 };
        expect(placeLabel({ x: 10, y: 50 }, { w: 30, h: 10 }, 5, bounds, curve)).toEqual({
            x: 15,
            y: 35,
            w: 30,
            h: 10,
        });
    });
});
