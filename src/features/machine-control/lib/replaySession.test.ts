import { describe, expect, it } from 'vitest';
import type { ReplayEvent } from './replay';
import {
    type ReplaySessionInputs,
    type ReplaySessionSnapshot,
    type ReplaySessionTransitions,
    replaySessionTransitions,
    replayStopCause,
} from './replaySession';

const EVENTS: ReplayEvent[] = [
    { id: 'a', t: 0, bt: 180, heater: 80, trigger: 'time' },
    { id: 'b', t: 120, bt: 110, heater: 60, trigger: 'bt' },
    { id: 'c', t: 300, bt: 155, heater: 40, trigger: 'bt' },
];

const SNAPSHOT: ReplaySessionSnapshot = {
    active: true,
    writing: false,
    index: 1,
    pendingWrite: null,
    labeledEvents: EVENTS,
    prevRawEvents: EVENTS,
    prevConnectionEpoch: 1,
    prevSessionId: 'batch-1',
    prevRoasting: true,
    prevElapsed: 10,
};

const INPUTS: ReplaySessionInputs = {
    connectionEpoch: 1,
    sessionId: 'batch-1',
    roasting: true,
    elapsed: 10,
    observationQuality: 'valid',
    reconnecting: false,
    stopCause: null,
    roastFinished: false,
    dropBehavior: 'hold',
    sourceChanged: false,
    rawEvents: EVENTS,
    hasPlan: true,
    armOnCharge: false,
    armAfterWaitPid: false,
    referenceMachineMismatch: false,
};

const NONE: ReplaySessionTransitions = {
    connection: null,
    session: null,
    hold: false,
    stop: null,
    source: null,
    edit: null,
    batchEdge: null,
    elapsedMoved: null,
};

const step = (snapshot: Partial<ReplaySessionSnapshot>, inputs: Partial<ReplaySessionInputs>) =>
    replaySessionTransitions({ ...SNAPSHOT, ...snapshot }, { ...INPUTS, ...inputs });

/** Step 0 is in flight: write sent, response awaited. */
const inFlight = (heater = 80, nextIndex = 1): Partial<ReplaySessionSnapshot> => ({
    writing: true,
    index: 0,
    pendingWrite: { heater, nextIndex, oldEvents: EVENTS, id: 'a' },
});

describe('replayStopCause', () => {
    const ok = { sidecarConnected: true, pidEngaged: false, heaterWritable: true, roastFinished: false };
    it.each([
        [{}, null],
        [{ roastFinished: true }, 'finished'],
        [{ heaterWritable: false, roastFinished: true }, 'unwritable'],
        [{ pidEngaged: true, heaterWritable: false }, 'pid'],
        [{ sidecarConnected: false, pidEngaged: true }, 'disconnected'],
    ] as const)('%j → %s', (change, cause) => {
        expect(replayStopCause({ ...ok, ...change })).toBe(cause);
    });
});

