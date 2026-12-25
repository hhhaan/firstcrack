import type { TsvPoint } from '@shared/lib/tsv';
import { describe, expect, it } from 'vitest';
import { savedRoastCurve, savedRoastEvents } from './saved-roast-curve';

const sample = (t: number, heaterSet: number | null = 7): TsvPoint => ({
    t,
    bt: 100 + t,
    et: null,
    ror: null,
    heater: null,
    fan: null,
    drum: null,
    heaterSet,
});

// Drop moved earlier to 100 s, End at 120 s; the TSV runs to 150 s.
const record = {
    events: [
        { id: 'c', type: 'Charge', time_sec: 0, temp_c: 200 },
        { id: 'd', type: 'Drop', time_sec: 100, temp_c: 210 },
        { id: 'e', type: 'End', time_sec: 120, temp_c: 190 },
        { id: 'h', type: 'Heater', time_sec: 40, temp_c: 150, note: '30%' },
        { id: 'b', type: 'Heater', time_sec: -10, temp_c: 180, note: '20%' },
    ],
    duration_seconds: 120,
    heater_events: [
        { t: 0, bt: 200, heater: 50 },
        { t: 60, bt: 160, heater: 80 },
    ],
};
// No roast sample at Charge, so BBP keeps its sample that lands on t = 0.
const roast = [5, 60, 110, 150].map((t) => sample(t));
const bbp = [0, 15, 30].map((t) => sample(t, 9));

describe('savedRoastCurve', () => {
    it('cuts at End, joins BBP, then overlays the edited heat plan up to Drop', () => {
        const curve = savedRoastCurve({ points: roast, record, bbp: { points: bbp, seconds: 30 }, editedHeat: true });
        expect(curve.points.map((p) => p.t)).toEqual([-30, -15, 0, 5, 60, 110]);
        expect(curve.bbpRange).toEqual({ start: -30, end: 0 });
        // BBP before Charge keeps its record; t = 0 from BBP is in the roast and takes the plan;
        // 110 s is drawn (End) but after Drop, so it keeps the recorded value.
        expect(curve.heatSet).toEqual([9, 9, 50, 50, 80, 7]);
    });

    describe('BBP samples without a recorded Heat set', () => {
        const write = (time_sec: number, heater: number) => ({
            id: `w${time_sec}`,
            type: 'Control',
            time_sec,
            applied_control: { heater },
        });
        const events = [write(-20, 35), write(-10, 55), write(5, 7), ...record.events];
        const wait = { points: [0, 10, 15, 20, 25].map((t) => sample(t, null)), seconds: 30 };

        it('hold the last app write, and stay empty before the first one', () => {
            const curve = savedRoastCurve({ points: roast, record: { events }, bbp: wait });
            expect(curve.points.map((p) => p.t)).toEqual([-30, -20, -15, -10, -5, 5, 60, 110]);
            expect(curve.heatSet).toEqual([null, 35, 35, 55, 55, 7, 7, 7]);
        });

        it('stay empty when the roast has no Heat set, so PDF keeps the measured heat', () => {
            const measured = roast.map((point) => ({ ...point, heaterSet: null }));
            const curve = savedRoastCurve({ points: measured, record: { events }, bbp: wait });
            expect(curve.heatSet.every((value) => value == null)).toBe(true);
        });
    });

    it('draws the recorded Heat set without editedHeat, and the roast alone without BBP', () => {
        const curve = savedRoastCurve({ points: roast, record });
        expect(curve.points.map((p) => p.t)).toEqual([5, 60, 110]);
        expect(curve.bbpRange).toBeUndefined();
        expect(curve.heatSet).toEqual([7, 7, 7]);
    });

    it('draws a synthetic curve as given', () => {
        const curve = savedRoastCurve({ points: roast, record: null, editedHeat: true });
        expect(curve.points).toBe(roast);
        expect(curve.heatSet).toEqual([7, 7, 7, 7]);
    });

    it('keeps the stored samples untouched', () => {
        const before = structuredClone(roast);
        savedRoastCurve({ points: roast, record, bbp: { points: bbp, seconds: 30 }, editedHeat: true });
        expect(roast).toEqual(before);
    });
});

describe('savedRoastEvents', () => {
    it('replaces Heater rows after Charge with the edited plan and keeps BBP rows', () => {
        const heaters = savedRoastEvents(record, '%')
            .filter((e) => e.type === 'Heater')
            .map((e) => [e.time_sec, e.note]);
        expect(heaters).toEqual([
            [-10, '20%'],
            [0, '50%'],
            [60, '80%'],
        ]);
    });
});
