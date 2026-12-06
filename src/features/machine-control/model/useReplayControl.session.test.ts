// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import type { ReplayPoint } from '../lib/replay';
import { type ReplayControlInputs, useReplayControl } from './useReplayControl';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// Pins for render-phase session transitions, including several edges in one render.
// TP: t=60/bt=95. Steps: t=0 h=80 (time), t=120 bt=110 h=60 (bt), t=300 bt=155 h=40 (bt)
const POINTS: ReplayPoint[] = [
    { t: 0, bt: 180, heaterSet: 80 },
    { t: 60, bt: 95, heaterSet: 80 },
    { t: 120, bt: 110, heaterSet: 60 },
    { t: 300, bt: 155, heaterSet: 40 },
    { t: 600, bt: 205, heaterSet: 40 },
];

const BASE: Omit<ReplayControlInputs, 'writeHeater' | 'cancelUnsentHeater'> = {
    referencePoints: POINTS,
    referenceMachineMismatch: false,
    referenceDropTime: null,
    liveBt: 180,
    elapsed: 0,
    roasting: true,
    confirmedTurningPoint: null,
    heaterWritable: true,
    pidEngaged: false,
    roastFinished: false,
    sidecarConnected: true,
    safeOffUnacknowledged: false,
    dropBehavior: 'hold',
    reconnecting: false,
    observationQuality: 'valid',
};

/** Renders exactly the given inputs each time — no filler ticks. */
const renderReplay = async (initial: Partial<ReplayControlInputs> = {}) => {
    const writeHeater = vi.fn(async (value: number): Promise<number | null> => value);
    const cancelUnsentHeater = vi.fn();
    const root = createRoot(document.createElement('div'));
    let latest!: ReturnType<typeof useReplayControl>;
    const Probe = ({ inputs }: { inputs: Partial<ReplayControlInputs> }) => {
        latest = useReplayControl({ ...BASE, writeHeater, cancelUnsentHeater, ...inputs });
        return null;
    };
    const render = (inputs: Partial<ReplayControlInputs>) =>
        act(async () => root.render(createElement(Probe, { inputs })));
    await render(initial);
    return {
        get: () => latest,
        render,
        writeHeater,
        cancelUnsentHeater,
        /** Holds the next writeHeater call open until the returned resolver runs. */
        holdNextWrite: () => {
            let resolve!: (applied: number | null) => void;
            writeHeater.mockImplementationOnce(() => new Promise<number | null>((r) => (resolve = r)));
            return (applied: number | null) => act(async () => resolve(applied));
        },
        unmount: () => act(() => root.unmount()),
    };
};