describe('replaySessionTransitions', () => {
    it('steady inputs trigger nothing', () => {
        expect(step({}, {})).toEqual(NONE);
    });

    describe('connection replaced', () => {
        it('invalidates and keeps Replay On; clears writing only while writing', () => {
            expect(step({}, { connectionEpoch: 2 })).toEqual({ ...NONE, connection: { clearWriting: false } });
            expect(step(inFlight(), { connectionEpoch: 2 })).toEqual({ ...NONE, connection: { clearWriting: true } });
        });

        it('with reconnecting while writing also holds — two invalidations, no stop', () => {
            expect(step(inFlight(), { connectionEpoch: 2, reconnecting: true })).toEqual({
                ...NONE,
                connection: { clearWriting: true },
                hold: true,
            });
        });
    });

    describe('new session', () => {
        it('invalidates and restarts; clears writing only while writing', () => {
            expect(step({}, { sessionId: 'batch-2' })).toEqual({ ...NONE, session: { clearWriting: false } });
            expect(step(inFlight(), { sessionId: 'batch-2' })).toEqual({ ...NONE, session: { clearWriting: true } });
        });
    });

    describe('observation hold', () => {
        it.each([{ observationQuality: 'stale' as const }, { observationQuality: null }, { reconnecting: true }])(
            'cancels an in-flight write without stopping: %j',
            (inputs) => {
                expect(step(inFlight(), inputs)).toEqual({ ...NONE, hold: true });
            },
        );

        it('does nothing when no write is in flight or Replay is Off', () => {
            expect(step({}, { reconnecting: true })).toEqual(NONE);
            expect(step({ ...inFlight(), active: false }, { reconnecting: true })).toEqual(NONE);
        });
    });

    describe('stop cause', () => {
        it('stops an active Replay with the cause', () => {
            expect(step({}, { stopCause: 'pid' })).toEqual({
                ...NONE,
                stop: { reason: 'pid', clearWriting: false, safeOff: false },
            });
            expect(step(inFlight(), { stopCause: 'pid' })).toEqual({
                ...NONE,
                stop: { reason: 'pid', clearWriting: true, safeOff: false },
            });
        });

        it('issues the Drop safe-off only under the zero policy', () => {
            const drop = { stopCause: 'finished', roastFinished: true } as const;
            expect(step({}, { ...drop, dropBehavior: 'zero' }).stop).toEqual({
                reason: 'finished',
                clearWriting: false,
                safeOff: true,
            });
            expect(step({}, { ...drop, dropBehavior: 'hold' }).stop?.safeOff).toBe(false);
            // Disconnected at Drop: the label is 'disconnected' but the zero write is still issued.
            expect(step({}, { ...drop, stopCause: 'disconnected', dropBehavior: 'zero' }).stop?.safeOff).toBe(true);
        });

        it('does nothing while Off', () => {
            expect(step({ active: false }, { stopCause: 'pid' })).toEqual(NONE);
        });
    });

    describe('plan source change', () => {
        const fresh = EVENTS.map(({ id: _id, ...event }) => ({ ...event, heater: event.heater + 5 }));

        it('relabels from scratch and stops an active Replay', () => {
            const result = step({}, { sourceChanged: true, rawEvents: fresh });
            expect(result).toEqual({
                ...NONE,
                source: { labeledEvents: fresh.map((e, i) => ({ ...e, id: `e${i}` })), stopActive: true },
            });
        });

        it('does not stop while Off, and wins over an edit of the same render', () => {
            expect(step({ active: false }, { sourceChanged: true, rawEvents: null })).toEqual({
                ...NONE,
                source: { labeledEvents: null, stopActive: false },
            });
        });
    });

    describe('plan edit with the same source', () => {
        it('keeps an in-flight write for the same row id and heater', () => {
            const edited = [EVENTS[0], { ...EVENTS[1], heater: 45 }];
            expect(step(inFlight(), { rawEvents: edited }).edit).toEqual({
                labeledEvents: edited,
                invalidate: false,
                index: 0,
            });
        });

        it('invalidates an in-flight write when its row heater changes', () => {
            const edited = [{ ...EVENTS[0], heater: 85 }, ...EVENTS.slice(1)];
            expect(step(inFlight(), { rawEvents: edited }).edit?.invalidate).toBe(true);
        });

        it('invalidates an in-flight write when its row id is gone', () => {
            const edited = EVENTS.slice(1);
            expect(step(inFlight(), { rawEvents: edited }).edit?.invalidate).toBe(true);
        });

        it('keeps a catch-up write even when the row heater differs', () => {
            const edited = [EVENTS[0], EVENTS[1], { ...EVENTS[2], heater: 30 }];
            // Catch-up to step 2 wrote 60, not events[0].heater.
            expect(step(inFlight(60, 2), { rawEvents: edited }).edit?.invalidate).toBe(false);
        });

        it('remaps the acked index by row id', () => {
            const inserted = [{ id: 'new', t: 0, bt: 10, heater: 75, trigger: 'time' as const }, ...EVENTS];
            expect(step({}, { rawEvents: inserted }).edit).toEqual({
                labeledEvents: inserted,
                invalidate: false,
                index: 2,
            });
        });

        it('clamps the index to zero when the plan goes away, with no write in flight', () => {
            expect(step({}, { rawEvents: null }).edit).toEqual({ labeledEvents: null, invalidate: false, index: 0 });
        });

        it('leaves the index alone when unlabeled events still cover it', () => {
            expect(step({ labeledEvents: null }, { rawEvents: [...EVENTS] }).edit?.index).toBeNull();
        });
    });

    describe('batch edge', () => {
        it.each([{ armOnCharge: true }, { armAfterWaitPid: true }])('arms on Charge: %j', (arm) => {
            expect(step({ active: false, prevRoasting: false }, arm)).toEqual({
                ...NONE,
                batchEdge: { endsBatch: false, arm: true },
            });
        });

        it.each([
            { roastFinished: true },
            { hasPlan: false },
            { referenceMachineMismatch: true },
            { armOnCharge: false },
        ])('does not arm when %j', (block) => {
            expect(step({ active: false, prevRoasting: false }, { armOnCharge: true, ...block }).batchEdge).toEqual({
                endsBatch: false,
                arm: false,
            });
        });

        it('ends the batch on the falling edge and never arms there', () => {
            expect(step({}, { roasting: false, armOnCharge: true })).toEqual({
                ...NONE,
                batchEdge: { endsBatch: true, arm: false },
            });
        });

        it('arms even with PID engaged; the stop cause of the next pass turns it Off', () => {
            expect(
                step({ active: false, prevRoasting: false }, { armOnCharge: true, stopCause: 'pid' }).batchEdge?.arm,
            ).toBe(true);
        });
    });

    describe('elapsed moved', () => {
        it('records a tick within the limit', () => {
            expect(step({}, { elapsed: 15 })).toEqual({ ...NONE, elapsedMoved: { timingGap: false } });
        });

        it('stops for a jump over 5 s', () => {
            expect(step({}, { elapsed: 15.5 })).toEqual({ ...NONE, elapsedMoved: { timingGap: true } });
        });

        it.each([
            ['Off', { active: false }, {}],
            ['not roasting', { prevRoasting: false }, { roasting: false }],
        ] as const)('does not stop while %s', (_label, snapshot, inputs) => {
            expect(step(snapshot, { ...inputs, elapsed: 300 }).elapsedMoved).toEqual({ timingGap: false });
        });

        it('leaves the jump to the stop cause when one is present', () => {
            expect(step({}, { elapsed: 300, stopCause: 'pid' })).toEqual({
                ...NONE,
                stop: { reason: 'pid', clearWriting: false, safeOff: false },
                elapsedMoved: { timingGap: false },
            });
        });

        it('treats NaN as unchanged', () => {
            expect(step({ prevElapsed: Number.NaN }, { elapsed: Number.NaN })).toEqual(NONE);
        });
    });

    describe('several edges in one render read the same snapshot', () => {
        it('Replay On before a lookback Charge: Charge edge and timing gap both fire', () => {
            expect(step({ prevRoasting: false, prevElapsed: 0 }, { elapsed: 45, armOnCharge: true })).toEqual({
                ...NONE,
                batchEdge: { endsBatch: false, arm: true },
                elapsedMoved: { timingGap: true },
            });
        });

        it('armed at a lookback Charge while Off: no timing gap', () => {
            expect(
                step({ active: false, prevRoasting: false, prevElapsed: 0 }, { elapsed: 45, armOnCharge: true }),
            ).toEqual({
                ...NONE,
                batchEdge: { endsBatch: false, arm: true },
                elapsedMoved: { timingGap: false },
            });
        });
    });
});
