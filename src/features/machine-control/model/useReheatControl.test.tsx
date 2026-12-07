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

describe('between-batch reheat', () => {
    it('ignores everything in the first minute after Drop, including a late render of an early reading', async () => {
        const h = await setup();
        await h.drop();
        // A full bottom-and-rise shape inside the first minute still does not count.
        for (const [sec, bt] of [
            [1, 150],
            [2, 150],
            [3, 156],
            [4, 157],
            [59, 150],
        ])
            await h.read(sec, bt);
        // The +59 s reading drawn again after the floor is still an early reading.
        await h.render({ nowMs: 61_000 });
        await h.render({ nowMs: 62_000 });
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('a host clock set forward cannot pass the first minute before the sidecar read clock does', async () => {
        const h = await setup();
        await h.drop();
        const at = (sec: number, hostMs: number, liveBt: number) =>
            h.render({ liveBt, nowMs: hostMs, btReceivedAtMs: hostMs, btDeviceTimestamp: sec });
        // The host clock leaps ten minutes; a whole bottom and rise arrive one second apart on the read clock.
        for (const [sec, bt] of [
            [1, 150],
            [2, 150],
            [3, 156],
            [4, 157],
        ])
            await at(sec, 600_000 + sec * 1000, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        for (const [sec, bt] of [
            [61, 150],
            [62, 150],
            [63, 156],
        ])
            await at(sec, 700_000 + sec * 1000, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        await at(64, 764_000, 156);
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(70);
        h.unmount();
    });

    it.each([
        ['the next Drop', 'drop'],
        ['a replaced connection', 'reconnect'],
    ] as const)(
        '%s restarts the read-clock minute, so a host clock set forward cannot skip it',
        async (_name, restart) => {
            const h = await setup();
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
            for (const [sec, bt] of [
                [64, 150],
                [65, 150],
                [66, 156],
                [67, 157],
            ])
                await at(sec, 600_000 + sec * 1000, bt);
            expect(h.writeHeater).not.toHaveBeenCalled();
            for (const [sec, bt] of [
                [123, 150],
                [124, 150],
                [125, 156],
                [126, 156],
            ])
                await at(sec, 700_000 + sec * 1000, bt);
            expect(h.writeHeater).toHaveBeenCalledOnce();
            h.unmount();
        },
    );

    it('a reading cached from before Drop does not start the read clock early', async () => {
        const h = await setup();
        // Drop at 4 s while the last reading is from 0 s.
        await h.render({ roastFinished: true, roasting: false, nowMs: 4000 });
        await h.read(5, 200);
        // 64 s is a minute after Drop on the host clock but not yet a minute after the first fresh read.
        for (const [sec, bt] of [
            [64, 150],
            [65, 150],
            [66, 156],
            [67, 156],
        ])
            await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        for (const sec of [68, 69]) await h.read(sec, 161);
        expect(h.writeHeater).toHaveBeenCalledOnce();
        h.unmount();
    });

    it('writes once after two readings 5°C above a bottom that two readings reached', async () => {
        const h = await setup();
        await h.drop();
        for (const [sec, bt] of [
            [61, 180],
            [62, 160],
            [63, 150],
            [64, 150],
            [65, 154.9],
            [66, 155],
        ])
            await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        expect(h.get().status).toBe('trough');
        await h.read(67, 156);
        expect(h.beforeWrite).toHaveBeenCalledOnce();
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(70);
        expect(h.get().status).toBe('applied');
        await h.read(68, 170);
        expect(h.writeHeater).toHaveBeenCalledOnce();
        // Target passes without Charge: heat stays, status says so.
        await h.read(69, 191);
        expect(h.get().status).toBe('targetReached');
        expect(h.writeHeater).toHaveBeenCalledOnce();
        h.unmount();
    });

    it('writes immediately on an upward target crossing and only once', async () => {
        const h = await setup({ targetBt: 190, fillTargetBt: 217 });
        await h.drop();
        // Falls through 190 first: the way down is never the target.
        for (const [sec, bt] of [
            [61, 195],
            [62, 190],
            [63, 150],
            [64, 150],
            [65, 160],
            [66, 180],
        ])
            await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        await h.read(67, 190);
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(70);
        await h.read(68, 185);
        await h.read(69, 191);
        expect(h.writeHeater).toHaveBeenCalledOnce();
        expect(h.get().status).toBe('applied');
        h.unmount();
    });

    it('never fires a 123°C trigger when the bottom is 147°C and BT rebounds to 152.7°C', async () => {
        const h = await setup({ targetBt: 123 });
        await h.drop();
        for (const [sec, bt] of [
            [61, 150],
            [62, 147],
            [63, 147],
            [64, 152.7],
            [65, 153],
            [66, 160],
        ])
            await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('writes at 163.1°C when BT crosses a 163°C trigger from 162.8°C', async () => {
        const h = await setup({ targetBt: 163 });
        await h.drop();
        for (const [sec, bt] of [
            [61, 150],
            [62, 150],
            [63, 162.8],
        ])
            await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        await h.read(64, 163.1);
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(70);
        await h.read(65, 164);
        expect(h.writeHeater).toHaveBeenCalledOnce();
        h.unmount();
    });

    it.each([
        ['a bottom equal to the trigger', [123, 123, 128, 129]],
        ['a single below-trigger dip', [130, 130, 120, 124, 125]],
        ['below-trigger readings only in the first minute', [147, 147, 152.7, 153]],
    ])('requires sustained below-trigger evidence: %s', async (_name, readings) => {
        const h = await setup({ targetBt: 123 });
        await h.drop();
        await h.read(1, 110);
        await h.read(2, 110);
        for (const [i, bt] of readings.entries()) await h.read(61 + i, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('does not fire late after a shallow crossing; a qualifying recross can fire', async () => {
        const h = await setup({ targetBt: 152 });
        await h.drop();
        for (const [sec, bt] of [
            [61, 150],
            [62, 150],
            [63, 152],
            [64, 156],
            [65, 157],
        ])
            await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        await h.read(66, 151);
        await h.read(67, 156);
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(70);
        h.unmount();
    });

    it.each([123, 160])('editing the trigger to %s cannot reuse earlier below-trigger evidence', async (targetBt) => {
        const h = await setup({ targetBt: 210 });
        await h.drop();
        for (const [sec, bt] of [
            [61, 147],
            [62, 147],
            [63, 170],
            [64, 171],
        ])
            await h.read(sec, bt);
        await h.render({ targetBt });
        for (const sec of [65, 66, 67]) await h.read(sec, 172);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it.each([
        ['invalid BT', { btValid: false }, { btValid: true }],
        ['unwritable heater', { writable: false }, { writable: true }],
        ['disabled switch', { enabled: false }, { enabled: true }],
        ['edited heat', { heater: 80 }, { heater: 70 }],
        ['replaced connection', { connectionEpoch: 2 }, {}],
    ] satisfies [string, Partial<Input>, Partial<Input>][])(
        'discards crossing evidence after %s',
        async (_name, pause, resume) => {
            const h = await setup({ targetBt: 160 });
            await h.drop();
            for (const [sec, bt] of [
                [61, 150],
                [62, 150],
                [63, 158],
                [64, 159],
            ])
                await h.read(sec, bt);
            await h.render(pause);
            await h.render(resume);
            for (const sec of [125, 126, 127]) await h.read(sec, 161);
            expect(h.writeHeater).not.toHaveBeenCalled();
            for (const [sec, bt] of [
                [128, 154],
                [129, 155],
                [130, 159],
            ])
                await h.read(sec, bt);
            expect(h.writeHeater).not.toHaveBeenCalled();
            await h.read(131, 160);
            expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(70);
            h.unmount();
        },
    );

    it('a target the rise never reaches writes nothing and says the target is not reached', async () => {
        const h = await setup({ targetBt: 210 });
        await h.drop();
        for (const [sec, bt] of [
            [61, 150],
            [62, 150],
            [100, 180],
            [176, 197],
            [180, 197],
            [300, 190],
        ])
            await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        expect(h.get().status).toBe('belowTarget');
        h.unmount();
    });

    it('one dip or one spike is neither a bottom nor a rise while BT is still falling', async () => {
        const h = await setup();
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
        h.unmount();
    });

    it('never writes on a timer: after three minutes it only reports the bottom as unconfirmed', async () => {
        const h = await setup();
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
        const h = await setup();
        await h.drop();
        await h.read(61, 150);
        await h.read(62, 150);
        await h.read(63, 190, { connectionEpoch: 2 });
        // The new link's first minute: a bottom-and-rise shape there does not count either.
        for (const [sec, bt] of [
            [64, 150],
            [65, 150],
            [66, 156],
            [67, 157],
        ])
            await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('a manual heat change stops this wait; the next Drop starts again', async () => {
        const h = await setup();
        await h.drop();
        await h.read(61, 150);
        await act(async () => h.get().stop());
        for (const sec of [62, 63, 64]) await h.read(sec, 160);
        expect(h.writeHeater).not.toHaveBeenCalled();
        expect(h.get().status).toBe('stopped');
        // Charge, then the next Drop.
        await h.render({ roasting: true, roastFinished: false, liveBt: 200, nowMs: 70_000 });
        await h.render({ roastFinished: true, roasting: false });
        await h.read(71, 200);
        for (const [sec, bt] of [
            [131, 150],
            [132, 150],
            [133, 156],
            [134, 156],
        ])
            await h.read(sec, bt);
        expect(h.writeHeater).toHaveBeenCalledOnce();
        h.unmount();
    });

    it('cancels a write still queued when the operator takes the heater, and never retries a failure', async () => {
        const h = await setup();
        let settle!: (value: number | null) => void;
        h.writeHeater.mockImplementationOnce(() => new Promise((resolve) => (settle = resolve)));
        await h.drop();
        for (const [sec, bt] of [
            [61, 150],
            [62, 150],
            [63, 156],
            [64, 156],
        ])
            await h.read(sec, bt);
        expect(h.writeHeater).toHaveBeenCalledOnce();
        await act(async () => h.get().stop());
        expect(h.cancelWrite).toHaveBeenCalledOnce();
        await act(async () => settle(70));
        expect(h.get().status).toBe('stopped');

        const failed = await setup();
        failed.writeHeater.mockResolvedValue(null);
        await failed.drop();
        for (const [sec, bt] of [
            [61, 150],
            [62, 150],
            [63, 156],
            [64, 156],
            [65, 160],
            [66, 161],
        ])
            await failed.read(sec, bt);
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
        const h = await setup(over);
        await h.drop();
        for (const [sec, bt] of [
            [61, 150],
            [62, 150],
            [63, 160],
            [64, 160],
        ])
            await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('Drop undo while still roasting cancels the wait; before any Drop nothing runs', async () => {
        const h = await setup({ roasting: false });
        for (const [sec, bt] of [
            [61, 150],
            [62, 150],
            [63, 160],
            [64, 160],
        ])
            await h.read(sec, bt);
        expect(h.writeHeater).not.toHaveBeenCalled();
        await h.render({ roasting: true });
        await h.render({ roastFinished: true });
        await h.render({ roastFinished: false });
        for (const [sec, bt] of [
            [200, 150],
            [201, 150],
            [202, 160],
            [203, 160],
        ])
            await h.read(sec, bt);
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

describe('reheat on the fall after the peak', () => {
    /** Drop, the bottom after the first minute, then a rise to a 205 peak. */
    const toPeak = async (over: Partial<Input> = {}) => {
        const h = await setup({ targetBt: 195, trigger: 'fall', ...over });
        await h.drop();
        await h.read(1, 170);
        for (const [i, bt] of [150, 150, 150, 160, 180, 200, 205, 205].entries()) await h.read(61 + i, bt);
        return h;
    };
    const readAll = async (h: Awaited<ReturnType<typeof setup>>, from: number, temps: number[]) => {
        for (const [i, bt] of temps.entries()) await h.read(from + i, bt);
    };

    it('does not write on the way up and writes once when BT comes back down', async () => {
        const h = await toPeak();
        expect(h.writeHeater).not.toHaveBeenCalled();
        expect(h.get().status).toBe('peak');
        await h.render({ nowMs: 400_000 });
        expect(h.get().status).toBe('peak');
        await readAll(h, 80, [200, 196, 195]);
        expect(h.writeHeater).not.toHaveBeenCalled();
        await readAll(h, 83, [194, 190, 196, 190, 189]);
        expect(h.writeHeater).toHaveBeenCalledTimes(1);
        expect(h.writeHeater).toHaveBeenCalledWith(70);
        h.unmount();
    });

    it('ignores a single low reading near the peak', async () => {
        const h = await toPeak();
        await readAll(h, 80, [204, 190, 204, 203]);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('never writes when the peak stays below the reheat BT, spike included', async () => {
        const h = await toPeak({ targetBt: 220 });
        await readAll(h, 80, [230, 204, 200, 180, 160]);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('never writes while BT only rises or without a reheat BT', async () => {
        const rising = await toPeak();
        await readAll(rising, 80, [210, 215, 220]);
        expect(rising.writeHeater).not.toHaveBeenCalled();
        rising.unmount();
        const empty = await toPeak({ targetBt: null });
        await readAll(empty, 80, [190, 180, 170]);
        expect(empty.writeHeater).not.toHaveBeenCalled();
        expect(empty.get().status).toBeNull();
        empty.unmount();
    });

    it('drops the seen peak on a reconnect and after a manual heat change', async () => {
        const reconnected = await toPeak();
        await reconnected.render({ connectionEpoch: 2 });
        await readAll(reconnected, 80, [200, 194, 190, 185]);
        expect(reconnected.writeHeater).not.toHaveBeenCalled();
        reconnected.unmount();
        const manual = await toPeak();
        await act(async () => manual.get().stop());
        await readAll(manual, 80, [200, 194, 190, 185]);
        expect(manual.writeHeater).not.toHaveBeenCalled();
        manual.unmount();
    });
});