describe('Replay arm on Charge', () => {
    it.each([{ armOnCharge: true }, { armAfterWaitPid: true }])(
        'arms on the Charge edge with a lookback elapsed and does not stop for a timing gap: %j',
        async (arm) => {
            const h = await renderReplay({ ...arm, roasting: false, elapsed: 0 });
            expect(h.get().active).toBe(false);
            await h.render({ ...arm, roasting: true, elapsed: 45 });
            expect(h.get().active).toBe(true);
            expect(h.get().stopReason).toBeNull();
            expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);
            // prevElapsed came from the Charge render: the next 1 s tick is no gap.
            await h.render({ ...arm, roasting: true, elapsed: 46 });
            expect(h.get().active).toBe(true);
            expect(h.get().stopReason).toBeNull();
            h.unmount();
        },
    );

    it.each([
        ['roastFinished', { roastFinished: true }],
        ['machine mismatch', { referenceMachineMismatch: true }],
        ['no plan', { profileHeaterEvents: null }],
    ] as const)('does not arm when blocked by %s', async (_label, block) => {
        const h = await renderReplay({ ...block, armOnCharge: true, roasting: false });
        await h.render({ ...block, armOnCharge: true, roasting: true });
        expect(h.get().active).toBe(false);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('arms only on the rising edge', async () => {
        const h = await renderReplay({ armOnCharge: true, roasting: true });
        expect(h.get().active).toBe(false);
        await h.render({ armOnCharge: true, roasting: false });
        expect(h.get().active).toBe(false);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('arms with PID engaged in the Charge render, then stops for pid in the next pass', async () => {
        const h = await renderReplay({ armOnCharge: true, roasting: false, pidEngaged: true });
        h.cancelUnsentHeater.mockClear();
        await h.render({ armOnCharge: true, roasting: true, pidEngaged: true });
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('pid');
        expect(h.writeHeater).not.toHaveBeenCalled();
        // Charge edge bump, then the stop-cause bump once arming lands.
        expect(h.cancelUnsentHeater).toHaveBeenCalledTimes(2);
        h.unmount();
    });

    it('Replay already On before Charge stops for a timing gap on a lookback Charge', async () => {
        // Characterization: the gap check reads the pre-Charge prevElapsed in the Charge render.
        const h = await renderReplay({ roasting: false, elapsed: 0 });
        await act(async () => h.get().toggle());
        expect(h.get().active).toBe(true);
        h.cancelUnsentHeater.mockClear();
        await h.render({ roasting: true, elapsed: 45 });
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('timingGap');
        expect(h.writeHeater).not.toHaveBeenCalled();
        // Charge edge bump + timing-gap bump.
        expect(h.cancelUnsentHeater).toHaveBeenCalledTimes(2);
        h.unmount();
    });

    it('Replay On before Charge keeps running on a Charge within the gap limit', async () => {
        const h = await renderReplay({ roasting: false, elapsed: 0 });
        await act(async () => h.get().toggle());
        await h.render({ roasting: true, elapsed: 5 });
        expect(h.get().active).toBe(true);
        expect(h.get().stopReason).toBeNull();
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);
        h.unmount();
    });
});

describe('Replay batch edit across batch edges', () => {
    const EDIT = [
        { t: 0, bt: 180, heater: 80, trigger: 'time' as const },
        { t: 120, bt: 110, heater: 45, trigger: 'bt' as const },
    ];

    it('keeps the batch edit on Charge and drops it when the batch ends', async () => {
        const h = await renderReplay({ roasting: false });
        await act(async () => h.get().applyBatchEvents(EDIT));
        expect(h.get().source).toBe('batch');
        await h.render({ roasting: true });
        expect(h.get().source).toBe('batch');
        await h.render({ roasting: false });
        expect(h.get().source).not.toBe('batch');
        h.unmount();
    });
});

describe('Replay timing gap boundaries', () => {
    it('a jump of exactly 5 s keeps Replay On; just over 5 s stops it without a write', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        await h.render({ elapsed: 5 });
        expect(h.get().active).toBe(true);
        h.writeHeater.mockClear();
        await h.render({ elapsed: 10.5, liveBt: 160, confirmedTurningPoint: {} });
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('timingGap');
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('a stop cause in the same render wins over the timing gap', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        h.cancelUnsentHeater.mockClear();
        await h.render({ elapsed: 30, pidEngaged: true });
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('pid');
        expect(h.cancelUnsentHeater).toHaveBeenCalledTimes(1);
        h.unmount();
    });

    it('a jump while Off records the new elapsed and does not stop a later resume', async () => {
        const h = await renderReplay();
        await h.render({ elapsed: 300 });
        expect(h.get().stopReason).toBeNull();
        await act(async () => h.get().toggle());
        await h.render({ elapsed: 301 });
        expect(h.get().active).toBe(true);
        expect(h.get().stopReason).toBeNull();
        h.unmount();
    });
});

describe('Replay connection and session replacement', () => {
    it('epoch change while idle invalidates once and keeps Replay On and its index', async () => {
        const inputs = { connectionEpoch: 1 };
        const h = await renderReplay(inputs);
        await act(async () => h.get().toggle());
        expect(h.get().firedCount).toBe(1);
        h.cancelUnsentHeater.mockClear();
        await h.render({ ...inputs, connectionEpoch: 2 });
        expect(h.cancelUnsentHeater).toHaveBeenCalledTimes(1);
        expect(h.get().active).toBe(true);
        expect(h.get().firedCount).toBe(1);
        expect(h.writeHeater).toHaveBeenCalledTimes(1);
        h.unmount();
    });

    it('epoch change plus reconnecting while writing invalidates twice and holds without turning Off', async () => {
        const inputs = { connectionEpoch: 1 };
        const h = await renderReplay(inputs);
        const finish = h.holdNextWrite();
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);
        h.cancelUnsentHeater.mockClear();
        await h.render({ ...inputs, connectionEpoch: 2, reconnecting: true });
        expect(h.cancelUnsentHeater).toHaveBeenCalledTimes(2);
        expect(h.get().active).toBe(true);
        expect(h.get().stopReason).toBeNull();
        await finish(80);
        expect(h.get().firedCount).toBe(0);
        expect(h.writeHeater).toHaveBeenCalledTimes(1);
        await h.render({ ...inputs, connectionEpoch: 2, reconnecting: false });
        expect(h.writeHeater).toHaveBeenCalledTimes(2);
        expect(h.writeHeater).toHaveBeenLastCalledWith(80);
        expect(h.get().firedCount).toBe(1);
        h.unmount();
    });

    it('reconnecting alone while writing invalidates once and holds', async () => {
        const h = await renderReplay();
        const finish = h.holdNextWrite();
        await act(async () => h.get().toggle());
        h.cancelUnsentHeater.mockClear();
        await h.render({ reconnecting: true, elapsed: 1 });
        expect(h.cancelUnsentHeater).toHaveBeenCalledTimes(1);
        expect(h.get().active).toBe(true);
        await finish(80);
        expect(h.get().firedCount).toBe(0);
        h.unmount();
    });

    it('new session while writing ignores the late response and re-syncs from the first step', async () => {
        const h = await renderReplay({ sessionId: 'a' });
        const finish = h.holdNextWrite();
        await act(async () => h.get().toggle());
        h.cancelUnsentHeater.mockClear();
        await h.render({ sessionId: 'b', elapsed: 1 });
        expect(h.cancelUnsentHeater).toHaveBeenCalledTimes(1);
        expect(h.get().active).toBe(true);
        expect(h.get().stopReason).toBeNull();
        expect(h.writeHeater).toHaveBeenCalledTimes(2);
        expect(h.writeHeater).toHaveBeenLastCalledWith(80);
        expect(h.get().firedCount).toBe(1);
        await finish(80);
        expect(h.get().firedCount).toBe(1);
        expect(h.writeHeater).toHaveBeenCalledTimes(2);
        h.unmount();
    });

    it('new session while idle resets the index and keeps Replay On', async () => {
        const inputs = { sessionId: 'a', liveBt: 100, confirmedTurningPoint: { fallback: false } };
        const h = await renderReplay(inputs);
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);
        await h.render({ ...inputs, elapsed: 5, liveBt: 120 });
        expect(h.get().firedCount).toBe(2);
        expect(h.writeHeater).toHaveBeenLastCalledWith(60);
        h.cancelUnsentHeater.mockClear();
        await h.render({ ...inputs, sessionId: 'b', elapsed: 6, liveBt: 120 });
        expect(h.cancelUnsentHeater).toHaveBeenCalledTimes(1);
        expect(h.get().active).toBe(true);
        // Restart judges from step 0 and writes the last satisfied heater once.
        expect(h.writeHeater).toHaveBeenCalledTimes(3);
        expect(h.writeHeater).toHaveBeenLastCalledWith(60);
        expect(h.get().firedCount).toBe(2);
        h.unmount();
    });
});

