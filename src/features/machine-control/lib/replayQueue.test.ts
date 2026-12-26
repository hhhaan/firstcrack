import { describe, expect, it } from 'vitest';
import { type ReplayQueueInput, replayApproach, replayQueue } from './replayQueue';

const input = (over: Partial<ReplayQueueInput> = {}): ReplayQueueInput => ({
    heat: {
        tpTime: 75,
        events: [
            { t: 0, bt: 190, heater: 85 },
            { t: 60, bt: 97, heater: 80 },
            { t: 180, bt: 134, heater: 75 },
            { t: 450, bt: 190, heater: 60 },
        ],
    },
    heatIndex: 1,
    control: {
        tpTime: 75,
        steps: {
            fan: [
                { role: 'fan', t: 0, bt: 190, value: 110 },
                { role: 'fan', t: 240, bt: 149, value: 120 },
            ],
            drum: [{ role: 'drum', t: 70, bt: 95, value: 50 }],
        },
    },
    controlIndex: { fan: 1, drum: 0 },
    afterTurningPoint: false,
    ...over,
});
const brief = (value: ReplayQueueInput) => replayQueue(value).map((step) => [step.role, step.from, step.value]);

describe('replayQueue', () => {
    it('merges the steps left in every role and says what each one changes', () => {
        expect(brief(input())).toEqual([
            ['heater', 85, 80],
            ['drum', null, 50],
            ['heater', 80, 75],
            ['fan', 110, 120],
            ['heater', 75, 60],
        ]);
    });

    it('puts an edited BT row by its BT, not by the time copied from the row above', () => {
        const heat = {
            tpTime: 75,
            events: [
                { t: 180, bt: 134, heater: 75 },
                { t: 180, bt: 170, heater: 65, trigger: 'bt' as const },
            ],
        };
        expect(brief(input({ heat, heatIndex: 0, afterTurningPoint: true })).map(([, , value]) => value)).toEqual([
            50, 75, 120, 65,
        ]);
    });

    it('lists time steps first while no BT step can fire', () => {
        const heat = { tpTime: 75, events: [{ t: 10, bt: 100, heater: 70, trigger: 'bt' as const }] };
        expect(brief(input({ heat, heatIndex: 0 }))[0]).toEqual(['drum', null, 50]);
    });

    it('is empty once every role is done', () => {
        expect(replayQueue(input({ heatIndex: 4, controlIndex: { fan: 2, drum: 1 } }))).toEqual([]);
        expect(replayQueue(input({ heat: null, control: null, heatIndex: 0 }))).toEqual([]);
    });
});

describe('replayApproach', () => {
    const now = { elapsed: 48, bt: 104, turningPointBt: null };

    it('counts a time step from the last fired time step', () => {
        const [next] = replayQueue(input());
        expect(replayApproach(next, input(), now)).toEqual({ left: 12, progress: 0.8 });
    });

    it('gives no distance to a BT step before the machine’s own TP', () => {
        const step = { t: 180, bt: 134, trigger: 'bt' as const };
        expect(replayApproach(step, input(), now)).toBeNull();
        expect(replayApproach(step, input({ afterTurningPoint: true }), { ...now, bt: null })).toBeNull();
    });

    it('starts the first BT step at the TP and later ones at the last fired BT step', () => {
        const state = { elapsed: 150, bt: 114, turningPointBt: 94 };
        const first = { t: 180, bt: 134, trigger: 'bt' as const };
        const ready = input({ afterTurningPoint: true, heatIndex: 2, controlIndex: { fan: 1, drum: 1 } });
        expect(replayApproach(first, ready, state)).toEqual({ left: 20, progress: 0.5 });
        const second = { t: 450, bt: 194, trigger: 'bt' as const };
        const fired = input({ afterTurningPoint: true, heatIndex: 3 });
        expect(replayApproach(second, fired, { ...state, bt: 149 })).toEqual({ left: 45, progress: 0.25 });
    });

    it('never goes below zero or past the end while a due step is being sent', () => {
        const [next] = replayQueue(input());
        expect(replayApproach(next, input(), { ...now, elapsed: 65 })).toEqual({ left: 0, progress: 1 });
    });
});
