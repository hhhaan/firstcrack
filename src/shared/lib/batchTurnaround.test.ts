import { describe, expect, it } from 'vitest';
import { clearWaitBottom, newWaitEvidence, noteWaitReading, type WaitEvidence } from './batchTurnaround';

/** A reading `sec` seconds into the wait on the read clock, received at `hostMs` (default: the same second). */
const note = (wait: WaitEvidence, sec: number, bt: number, hostMs = sec * 1000) =>
    noteWaitReading(wait, { bt, receivedAtMs: hostMs, deviceTimestamp: sec });

const run = (readings: [number, number][], start = newWaitEvidence(0)) =>
    readings.reduce((wait, [sec, bt]) => note(wait, sec, bt), start);

describe('waiting-period evidence', () => {
    it('counts nothing in the first minute, then finds a bottom two readings reached and the rise above it', () => {
        const early = run([
            [0, 200],
            [1, 150],
            [2, 150],
            [3, 160],
            [59, 160],
        ]);
        expect(early.seen.min).toBe(Number.POSITIVE_INFINITY);
        const wait = run(
            [
                [60, 150],
                [61, 100],
                [62, 149],
                [63, 154],
                [64, 155],
            ],
            early,
        );
        expect(wait.seen.min).toBe(149);
        expect(wait.seen.rises).toBe(2);
    });

    it('a host clock set forward cannot pass the first minute before the read clock does', () => {
        let wait = note(newWaitEvidence(0), 0, 200);
        wait = note(wait, 2, 150, 600_000);
        wait = note(wait, 3, 150, 601_000);
        expect(wait.seen.last).toBeNull();
        wait = note(wait, 60, 150, 660_000);
        expect(wait.seen.last).toBe(150);
    });

    it('the read clock alone cannot pass the first minute while the host clock has not', () => {
        let wait = note(newWaitEvidence(0), 0, 200);
        wait = note(wait, 60, 150, 30_000);
        wait = note(wait, 61, 150, 31_000);
        expect(wait.seen.last).toBeNull();
        wait = note(wait, 90, 150, 60_000);
        expect(wait.seen.last).toBe(150);
    });

    it('a reading received before the wait does not start the read clock', () => {
        const wait = note(newWaitEvidence(4000), 0, 200, 0);
        expect(wait.sinceDevice).toBeNull();
        expect(note(wait, 5, 200).sinceDevice).toBe(5);
    });

    it('ignores a repeated reading, a missing read clock, and BT at or beyond 0 and 400°C', () => {
        const wait = run([
            [0, 200],
            [60, 150],
        ]);
        expect(note(wait, 60, 140, 61_000)).toBe(wait);
        expect(note(wait, 61, 140, 60_000)).toBe(wait);
        expect(noteWaitReading(wait, { bt: 140, receivedAtMs: 61_000, deviceTimestamp: null })).toBe(wait);
        for (const bt of [0, -5, 400, 450, Number.NaN]) expect(note(wait, 61, bt)).toBe(wait);
    });

    it('clearing the bottom keeps the minute served and skips the reading on hand', () => {
        const wait = run([
            [0, 200],
            [60, 150],
            [61, 150],
        ]);
        const cleared = clearWaitBottom(wait, 61_000);
        expect(cleared.sinceDevice).toBe(0);
        expect(cleared.seen.min).toBe(Number.POSITIVE_INFINITY);
        expect(note(cleared, 61, 150)).toBe(cleared);
        expect(note(cleared, 62, 150).seen.last).toBe(150);
    });
});