describe('Replay plan edits while running', () => {
    it('an edit to the in-flight row with a different heater invalidates it and writes the new value', async () => {
        const h = await renderReplay();
        const finish = h.holdNextWrite();
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);
        h.cancelUnsentHeater.mockClear();
        const events = h.get().plan?.events ?? [];
        await act(async () =>
            h.get().applyBatchEvents(events.map((event, i) => (i === 0 ? { ...event, heater: 85 } : event))),
        );
        expect(h.cancelUnsentHeater).toHaveBeenCalledTimes(1);
        expect(h.get().active).toBe(true);
        expect(h.writeHeater).toHaveBeenCalledTimes(2);
        expect(h.writeHeater).toHaveBeenLastCalledWith(85);
        expect(h.get().firedCount).toBe(1);
        await finish(80);
        expect(h.get().active).toBe(true);
        expect(h.get().firedCount).toBe(1);
        expect(h.writeHeater).toHaveBeenCalledTimes(2);
        h.unmount();
    });

    it('a plan that becomes invalid through machine limits clamps the index without a source stop', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        expect(h.get().firedCount).toBe(1);
        h.cancelUnsentHeater.mockClear();
        await h.render({ heaterMax: 10 });
        expect(h.get().plan).toBeNull();
        expect(h.get().firedCount).toBe(0);
        expect(h.get().active).toBe(true);
        expect(h.get().stopReason).toBeNull();
        expect(h.cancelUnsentHeater).not.toHaveBeenCalled();
        expect(h.writeHeater).toHaveBeenCalledTimes(1);
        h.unmount();
    });

    it('a plan source change while writing stops for profileChanged and ignores the late response', async () => {
        const h = await renderReplay();
        const finish = h.holdNextWrite();
        await act(async () => h.get().toggle());
        h.cancelUnsentHeater.mockClear();
        await h.render({ referenceTpTime: 70 });
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('profileChanged');
        expect(h.get().firedCount).toBe(0);
        expect(h.cancelUnsentHeater).toHaveBeenCalledTimes(1);
        await finish(80);
        expect(h.get().firedCount).toBe(0);
        expect(h.get().stopReason).toBe('profileChanged');
        h.unmount();
    });
});
