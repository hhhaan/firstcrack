import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { newWaitEvidence, noteWaitReading } from '@shared/lib/batchTurnaround';
import { describe, expect, it } from 'vitest';
import { type IgnitionStage, newIgnition, noteIgnition } from './reheatIgnition';

type Point = readonly [sec: number, bt: number];

/** Runs one wait the way the reheat hook does: the Waiting period decides which readings count. */
const run = (points: readonly Point[], targetBt: number | null) => {
    let wait = newWaitEvidence(0);
    let ignition = newIgnition();
    const stages: Partial<Record<IgnitionStage, Point>> = {};
    for (const [sec, bt] of points) {
        const next = noteWaitReading(wait, { bt, receivedAtMs: sec * 1000, deviceTimestamp: sec });
        const counted = next.seen !== wait.seen;
        wait = next;
        if (!counted) continue;
        const noted = noteIgnition(ignition, bt, wait.seen.rises, targetBt);
        if (noted.state.stage !== ignition.stage) stages[noted.state.stage] = [sec, bt];
        ignition = noted.state;
        if (noted.fire) return { fired: [sec, bt] as Point, stages };
    }
    return { fired: null, stages };
};

/** One reading a second along straight lines between the given points. */
const line = (...knots: Point[]): Point[] =>
    knots.slice(1).flatMap(([toSec, toBt], i) => {
        const [fromSec, fromBt] = knots[i];
        const steps = toSec - fromSec;
        return Array.from(
            { length: steps },
            (_, k) => [fromSec + k + 1, fromBt + ((toBt - fromBt) * (k + 1)) / steps] as Point,
        );
    });

/** W60A wait recorded on 2026-10-28: Drop 200.9 → 146.5 (57 s) → 197.1 (181 s) → 190.5 → operator heat ~345 s. */
const source = readFileSync(resolve(process.cwd(), 'src-tauri/sidecar/adapters/recorded_curve.py'), 'utf8');
const recorded: Point[] = (/RECORDED_BBP = """\\\n([\s\S]*?)"""/.exec(source)?.[1] ?? '')
    .trim()
    .split('\n')
    .slice(1)
    .map((row) => row.split('\t'))
    .map(([sec, bt]) => [Number(sec), Number(bt)] as const);

describe('second-fall ignition', () => {
    it('recorded W60A wait: rebound at 70 s, second fall 2°C under the 197.1°C peak at 235.5 s', () => {
        const { stages } = run(recorded, null);
        expect(stages.rebounding).toEqual([70, 154.3]);
        expect(stages.fallingAgain).toEqual([235.5, 195.1]);
    });

    it('a reheat BT above the rebound peak fires when the second fall is confirmed', () => {
        // Charge 217.7 − 10: the rebound never reaches it.
        expect(run(recorded, 207.7).fired).toEqual([235.5, 195.1]);
        // A reheat BT under the second-fall line is reached later, on the way down.
        expect(run(recorded, 193).fired).toEqual([271, 192.9]);
    });

    it('a reheat BT the second fall never reaches does not fire, and neither does an empty one', () => {
        // The recorded fall stops at 190.5°C. The operator's own heat then lifts BT away.
        expect(run(recorded, 190).fired).toBeNull();
        expect(run(recorded, null).fired).toBeNull();
    });

    it('a reheat BT under the second-fall line fires when two readings are at or under it', () => {
        const wait = line([0, 200], [60, 150], [120, 196], [240, 176]);
        // Peak 196 → second fall at 194. The reheat BT 185 comes later on the way down.
        const { fired, stages } = run(wait, 185);
        expect(stages.fallingAgain?.[1]).toBeLessThanOrEqual(194);
        expect(fired?.[1]).toBeLessThanOrEqual(185);
        expect(fired?.[1]).toBeGreaterThan(184.5);
    });

    it('never fires on the first fall or on the rebound, whatever the reheat BT', () => {
        // Rebound then Charge: no second fall in this wait.
        const wait = line([0, 200], [60, 150], [180, 197]);
        expect(run(wait, 250).fired).toBeNull();
        expect(run(wait, 170).fired).toBeNull();
        expect(run(wait, 250).stages.fallingAgain).toBeUndefined();
    });

    it('low heat held after Drop keeps BT rising: nothing fires', () => {
        expect(run(line([0, 200], [70, 160], [400, 215]), 205).fired).toBeNull();
    });

    it('a rebound under 5°C is not a rebound: nothing fires', () => {
        expect(run(line([0, 200], [90, 150], [150, 154], [400, 120]), 180).fired).toBeNull();
    });

    it('one spike is not the peak, and one dip is not the second fall', () => {
        const rising = line([0, 200], [60, 150], [100, 190]);
        // A 215°C spike on the rebound, then a single 180°C dip while BT keeps rising to 196.
        const wait: Point[] = [...rising, [101, 215], [102, 190.5], [103, 180], ...line([103, 191], [130, 196])];
        expect(run(wait, 250).fired).toBeNull();
        // The spike did not raise the peak: the fall is confirmed 2°C under 196, not under 215.
        const fall = run([...wait, ...line([130, 196], [200, 180])], 250);
        expect(fall.fired?.[1]).toBeGreaterThan(193);
        expect(fall.fired?.[1]).toBeLessThanOrEqual(194);
    });
});
