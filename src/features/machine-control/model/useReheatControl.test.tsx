// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { describe, expect, it, vi } from 'vitest';
import { useReheatControl } from './useReheatControl';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Input = Parameters<typeof useReheatControl>[0];

const setup = async (over: Partial<Input> = {}) => {
    const root = createRoot(document.createElement('div'));
    const writeHeater = vi.fn(async (value: number): Promise<number | null> => value);
    const beforeWrite = vi.fn();
    const cancelWrite = vi.fn();
    let input: Input = {
        enabled: true,
        heater: 70,
        targetBt: null,
        writable: true,
        roasting: true,
        preheating: false,
        roastFinished: false,
        liveBt: 205,
        btValid: true,
        btReceivedAtMs: 0,
        btDeviceTimestamp: 0,
        connectionEpoch: 1,
        fillTargetBt: 190,
        nowMs: 0,
        writeHeater,
        beforeWrite,
        cancelWrite,
        ...over,
    };
    let latest!: ReturnType<typeof useReheatControl>;
    const Probe = () => {
        latest = useReheatControl(input);
        return null;
    };
    const render = (next: Partial<Input> = {}) => {
        input = { ...input, ...next };
        return act(async () => root.render(createElement(Probe)));
    };
    await render();
    /** One fresh reading `sec` seconds after Drop. */
    const read = (sec: number, liveBt: number, more: Partial<Input> = {}) =>
        render({ liveBt, nowMs: sec * 1000, btReceivedAtMs: sec * 1000, btDeviceTimestamp: sec, ...more });
    // Drop at t=0: the wait starts here.
    const drop = () => render({ roastFinished: true, roasting: false });
    return {
        get: () => latest,
        render,
        read,
        drop,
        writeHeater,
        beforeWrite,
        cancelWrite,
        unmount: () => act(() => root.unmount()),
    };
};

/**
 * One whole wait from `at` seconds after Drop, a second apart: bottom 150, rebound, peak 197, then
 * the second fall confirmed at 192 on the last reading.
 */
const SHAPE = [150, 150, 156, 157, 197, 197, 192, 192];
const shape = (at: number, count = SHAPE.length) => SHAPE.slice(0, count).map((bt, i) => [at + i, bt] as const);

