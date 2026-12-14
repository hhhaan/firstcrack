// @vitest-environment jsdom
// Heat set ownership as the composition wires it: who may write, and what a manual edit cancels.
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const features = vi.hoisted(() => ({ plan: 'pro_plus' }));
vi.mock('@shared/lib/features', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@shared/lib/features')>();
    return {
        ...actual,
        useFeature: (key: Parameters<typeof actual.useFeature>[0]) => actual.planHasFeature(features.plan, key),
    };
});

vi.mock('@shared/lib/sidecar', () => ({
    subscribeSidecarSettings: vi.fn(() => () => {}),
    sidecar: {
        getStatus: vi.fn(),
        setControl: vi.fn(),
        doorProbe: vi.fn(),
    },
}));
vi.mock('@shared/lib/logger', () => ({
    logger: { capture: vi.fn() },
}));
vi.mock('@shared/store/toast', () => ({
    useToastStore: { getState: () => ({ show: vi.fn() }) },
}));
vi.mock('../lib/replayDischargeAudit', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../lib/replayDischargeAudit')>()),
    appendReplayDischargeAudit: vi.fn(async () => {}),
    reportReplayDischargeAuditFailure: vi.fn(),
}));

import { sidecar } from '@shared/lib/sidecar';
import { useDoorTargetStore } from './doorTargets';
import { type MachineControlCompositionInput, useMachineControlComposition } from './useMachineControlComposition';
import {
    applyControl,
    baseMachineControlInput as base,
    writableHeaterStatus,
} from './useMachineControlComposition.fixtures';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const getStatus = vi.mocked(sidecar.getStatus);
const setControl = vi.mocked(sidecar.setControl);

const verifiedHeaterStatus = {
    ...writableHeaterStatus,
    roaster: 'giesen_w45a_w60a',
    connection_epoch: 7,
    control: {
        ...writableHeaterStatus.control,
        limits: { heater: { min: 0, max: 100, unit: '%', verify_readback: true } },
    },
};

const renderComposition = async (initial: MachineControlCompositionInput) => {
    const root = createRoot(document.createElement('div'));
    let latest!: ReturnType<typeof useMachineControlComposition>;
    const Probe = ({ input }: { input: MachineControlCompositionInput }) => {
        latest = useMachineControlComposition(input);
        return null;
    };
    const rerender = (input: MachineControlCompositionInput) =>
        act(async () => {
            root.render(createElement(Probe, { input }));
        });
    await rerender(initial);
    return { get: () => latest, rerender, unmount: () => act(() => root.unmount()) };
};

const heaterWrites = (from = 0) =>
    setControl.mock.calls.slice(from).filter(([command]) => command.heater !== undefined);
const zeroWrites = (from = 0) => setControl.mock.calls.slice(from).filter(([command]) => command.heater === 0);

/** Preheat wait from the interrupted-roast test: BT crosses the 200 °C reheat BT upward at 3 s. */
const preheatInput = (over: Partial<MachineControlCompositionInput> = {}): MachineControlCompositionInput => ({
    ...base(),
    roasting: false,
    preheating: true,
    elapsed: 0,
    replayPoints: null,
    reheat: { enabled: true, heater: 70, targetBt: 200 },
    pollIntervalMs: 1000,
    ...over,
});
const preheatAt = (input: MachineControlCompositionInput, sec: number, liveBt: number) => ({
    ...input,
    liveBt,
    lastValidReceivedAtMs: sec * 1000,
    lastValidDeviceTimestamp: sec,
    nowMs: sec * 1000,
});

