import type { StoredRoastEvent } from '@shared/types/roast';
import { describe, expect, it } from 'vitest';
import {
    controlReplayRoles,
    controlStepTrigger,
    extractControlReplayPlan,
    judgeControlReplay,
    referenceBtAt,
} from './controlReplay';
import { MAX_EVENTS } from './replay';

// TP at t=60. BT rises 1°C/s after it.
const POINTS = [
    { t: 0, bt: 180 },
    { t: 60, bt: 95 },
    { t: 120, bt: 155 },
    { t: 300, bt: 200 },
    { t: 600, bt: 230 },
];

const LIMITS = {
    fan: { min: 0, max: 300, unit: 'Pa' },
    drum: { min: 20, max: 60, unit: 'Hz' },
};

let seq = 0;
const control = (timeSec: number, applied: StoredRoastEvent['applied_control']): StoredRoastEvent => ({
    id: `c${seq++}`,
    type: 'Control',
    time_sec: timeSec,
    applied_control: applied,
});

const extract = (events: StoredRoastEvent[], over: Partial<Parameters<typeof extractControlReplayPlan>[0]> = {}) =>
    extractControlReplayPlan({ events, points: POINTS, dropTime: 500, tpTime: 60, limits: LIMITS, ...over });

describe('referenceBtAt', () => {
    it('interpolates between the samples around the time', () => {
        expect(referenceBtAt(POINTS, 90)).toBe(125);
        expect(referenceBtAt(POINTS, 60)).toBe(95);
    });

    it('holds the last sample past the curve and gives null before it', () => {
        expect(referenceBtAt(POINTS, 700)).toBe(230);
        expect(referenceBtAt(POINTS, -5)).toBeNull();
    });
});

describe('extractControlReplayPlan', () => {
    it('keeps each role’s changes from Charge to Drop and ignores the heater', () => {
        const plan = extract([
            control(10, { fan: 120, heater: 80 }),
            control(30, { fan: 120 }),
            control(90, { fan: 150, drum: 40 }),
            control(200, { drum: 45 }),
            control(520, { fan: 0 }),
        ]);
        expect(plan?.steps.fan).toEqual([
            { role: 'fan', t: 10, bt: expect.closeTo(165.83, 2), value: 120 },
            { role: 'fan', t: 90, bt: 125, value: 150 },
        ]);
        expect(plan?.steps.drum).toEqual([
            { role: 'drum', t: 90, bt: 125, value: 40 },
            { role: 'drum', t: 200, bt: 175, value: 45 },
        ]);
        expect(controlReplayRoles(plan)).toEqual(['fan', 'drum']);
    });

    it('skips other event types and pre-Charge rows', () => {
        const plan = extract([
            { id: 'n', type: 'Note', time_sec: 20, note: 'fan 200' },
            control(-10, { fan: 200 }),
            control(20, { drum: 30 }),
        ]);
        expect(plan?.steps.fan).toBeUndefined();
        expect(plan?.steps.drum).toHaveLength(1);
    });

    it('leaves out a role this machine cannot write', () => {
        const plan = extract([control(20, { fan: 100, drum: 30 })], { limits: { fan: LIMITS.fan } });
        expect(controlReplayRoles(plan)).toEqual(['fan']);
    });

    it('leaves out a role with a value outside this machine’s range', () => {
        // 1000 Pa is not this machine's airflow; the drum steps still play.
        const plan = extract([control(20, { fan: 100, drum: 30 }), control(100, { fan: 1000 })]);
        expect(controlReplayRoles(plan)).toEqual(['drum']);
    });

    it('rejects a role that looks like closed-loop control', () => {
        const rows = Array.from({ length: MAX_EVENTS + 1 }, (_, i) => control(i + 1, { fan: i % 2 ? 100 : 101 }));
        expect(extract(rows)).toBeNull();
    });

    it('gives null with no Control rows, no curve or a broken Drop time', () => {
        expect(extract([])).toBeNull();
        expect(extract([control(20, { fan: 100 })], { points: [] })).toBeNull();
        expect(extract([control(20, { fan: 100 })], { dropTime: Number.NaN })).toBeNull();
    });
});

describe('judgeControlReplay', () => {
    const plan = extract([control(10, { fan: 120 }), control(90, { fan: 150 }), control(200, { fan: 180 })]);
    const steps = plan?.steps.fan ?? [];

    it('classifies steps by the reference TP like heat steps', () => {
        expect(steps.map((step) => controlStepTrigger(step, 60))).toEqual(['time', 'bt', 'bt']);
    });

    it('fires time steps on elapsed and BT steps only after the actual TP', () => {
        expect(judgeControlReplay(steps, 60, 0, { bt: 180, elapsed: 10, afterTurningPoint: false })).toEqual({
            nextIndex: 1,
            value: 120,
        });
        // BT is already past the next step on the way down; it waits for the actual TP.
        expect(judgeControlReplay(steps, 60, 1, { bt: 170, elapsed: 20, afterTurningPoint: false })).toEqual({
            nextIndex: 1,
            value: null,
        });
        expect(judgeControlReplay(steps, 60, 1, { bt: 126, elapsed: 95, afterTurningPoint: true })).toEqual({
            nextIndex: 2,
            value: 150,
        });
    });

    it('catches up to the last step already due', () => {
        expect(judgeControlReplay(steps, 60, 0, { bt: 199, elapsed: 230, afterTurningPoint: true })).toEqual({
            nextIndex: 3,
            value: 180,
        });
    });
});