describe('between-batch reheat', () => {
    /** A reheat BT above the second-fall line: the confirmed fall is the moment. */
    const wait = (over: Partial<Input> = {}) => setup({ targetBt: 195, fillTargetBt: 217, ...over });

    it('ignores everything in the first minute after Drop, including a late render of an early reading', async () => {
        const h = await wait();
        await h.drop();
        // A whole wait shape inside the first minute still does not count.
        for (const [sec, bt] of shape(1)) await h.read(sec, bt);
        await h.read(59, 150);
        // The +59 s reading drawn again after the floor is still an early reading.
        await h.render({ nowMs: 61_000 });
        await h.render({ nowMs: 62_000 });
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('a host clock set forward cannot pass the first minute before the sidecar read clock does', async () => {
        const h = await wait();
        await h.drop();
        const at = (sec: number, hostMs: number, liveBt: number) =>
            h.render({ liveBt, nowMs: hostMs, btReceivedAtMs: hostMs, btDeviceTimestamp: sec });
        // The host clock leaps ten minutes; a whole wait shape arrives a second apart on the read clock.
        for (const [sec, bt] of shape(1)) await at(sec, 600_000 + sec * 1000, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        for (const [sec, bt] of shape(61, 7)) await at(sec, 700_000 + sec * 1000, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        await at(68, 768_000, 192);
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(70);
        h.unmount();
    });

    it.each([
        ['the next Drop', 'drop'],
        ['a replaced connection', 'reconnect'],
    ] as const)(
        '%s restarts the read-clock minute, so a host clock set forward cannot skip it',
        async (_name, restart) => {
            const h = await wait();
            await h.drop();
            await h.read(61, 190);
            await h.read(62, 190);
            if (restart === 'drop') {
                await h.render({ roasting: true, roastFinished: false, nowMs: 63_000 });
                await h.render({ roastFinished: true, roasting: false });
            }
            await h.read(63, 190, restart === 'reconnect' ? { connectionEpoch: 2 } : {});
            const at = (sec: number, hostMs: number, liveBt: number) =>
                h.render({ liveBt, nowMs: hostMs, btReceivedAtMs: hostMs, btDeviceTimestamp: sec });
            for (const [sec, bt] of shape(64)) await at(sec, 600_000 + sec * 1000, bt);
            expect(h.writeHeater).not.toHaveBeenCalled();
            for (const [sec, bt] of shape(123)) await at(sec, 700_000 + sec * 1000, bt);
            expect(h.writeHeater).toHaveBeenCalledOnce();
            h.unmount();
        },
    );

    it('a reading cached from before Drop does not start the read clock early', async () => {
        const h = await wait();
        // Drop at 4 s while the last reading is from 0 s.
        await h.render({ roastFinished: true, roasting: false, nowMs: 4000 });
        await h.read(5, 200);
        // 64 s is a minute after Drop on the host clock but not yet a minute after the first fresh read,
        // so the shape's first 150 does not count and its 192 is the peak, not a fall.
        for (const [sec, bt] of shape(64)) await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        for (const sec of [72, 73]) await h.read(sec, 186);
        expect(h.writeHeater).toHaveBeenCalledOnce();
        h.unmount();
    });

    it('writes once when the second fall is confirmed under the reheat BT, and names each stage', async () => {
        const h = await wait();
        await h.drop();
        for (const [sec, bt] of shape(61, 3)) await h.read(sec, bt);
        expect(h.get().status).toBe('trough');
        // Rebound confirmed: 5°C above the bottom twice. BT is under the reheat BT here and nothing fires.
        await h.read(64, 157);
        expect(h.get().status).toBe('peak');
        for (const [sec, bt] of shape(61, 7).slice(4)) await h.read(sec, bt);
        expect(h.get().status).toBe('peak');
        expect(h.writeHeater).not.toHaveBeenCalled();
        await h.read(68, 192);
        expect(h.beforeWrite).toHaveBeenCalledOnce();
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(70);
        expect(h.get().status).toBe('applied');
        await h.read(69, 185);
        await h.read(70, 184);
        expect(h.writeHeater).toHaveBeenCalledOnce();
        // Target passes without Charge: heat stays, status says so.
        await h.read(71, 218);
        expect(h.get().status).toBe('targetReached');
        expect(h.writeHeater).toHaveBeenCalledOnce();
        h.unmount();
    });

    it('keeps naming the second fall while the write is on the way, however long the wait has been', async () => {
        const h = await wait();
        h.writeHeater.mockImplementationOnce(() => new Promise(() => {}));
        await h.drop();
        // Past the three-minute mark, where a wait still on its first fall would read as unconfirmed.
        for (const [sec, bt] of shape(240)) await h.read(sec, bt);
        expect(h.writeHeater).toHaveBeenCalledOnce();
        expect(h.get().status).toBe('fall');
        await h.read(248, 191);
        expect(h.get().status).toBe('fall');
        h.unmount();
    });

    it('a reheat BT under the second-fall line waits for two readings at or under it', async () => {
        const h = await wait({ targetBt: 185 });
        await h.drop();
        for (const [sec, bt] of shape(61)) await h.read(sec, bt);
        expect(h.get().status).toBe('fall');
        await h.read(69, 186);
        await h.read(70, 185);
        expect(h.writeHeater).not.toHaveBeenCalled();
        await h.read(71, 184.9);
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(70);
        h.unmount();
    });

    it('without a reheat BT nothing runs between batches, and the status says so', async () => {
        const h = await wait({ targetBt: null });
        await h.drop();
        for (const [sec, bt] of shape(61)) await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        expect(h.get().status).toBe('noBt');
        h.unmount();
    });

    it('never fires on the first fall or the rebound, however high the reheat BT', async () => {
        const h = await wait({ targetBt: 250 });
        await h.drop();
        for (const [sec, bt] of [...shape(61, 6), [67, 198], [68, 199], [69, 205]] as const) await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it.each([
        ['invalid BT', { btValid: false }, { btValid: true }],
        ['unwritable heater', { writable: false }, { writable: true }],
        ['disabled switch', { enabled: false }, { enabled: true }],
        ['edited heat', { heater: 80 }, { heater: 70 }],
        ['edited reheat BT', { targetBt: 196 }, { targetBt: 195 }],
        ['replaced connection', { connectionEpoch: 2 }, {}],
    ] satisfies [string, Partial<Input>, Partial<Input>][])(
        'discards the rebound and peak after %s: the fall alone does not fire',
        async (_name, pause, resume) => {
            const h = await wait();
            await h.drop();
            for (const [sec, bt] of shape(61, 6)) await h.read(sec, bt);
            await h.render(pause);
            await h.render(resume);
            for (const [sec, bt] of [
                [127, 192],
                [128, 192],
                [129, 191],
            ])
                await h.read(sec, bt);
            expect(h.writeHeater).not.toHaveBeenCalled();
            expect(h.get().status).toBe('trough');
            // A new rebound and a new fall after it can fire.
            for (const [sec, bt] of [
                [130, 197],
                [131, 197],
                [132, 198],
                [133, 198],
                [134, 193],
            ])
                await h.read(sec, bt);
            expect(h.writeHeater).not.toHaveBeenCalled();
            await h.read(135, 193);
            expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(70);
            h.unmount();
        },
    );

    it('one dip or one spike is neither a bottom nor a rebound while BT is still falling', async () => {
        const h = await wait();
        await h.drop();
        for (const [sec, bt] of [
            [61, 190],
            [62, 180],
            [63, 189],
            [64, 188],
            [65, 195],
            [66, 186],
            [67, 185],
        ])
            await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        expect(h.get().status).toBe('trough');
        h.unmount();
    });

    it('never writes on a timer: after three minutes without a rebound it only says so', async () => {
        const h = await wait();
        await h.drop();
        await h.read(61, 150);
        await h.read(179, 149);
        expect(h.get().status).toBe('trough');
        await h.read(180, 148);
        await h.read(600, 140);
        expect(h.get().status).toBe('unconfirmed');
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('a replaced connection restarts the search: its first minute and old bottom do not count', async () => {
        const h = await wait();
        await h.drop();
        await h.read(61, 150);
        await h.read(62, 150);
        await h.read(63, 190, { connectionEpoch: 2 });
        // The new link's first minute: a whole wait shape there does not count either.
        for (const [sec, bt] of shape(64)) await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('a manual heat change stops this wait; the next Drop starts again', async () => {
        const h = await wait();
        await h.drop();
        await h.read(61, 150);
        await act(async () => h.get().stop());
        for (const [sec, bt] of shape(62)) await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        expect(h.get().status).toBe('stopped');
        // Charge, then the next Drop.
        await h.render({ roasting: true, roastFinished: false, liveBt: 200, nowMs: 70_000 });
        await h.render({ roastFinished: true, roasting: false });
        await h.read(71, 200);
        for (const [sec, bt] of shape(131)) await h.read(sec, bt);
        expect(h.writeHeater).toHaveBeenCalledOnce();
        h.unmount();
    });

    it('cancels a write still queued when the operator takes the heater, and never retries a failure', async () => {
        const h = await wait();
        let settle!: (value: number | null) => void;
        h.writeHeater.mockImplementationOnce(() => new Promise((resolve) => (settle = resolve)));
        await h.drop();
        for (const [sec, bt] of shape(61)) await h.read(sec, bt);
        expect(h.writeHeater).toHaveBeenCalledOnce();
        await act(async () => h.get().stop());
        expect(h.cancelWrite).toHaveBeenCalledOnce();
        await act(async () => settle(70));
        expect(h.get().status).toBe('stopped');

        const failed = await wait();
        failed.writeHeater.mockResolvedValue(null);
        await failed.drop();
        for (const [sec, bt] of [...shape(61), [69, 191], [70, 190]] as const) await failed.read(sec, bt);
        expect(failed.writeHeater).toHaveBeenCalledOnce();
        expect(failed.get().status).toBe('failed');
        h.unmount();
        failed.unmount();
    });

    it.each([
        ['switch off', { enabled: false }],
        ['no heat set', { heater: null }],
        ['heater not writable', { writable: false }],
        ['invalid BT', { btValid: false }],
    ])('does nothing with %s', async (_name, over) => {
        const h = await wait(over);
        await h.drop();
        for (const [sec, bt] of shape(61)) await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('Drop undo while still roasting cancels the wait; before any Drop nothing runs', async () => {
        const h = await wait({ roasting: false });
        for (const [sec, bt] of shape(61)) await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        await h.render({ roasting: true });
        await h.render({ roastFinished: true });
        await h.render({ roastFinished: false });
        for (const [sec, bt] of shape(200)) await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    describe('preheat', () => {
        const preheat = (over: Partial<Input> = {}) =>
            setup({ roasting: false, preheating: true, targetBt: 200, liveBt: 150, ...over });

        it('writes once when BT crosses the trigger upward', async () => {
            const h = await preheat();
            expect(h.get().status).toBe('preheat');
            await h.read(1, 190);
            await h.read(2, 199.5);
            expect(h.writeHeater).not.toHaveBeenCalled();
            await h.read(3, 200.2);
            expect(h.writeHeater).toHaveBeenCalledTimes(1);
            expect(h.writeHeater).toHaveBeenCalledWith(70);
            await h.read(4, 195);
            await h.read(5, 201);
            expect(h.writeHeater).toHaveBeenCalledTimes(1);
            // Hopper target is 190°C here, so the line moves on to "Charge BT reached".
            expect(h.get().status).toBe('targetReached');
            h.unmount();
        });

        it('does nothing without a trigger BT, or when BT is already above it', async () => {
            const noBt = await preheat({ targetBt: null });
            expect(noBt.get().status).toBe('preheatNoBt');
            for (const [sec, bt] of [
                [1, 150],
                [2, 160],
                [3, 170],
            ])
                await noBt.read(sec, bt);
            expect(noBt.writeHeater).not.toHaveBeenCalled();
            noBt.unmount();

            const above = await preheat({ liveBt: 210 });
            await above.read(1, 211);
            await above.read(2, 212);
            expect(above.writeHeater).not.toHaveBeenCalled();
            above.unmount();
        });

        it('never writes while roasting, and Charge cancels the preheat wait', async () => {
            const h = await preheat();
            await h.read(1, 190);
            await h.render({ roasting: true, preheating: false });
            await h.read(2, 199);
            await h.read(3, 205);
            expect(h.writeHeater).not.toHaveBeenCalled();
            h.unmount();
        });

        it('a manual heat change stops the preheat wait', async () => {
            const h = await preheat();
            await h.read(1, 190);
            act(() => h.get().stop());
            await h.read(2, 199);
            await h.read(3, 205);
            expect(h.writeHeater).not.toHaveBeenCalled();
            expect(h.get().status).toBe('stopped');
            h.unmount();
        });

        it('does not start a preheat wait over a between-batch wait', async () => {
            const h = await setup({ targetBt: 200 });
            await h.drop();
            await h.render({ preheating: true });
            await h.read(10, 190);
            await h.read(11, 205);
            expect(h.writeHeater).not.toHaveBeenCalled();
            expect(h.get().status).toBe('trough');
            h.unmount();
        });
    });
});