describe('useMachineControlComposition heater ownership', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        features.plan = 'pro_plus';
        getStatus.mockReset();
        vi.mocked(sidecar.doorProbe).mockReset();
        setControl.mockReset();
        getStatus.mockResolvedValue(writableHeaterStatus);
        setControl.mockImplementation(applyControl);
        useDoorTargetStore.setState({ fill: null, discharge: null });
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    describe('Between-batch reheat', () => {
        it('a failed reheat write goes out on the Replay lane, so no manual retry resends it', async () => {
            getStatus.mockResolvedValue(verifiedHeaterStatus);
            setControl.mockRejectedValueOnce(new Error('readback mismatch'));
            const input = preheatInput();
            const hook = await renderComposition(preheatAt(input, 1, 190));
            await hook.rerender(preheatAt(input, 2, 195));
            await hook.rerender(preheatAt(input, 3, 201));
            expect(setControl).toHaveBeenCalledExactlyOnceWith({ heater: 70 });
            await act(async () => vi.advanceTimersByTimeAsync(2000));
            expect(setControl).toHaveBeenCalledExactlyOnceWith({ heater: 70 });
            expect(hook.get().reheat.status).toBe('failed');
            await hook.unmount();
        });

        it('the Charge mode counts the reheat BT down from the hopper card target, and is none without one', async () => {
            const charge = {
                enabled: true,
                heater: 70,
                targetBt: 150,
                targetMode: 'charge',
                chargeOffset: 17,
            } as const;
            // 217 − 17 = 200: the typed 150 is not used in this mode.
            const input = preheatInput({ reheat: charge, referenceChargeBtC: 217 });
            const hook = await renderComposition(preheatAt(input, 1, 190));
            expect(hook.get().reheat.resolvedBt).toBe(200);
            await hook.rerender(preheatAt(input, 2, 195));
            expect(setControl).not.toHaveBeenCalled();
            await hook.rerender(preheatAt(input, 3, 201));
            expect(setControl).toHaveBeenCalledExactlyOnceWith({ heater: 70 });
            await hook.unmount();

            setControl.mockClear();
            const bare = preheatInput({ reheat: charge, referenceChargeBtC: null });
            const none = await renderComposition(preheatAt(bare, 1, 140));
            expect(none.get().reheat.resolvedBt).toBeNull();
            await none.rerender(preheatAt(bare, 2, 160));
            await none.rerender(preheatAt(bare, 3, 205));
            expect(setControl).not.toHaveBeenCalled();
            await none.unmount();
        });

        it('a manual heater edit stops the reheat for the rest of the wait', async () => {
            getStatus.mockResolvedValue(verifiedHeaterStatus);
            const input = preheatInput();
            const hook = await renderComposition(preheatAt(input, 1, 190));
            expect(hook.get().reheat.status).toBe('preheat');
            act(() => hook.get().changeManual('heater', 30));
            await hook.rerender(preheatAt(input, 2, 195));
            await hook.rerender(preheatAt(input, 3, 201));
            expect(hook.get().reheat.status).toBe('stopped');
            expect(setControl).not.toHaveBeenCalled();
            await hook.unmount();
        });

        it('does not write while Replay is on', async () => {
            getStatus.mockResolvedValue(verifiedHeaterStatus);
            const input = preheatInput({ replayPoints: base().replayPoints });
            const hook = await renderComposition(preheatAt(input, 1, 190));
            await act(async () => hook.get().replay.toggle());
            expect(hook.get().replay.active).toBe(true);
            await hook.rerender(preheatAt(input, 2, 195));
            await hook.rerender(preheatAt(input, 3, 201));
            expect(heaterWrites()).toEqual([]);
            await hook.unmount();
        });
    });

    describe('Replay Drop 0% retry', () => {
        const dropZero = async () => {
            const roastInput = { ...base(), pidDropBehavior: 'zero' as const };
            const hook = await renderComposition(roastInput);
            await act(async () => hook.get().replay.toggle());
            const dropped = { ...roastInput, roasting: false, roastFinished: true };
            await hook.rerender(dropped);
            await act(async () => vi.advanceTimersByTimeAsync(0));
            expect(setControl).toHaveBeenLastCalledWith({ heater: 0 });
            // The machine stays at 40%: the 0% retry is live before the step under test.
            const poll = async () => {
                for (let n = 0; n < 25; n++) {
                    await hook.rerender({ ...dropped, liveData: { heater: 40, fan: 0, drum: 0 } });
                }
            };
            const beforeRetry = zeroWrites().length;
            await poll();
            expect(zeroWrites().length).toBeGreaterThan(beforeRetry);
            return { hook, dropped, poll };
        };

        it.each([30, 0])('a manual %s% write cancels it; only the manual write goes out', async (value) => {
            const { hook, poll } = await dropZero();
            const callsAtManual = setControl.mock.calls.length;
            await act(async () => {
                hook.get().changeManual('heater', value);
                hook.get().commitManual();
            });
            await poll();
            expect(setControl.mock.calls.slice(callsAtManual)).toEqual([[{ heater: value }]]);
            await hook.unmount();
        });

        it('Drop undo cancels it', async () => {
            const { hook, dropped } = await dropZero();
            const callsAtUndo = setControl.mock.calls.length;
            for (let n = 0; n < 25; n++) {
                await hook.rerender({
                    ...dropped,
                    roasting: true,
                    roastFinished: false,
                    liveData: { heater: 40, fan: 0, drum: 0 },
                });
            }
            expect(zeroWrites(callsAtUndo)).toEqual([]);
            await hook.unmount();
        });
    });

    it('the automatic hopper opens after the wait', async () => {
        getStatus.mockResolvedValue(verifiedHeaterStatus);
        vi.mocked(sidecar.doorProbe).mockImplementation(async (action, options) => {
            options?.beforeDispatch?.();
            return { action, wrote: 1 } as Awaited<ReturnType<typeof sidecar.doorProbe>>;
        });
        const input: MachineControlCompositionInput = {
            ...base(),
            roasting: false,
            elapsed: 0,
            hopperWaitId: 'hopper-wait',
            hopperOpenAllowed: true,
            prepareFillCharge: () => () => {},
            doorAuto: { fill: true, discharge: false },
            referenceChargeBtC: 180,
            pollIntervalMs: 1000,
        };
        const at = (ms: number, liveBt = 180) => ({
            ...input,
            liveBt,
            lastValidReceivedAtMs: ms,
            lastValidDeviceTimestamp: ms / 1000,
            nowMs: ms,
        });
        // The wait started two minutes ago and fell below the hopper target one minute in.
        const hook = await renderComposition(at(-120_000));
        for (const ms of [-60_000, -59_000]) await hook.rerender(at(ms, 170));
        await hook.rerender(at(1000));
        expect(hook.get().doors.fill.status).toBe('ready');
        await hook.rerender(at(2000));
        await act(async () => vi.advanceTimersByTimeAsync(0));
        const fillOpens = vi.mocked(sidecar.doorProbe).mock.calls.filter(([action]) => action === 'fill_open');
        expect(fillOpens).toHaveLength(1);
        await hook.unmount();
    });
});
