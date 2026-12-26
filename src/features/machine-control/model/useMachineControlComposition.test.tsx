// @vitest-environment jsdom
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

import { logger } from '@shared/lib/logger';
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

const giesenStatus = {
    ...verifiedHeaterStatus,
    control: {
        ...verifiedHeaterStatus.control,
        limits: {
            ...verifiedHeaterStatus.control.limits,
            fan: { min: 100, max: 170, unit: 'Pa', verify_readback: true },
            drum: { min: 40, max: 55, unit: 'Hz' },
        },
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

describe('useMachineControlComposition', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        features.plan = 'pro_plus';
        getStatus.mockReset();
        vi.mocked(sidecar.doorProbe).mockReset();
        setControl.mockReset();
        vi.mocked(logger.capture).mockClear();
        getStatus.mockResolvedValue(writableHeaterStatus);
        setControl.mockImplementation(applyControl);
        useDoorTargetStore.setState({ fill: null, discharge: null });
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('runs acknowledged precharge hopper, Charge, heat replay and configured close on one epoch', async () => {
        getStatus.mockResolvedValue(verifiedHeaterStatus);
        const charge = vi.fn();
        const prepareFillCharge = vi.fn(() => charge);
        vi.mocked(sidecar.doorProbe).mockImplementation(async (action, options) => {
            options?.beforeDispatch?.();
            return { action, wrote: action === 'fill_open' ? 1 : 2 } as Awaited<ReturnType<typeof sidecar.doorProbe>>;
        });
        const input: MachineControlCompositionInput = {
            ...base(),
            roasting: false,
            elapsed: 0,
            hopperWaitId: 'composed-hopper-cycle',
            hopperOpenAllowed: true,
            prepareFillCharge,
            fillClose: { enabled: true, sec: 2 },
            replayOnCharge: true,
            doorAuto: { fill: true, discharge: false },
            referenceChargeBtC: 180,
            replayHeaterEvents: [{ t: 0, bt: 180, heater: 60, trigger: 'time' }],
            lastValidReceivedAtMs: 1000,
            lastValidDeviceTimestamp: 1,
            pollIntervalMs: 1000,
            nowMs: 1000,
        };
        // The wait started two minutes ago and fell below the hopper target one minute in.
        const h = await renderComposition({
            ...input,
            lastValidReceivedAtMs: -120_000,
            lastValidDeviceTimestamp: -120,
            nowMs: -120_000,
        });
        for (const sec of [-60, -59])
            await h.rerender({
                ...input,
                liveBt: 170,
                lastValidReceivedAtMs: sec * 1000,
                lastValidDeviceTimestamp: sec,
                nowMs: sec * 1000,
            });
        await h.rerender(input);
        expect(h.get().doors.fill).toMatchObject({ enabled: true, bt: 180, source: 'reference', status: 'ready' });
        expect(h.get().replay.active).toBe(false);
        await h.rerender({ ...input, lastValidReceivedAtMs: 2000, lastValidDeviceTimestamp: 2, nowMs: 2000 });
        expect(sidecar.doorProbe).toHaveBeenCalledExactlyOnceWith(
            'fill_open',
            expect.objectContaining({ connectionEpoch: 7 }),
        );
        expect(charge).toHaveBeenCalledOnce();
        expect(setControl).not.toHaveBeenCalled();
        await h.rerender({
            ...input,
            roasting: true,
            hopperOpenAllowed: false,
            lastValidReceivedAtMs: 2000,
            lastValidDeviceTimestamp: 2,
            nowMs: 2000,
            diagnostics: { sessionId: 'composed-charged-batch', receivedAtMs: null, sample: null },
        });
        expect(setControl).toHaveBeenCalledExactlyOnceWith({ heater: 60 });
        await act(async () => vi.advanceTimersByTimeAsync(2000));
        expect(sidecar.doorProbe).toHaveBeenLastCalledWith(
            'fill_close',
            expect.objectContaining({ connectionEpoch: 7 }),
        );
        await h.unmount();
    });

    it('manual hopper close cancels the automatic hopper for the rest of the wait without touching Replay', async () => {
        getStatus.mockResolvedValue(verifiedHeaterStatus);
        const input: MachineControlCompositionInput = {
            ...base(),
            roasting: false,
            elapsed: 0,
            hopperWaitId: 'manually-closed-wait',
            hopperOpenAllowed: true,
            doorAuto: { fill: true, discharge: false },
            referenceChargeBtC: 180,
            replayHeaterEvents: [{ t: 0, bt: 180, heater: 60, trigger: 'time' }],
            lastValidReceivedAtMs: 1000,
            lastValidDeviceTimestamp: 1,
            pollIntervalMs: 1000,
            nowMs: 1000,
        };
        const at = (ms: number) => ({
            ...input,
            lastValidReceivedAtMs: ms,
            lastValidDeviceTimestamp: ms / 1000,
            nowMs: ms,
        });
        const h = await renderComposition(at(-120_000));
        for (const ms of [-60_000, -59_000]) await h.rerender({ ...at(ms), liveBt: 170 });
        await h.rerender({ ...input, liveBt: 179 });
        await act(async () => h.get().replay.toggle());
        expect(h.get().replay.active).toBe(true);
        expect(h.get().doors.fill.status).toBe('ready');
        await act(() => h.get().cancelHopperClose());
        expect(h.get().doors.fill.status).toBe('cancelled');
        expect(h.get().replay.active).toBe(true);
        for (const ms of [2000, 3000, 4000]) await h.rerender(at(ms));
        expect(sidecar.doorProbe).not.toHaveBeenCalledWith('fill_open', expect.anything());
        await h.unmount();
        const remount = await renderComposition(at(5000));
        for (const ms of [6000, 7000]) await remount.rerender(at(ms));
        expect(remount.get().doors.fill.status).toBe('cancelled');
        expect(sidecar.doorProbe).not.toHaveBeenCalledWith('fill_open', expect.anything());
        await remount.unmount();
    });

    it('door targets default to reference Charge and Drop BT, yield to a typed target for that reference, and clear for another machine', async () => {
        getStatus.mockResolvedValue(verifiedHeaterStatus);
        const input: MachineControlCompositionInput = {
            ...base(),
            referenceChargeBtC: 182,
            referenceDropBtC: 207,
            referenceKey: 'ref-a',
            doorAuto: { fill: true, discharge: true },
        };
        const h = await renderComposition(input);
        expect(h.get().doors.fill).toMatchObject({ bt: 182, source: 'reference', referenceBt: 182 });
        expect(h.get().doors.discharge).toMatchObject({ bt: 207, source: 'reference', referenceBt: 207 });
        await act(async () => h.get().doors.setTarget('discharge', 210));
        expect(h.get().doors.discharge).toMatchObject({ bt: 210, source: 'manual' });
        await h.rerender({ ...input, referenceKey: 'ref-b' });
        expect(h.get().doors.discharge).toMatchObject({ bt: 207, source: 'reference' });
        await h.rerender({ ...input, referenceKey: 'ref-b', replayMachineMismatch: true });
        expect(h.get().doors.fill.bt).toBeNull();
        expect(h.get().doors.discharge.bt).toBeNull();
        await h.rerender({ ...input, replayMachineMismatch: true });
        expect(h.get().doors.discharge).toMatchObject({ bt: 210, source: 'manual' });
        await h.unmount();
    });

    it.each([
        { name: 'supported and entitled', plan: 'pro_plus', status: verifiedHeaterStatus, armed: true },
        { name: 'no control entitlement', plan: 'free', status: verifiedHeaterStatus, armed: false },
        { name: 'unsupported roaster', plan: 'pro_plus', status: writableHeaterStatus, armed: false },
        {
            name: 'not writable',
            plan: 'pro_plus',
            status: { ...verifiedHeaterStatus, control: { ...verifiedHeaterStatus.control, writable: false } },
            armed: false,
        },
    ])('arms the discharge switch only when $name', async ({ plan, status, armed }) => {
        features.plan = plan;
        getStatus.mockResolvedValue(status);
        const hook = await renderComposition({
            ...base(),
            referenceDropBtC: 207,
            doorAuto: { fill: false, discharge: true },
            auditOwnerId: 'owner',
            auditActorId: 'actor',
            diagnostics: { sessionId: `door-gate-${plan}-${armed}`, receivedAtMs: null, sample: null },
        });
        expect(hook.get().doors.discharge.status).toBe(armed ? 'tp' : null);
        await hook.unmount();
    });

    it('the discharge switch sends one automatic discharge_open on its epoch only after three minutes on both clocks', async () => {
        getStatus.mockResolvedValue(verifiedHeaterStatus);
        vi.mocked(sidecar.doorProbe).mockImplementation(
            async (action) => ({ action, wrote: 5 }) as Awaited<ReturnType<typeof sidecar.doorProbe>>,
        );
        const input: MachineControlCompositionInput = {
            ...base(),
            referenceDropBtC: 205,
            doorAuto: { fill: false, discharge: true },
            auditOwnerId: '10000000-0000-4000-8000-000000000001',
            auditActorId: '10000000-0000-4000-8000-000000000002',
            diagnostics: { sessionId: 'composed-automatic-discharge', receivedAtMs: null, sample: null },
            confirmedTurningPoint: {},
            liveBt: 206,
            pollIntervalMs: 500,
        };
        const at = (deviceSec: number, hostSec = deviceSec) => ({
            ...input,
            elapsed: hostSec,
            lastValidDeviceTimestamp: deviceSec,
            lastValidReceivedAtMs: hostSec * 1000,
            nowMs: hostSec * 1000,
        });
        const dischargeOpens = () =>
            vi.mocked(sidecar.doorProbe).mock.calls.filter(([action]) => action === 'discharge_open');
        const h = await renderComposition(at(-0.5));
        await h.rerender(at(0));
        // The host clock leaps ten minutes; two seconds above the target still end under three minutes on the read clock.
        for (const device of [177.5, 178, 178.5, 179, 179.5]) await h.rerender(at(device, device + 600));
        expect(h.get().doors.discharge.status).toBe('floor');
        for (const device of [180, 180.5]) await h.rerender(at(device, device + 600));
        await act(async () => {});
        expect(h.get().doors.discharge.status).toBe('ready');
        expect(dischargeOpens()).toHaveLength(0);
        await h.rerender(at(181, 781));
        await act(async () => {});
        expect(dischargeOpens()).toEqual([
            ['discharge_open', expect.objectContaining({ connectionEpoch: 7, automatic: true })],
        ]);
        await h.unmount();
    });

    // The doors run beside Replay. This hold is the one thing that passes between them.
    it('holds a heat step due at the discharge sample until the discharge settles', async () => {
        getStatus.mockResolvedValue(verifiedHeaterStatus);
        let settle!: () => void;
        vi.mocked(sidecar.doorProbe).mockImplementation((action) => {
            const refused = { action, wrote: 0 } as Awaited<ReturnType<typeof sidecar.doorProbe>>;
            if (action !== 'discharge_open') return Promise.resolve(refused);
            return new Promise((done) => {
                settle = () => done(refused);
            });
        });
        const input: MachineControlCompositionInput = {
            ...base(),
            referenceDropBtC: 205,
            doorAuto: { fill: false, discharge: true },
            auditOwnerId: '10000000-0000-4000-8000-000000000001',
            auditActorId: '10000000-0000-4000-8000-000000000002',
            diagnostics: { sessionId: 'composed-heat-waits-for-discharge', receivedAtMs: null, sample: null },
            confirmedTurningPoint: {},
            liveBt: 206,
            pollIntervalMs: 500,
            replayHeaterEvents: [
                { t: 0, bt: 180, heater: 60, trigger: 'time' },
                { t: 181, bt: 205, heater: 50, trigger: 'time' },
            ],
        };
        const at = (sec: number) => ({
            ...input,
            elapsed: sec,
            lastValidDeviceTimestamp: sec,
            lastValidReceivedAtMs: sec * 1000,
            nowMs: sec * 1000,
        });
        const dischargeOpens = () =>
            vi.mocked(sidecar.doorProbe).mock.calls.filter(([action]) => action === 'discharge_open');
        const h = await renderComposition(at(-0.5));
        await h.rerender(at(0));
        await h.rerender(at(179));
        await act(async () => h.get().replay.toggle());
        expect(setControl).toHaveBeenCalledExactlyOnceWith({ heater: 60 });
        // The discharge goes out on the sample at 181 s, the same one that makes the 50% step due.
        for (const sec of [180, 180.5, 181]) await h.rerender(at(sec));
        await act(async () => {});
        expect(dischargeOpens()).toHaveLength(1);
        expect(setControl).toHaveBeenCalledOnce();
        await h.rerender(at(181.5));
        expect(setControl).toHaveBeenCalledOnce();
        await act(async () => settle());
        await act(async () => {});
        expect(setControl).toHaveBeenCalledTimes(2);
        expect(setControl).toHaveBeenLastCalledWith({ heater: 50 });
        expect(h.get().replay.active).toBe(true);
        await h.unmount();
    });

    it('allows Pro manual controls while blocking Replay toggle and saved Charge auto-start', async () => {
        features.plan = 'pro';
        getStatus.mockResolvedValue(giesenStatus);
        const input = { ...base(), roasting: false, elapsed: 0, replayOnCharge: true };
        const hook = await renderComposition(input);
        expect(hook.get().replay.available).toBe(false);
        await act(async () => hook.get().replay.toggle());
        expect(hook.get().replay.active).toBe(false);
        await hook.rerender({ ...input, roasting: true });
        await act(async () => vi.advanceTimersByTimeAsync(2000));
        expect(hook.get().replay.active).toBe(false);
        expect(setControl).not.toHaveBeenCalled();

        for (const [role, target] of [
            ['heater', 30],
            ['fan', 120],
            ['drum', 50],
        ] as const) {
            await act(async () => {
                hook.get().changeManual(role, target);
                hook.get().commitManual();
            });
        }
        expect(setControl.mock.calls).toEqual([[{ heater: 30 }], [{ fan: 120 }], [{ drum: 50 }]]);
        await hook.unmount();
    });

    it('stops Replay and cancels its pending retry when the plan changes to Pro', async () => {
        getStatus.mockResolvedValue(giesenStatus);
        setControl.mockRejectedValueOnce(new Error('write acknowledgement lost'));
        const input = { ...base(), elapsed: 0 };
        const hook = await renderComposition(input);
        await act(async () => hook.get().replay.toggle());
        expect(hook.get().replay.active).toBe(true);
        expect(setControl).toHaveBeenCalledTimes(1);
        features.plan = 'pro';
        await hook.rerender(input);
        await act(async () => vi.advanceTimersByTimeAsync(2000));
        expect(hook.get().replay.active).toBe(false);
        expect(hook.get().replay.available).toBe(false);
        expect(setControl).toHaveBeenCalledTimes(1);
        features.plan = 'pro_plus';
        await hook.rerender(input);
        expect(hook.get().replay.available).toBe(true);
        expect(hook.get().replay.active).toBe(false);
        await hook.unmount();
    });

    it('starts Replay on Charge only while the setting is on', async () => {
        const hook = await renderComposition({ ...base(), roasting: false, replayOnCharge: false });
        await hook.rerender({ ...base(), roasting: true, replayOnCharge: false });
        expect(hook.get().replay.active).toBe(false);

        await hook.rerender({ ...base(), roasting: false, replayOnCharge: true });
        await hook.rerender({ ...base(), roasting: true, replayOnCharge: true });
        expect(hook.get().replay.active).toBe(true);

        await act(async () => hook.get().replay.toggle());
        expect(hook.get().replay.active).toBe(false);
        await hook.rerender({ ...base(), roasting: true, elapsed: 40, replayOnCharge: true });
        expect(hook.get().replay.active).toBe(false);

        await hook.rerender({ ...base(), roasting: false, replayOnCharge: true });
        await hook.rerender({ ...base(), roasting: true, replayOnCharge: true });
        expect(hook.get().replay.active).toBe(true);
        await hook.unmount();
    });

    it('replays the reference fan and drum writes beside the heat steps and locks those sliders', async () => {
        getStatus.mockResolvedValue(giesenStatus);
        const input = {
            ...base(),
            replayReferenceEvents: [
                { id: 'c1', type: 'Control', time_sec: 10, applied_control: { fan: 120 } },
                { id: 'c2', type: 'Control', time_sec: 20, applied_control: { drum: 45, heater: 60 } },
            ],
        };
        const hook = await renderComposition(input);
        expect(hook.get().controlReplay.roles).toEqual(['fan', 'drum']);
        await act(async () => {
            hook.get().replay.toggle();
        });
        await hook.rerender({ ...input, elapsed: 31 });
        const sent = setControl.mock.calls.map(([cmd]) => cmd);
        expect(sent).toContainEqual({ heater: 60 });
        expect(sent.some((cmd) => cmd.fan === 120)).toBe(true);
        expect(sent.some((cmd) => cmd.drum === 45)).toBe(true);
        expect(hook.get().replayLockedRoles).toEqual(['heater', 'fan', 'drum']);

        act(() => {
            hook.get().changeManual('fan', 150);
        });
        expect(hook.get().replay.active).toBe(false);
        expect(hook.get().replay.stopReason).toBe('manual');
        await hook.unmount();
    });

    it('replays heat only when the reference machine is unknown, even with fan and drum values in range', async () => {
        getStatus.mockResolvedValue(giesenStatus);
        const input = {
            ...base(),
            replayMachineConfirmed: false,
            replayReferenceEvents: [
                { id: 'c1', type: 'Control', time_sec: 10, applied_control: { fan: 120 } },
                { id: 'c2', type: 'Control', time_sec: 20, applied_control: { drum: 45, heater: 60 } },
            ],
        };
        const hook = await renderComposition(input);
        await act(async () => {
            hook.get().replay.toggle();
        });
        await hook.rerender({ ...input, elapsed: 31 });
        const sent = setControl.mock.calls.map(([cmd]) => cmd);
        expect(sent).toContainEqual({ heater: 60 });
        expect(sent.some((cmd) => cmd.fan != null || cmd.drum != null)).toBe(false);
        expect(hook.get().replayLockedRoles).toEqual(['heater']);
        await hook.unmount();
    });

    it('stops Replay when a drum step is not acknowledged and leaves another machine’s units out', async () => {
        getStatus.mockResolvedValue(giesenStatus);
        setControl.mockImplementation(async (cmd) => {
            if (cmd.drum != null) throw new Error('drum write failed');
            return applyControl(cmd);
        });
        const input = {
            ...base(),
            replayReferenceEvents: [
                // 900 Pa is outside this machine's airflow range: the fan is not replayed.
                { id: 'c1', type: 'Control', time_sec: 10, applied_control: { fan: 900 } },
                { id: 'c2', type: 'Control', time_sec: 20, applied_control: { drum: 45 } },
            ],
        };
        const hook = await renderComposition(input);
        expect(hook.get().controlReplay.roles).toEqual(['drum']);
        await act(async () => {
            hook.get().replay.toggle();
        });
        await hook.rerender({ ...input, elapsed: 31 });
        await act(async () => {});
        expect(hook.get().replay.active).toBe(false);
        expect(hook.get().replay.stopReason).toBe('controlWriteFailed');
        expect(setControl.mock.calls.filter(([cmd]) => cmd.drum != null)).toHaveLength(1);
        await hook.unmount();
    });

    it('manual heater edit after Replay OFF does not write a safe-off zero', async () => {
        const hook = await renderComposition(base());
        await act(async () => {
            hook.get().replay.toggle();
        });
        act(() => {
            hook.get().changeManual('heater', 25);
        });
        expect(hook.get().replay.active).toBe(false);
        expect(hook.get().replay.stopReason).toBe('manual');
        expect(setControl.mock.calls.some(([cmd]) => cmd.heater === 0)).toBe(false);
        await hook.unmount();
    });

    it('disconnect stops Replay without a follow-up heater write', async () => {
        const hook = await renderComposition(base());
        await act(async () => {
            hook.get().replay.toggle();
        });
        const callsBefore = setControl.mock.calls.length;
        await hook.rerender({ ...base(), sidecarConnected: false });
        expect(hook.get().replay.active).toBe(false);
        expect(hook.get().replay.stopReason).toBe('disconnected');
        expect(setControl.mock.calls.length).toBe(callsBefore);
        await hook.unmount();
    });

    it('preserves an unverified step after a sidecar readback failure without sending the next step', async () => {
        setControl.mockRejectedValueOnce(new Error('S7 setting readback mismatch'));
        const input: MachineControlCompositionInput = {
            ...base(),
            elapsed: 0,
            replayHeaterEvents: [
                { t: 0, bt: 180, heater: 0, trigger: 'time' },
                { t: 1, bt: 180, heater: 25, trigger: 'time' },
            ],
        };
        const hook = await renderComposition(input);
        await act(async () => hook.get().replay.toggle());
        expect(setControl).toHaveBeenCalledExactlyOnceWith({ heater: 0 });
        expect(hook.get().replay.active).toBe(false);
        expect(hook.get().replay.stopReason).toBe('writeFailed');
        expect(hook.get().replay.firedCount).toBe(0);
        await hook.rerender({ ...input, elapsed: 1 });
        expect(setControl).toHaveBeenCalledTimes(1);
        await hook.unmount();
    });

    it('automatically retries a failed Replay delivery with the original connection epoch', async () => {
        getStatus.mockResolvedValue({ ...writableHeaterStatus, connection_epoch: 7 });
        setControl.mockRejectedValueOnce(new Error('readback response lost'));
        const hook = await renderComposition({
            ...base(),
            elapsed: 0,
            replayHeaterEvents: [{ t: 0, bt: 180, heater: 0, trigger: 'time' }],
        });
        await act(async () => hook.get().replay.toggle());
        expect(hook.get().replay.active).toBe(true);
        expect(hook.get().replay.firedCount).toBe(0);
        expect(setControl).toHaveBeenCalledTimes(1);
        await act(async () => vi.advanceTimersByTimeAsync(500));
        expect(setControl).toHaveBeenLastCalledWith({ heater: 0 }, { connectionEpoch: 7 });
        expect(hook.get().replay.active).toBe(true);
        expect(hook.get().replay.firedCount).toBe(1);
        expect(hook.get().replay.stopReason).toBeNull();
        await hook.unmount();
    });

    it('retries a BBP manual slider write and records the user command once', async () => {
        getStatus.mockResolvedValue(verifiedHeaterStatus);
        setControl.mockRejectedValueOnce(new Error('readback mismatch'));
        const onHeaterCommitted = vi.fn();
        const hook = await renderComposition({ ...base(), roasting: false, onHeaterCommitted });
        await act(async () => {
            hook.get().changeManual('heater', 50);
            hook.get().commitManual();
        });
        expect(setControl).toHaveBeenCalledExactlyOnceWith({ heater: 50 });
        await act(async () => vi.advanceTimersByTimeAsync(500));
        expect(setControl.mock.calls).toEqual([[{ heater: 50 }], [{ heater: 50 }, { connectionEpoch: 7 }]]);
        expect(onHeaterCommitted).toHaveBeenCalledExactlyOnceWith(50, '%');
        expect(hook.get().machine.desired.heater).toBe(50);
        expect(logger.capture).not.toHaveBeenCalled();
        await hook.unmount();
    });

    it('enables airflow retries from status', async () => {
        const role = 'fan';
        getStatus.mockResolvedValue(giesenStatus);
        setControl.mockRejectedValueOnce(new Error('write lost'));
        const hook = await renderComposition(base());
        const target = 120;
        await act(async () => {
            hook.get().changeManual(role, target);
            hook.get().commitManual();
        });
        await act(async () => vi.advanceTimersByTimeAsync(500));
        expect(setControl.mock.calls).toEqual([[{ [role]: target }], [{ [role]: target }, { connectionEpoch: 7 }]]);
        expect(hook.get().machine.desired[role]).toBe(target);
        expect(logger.capture).not.toHaveBeenCalled();
        await hook.unmount();
    });

    it('does not resend an acknowledged drum command while feedback takes seconds to rise', async () => {
        getStatus.mockResolvedValue(giesenStatus);
        const input = { ...base(), liveData: { heater: 40, fan: 110, drum: 40 } };
        const hook = await renderComposition(input);
        await act(async () => {
            hook.get().changeManual('drum', 50);
            hook.get().commitManual();
        });
        for (const drum of [41, 43, 45, 48, 50]) {
            await act(async () => vi.advanceTimersByTimeAsync(1000));
            await hook.rerender({ ...input, liveData: { ...input.liveData, drum } });
        }
        expect(setControl).toHaveBeenCalledExactlyOnceWith({ drum: 50 });
        expect(logger.capture).not.toHaveBeenCalled();
        await hook.unmount();
    });

    it('reports a failed drum write once without automatically resending it', async () => {
        getStatus.mockResolvedValue(giesenStatus);
        setControl.mockRejectedValue(new Error('drum write failed'));
        const hook = await renderComposition(base());
        await act(async () => {
            hook.get().changeManual('drum', 50);
            hook.get().commitManual();
        });
        await act(async () => vi.advanceTimersByTimeAsync(5000));
        expect(setControl).toHaveBeenCalledExactlyOnceWith({ drum: 50 });
        expect(logger.capture).toHaveBeenCalledTimes(1);
        await hook.unmount();
    });

    it('cancels airflow retries immediately when reconnecting starts', async () => {
        const role = 'fan';
        getStatus.mockResolvedValue(giesenStatus);
        setControl.mockRejectedValueOnce(new Error('write lost'));
        const hook = await renderComposition(base());
        const target = 120;
        await act(async () => {
            hook.get().changeManual(role, target);
            hook.get().commitManual();
        });
        await hook.rerender({ ...base(), reconnecting: true });
        await act(async () => vi.advanceTimersByTimeAsync(2000));
        expect(setControl).toHaveBeenCalledExactlyOnceWith({ [role]: target });
        await hook.unmount();
    });

    it('keeps a new slider draft after an old retry returns late', async () => {
        getStatus.mockResolvedValue(verifiedHeaterStatus);
        let finish!: (response: Awaited<ReturnType<typeof sidecar.setControl>>) => void;
        setControl.mockRejectedValueOnce(new Error('readback mismatch')).mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                }),
        );
        const onApplied = vi.fn();
        const hook = await renderComposition({ ...base(), roasting: false, onApplied });
        await act(async () => {
            hook.get().changeManual('heater', 50);
            hook.get().commitManual();
        });
        await act(async () => vi.advanceTimersByTimeAsync(500));
        await act(async () => hook.get().changeManual('heater', 60));
        await act(async () => finish({ ok: true, applied: { heater: 50 } }));
        expect(hook.get().machine.desired.heater).toBe(60);
        expect(onApplied).not.toHaveBeenCalled();
        expect(setControl).toHaveBeenCalledTimes(2);
        await act(async () => hook.get().commitManual());
        expect(setControl).toHaveBeenLastCalledWith({ heater: 60 });
        expect(onApplied).toHaveBeenCalledExactlyOnceWith({ heater: 60 });
        await hook.unmount();
    });

    it.each(['new_input', 'drop', 'reconnecting', 'disconnect', 'replay', 'unmount'] as const)(
        'cancels a manual retry when %s takes ownership',
        async (boundary) => {
            getStatus.mockResolvedValue(verifiedHeaterStatus);
            setControl.mockRejectedValueOnce(new Error('readback mismatch'));
            const input = { ...base(), elapsed: 0 };
            const hook = await renderComposition(input);
            await act(async () => {
                hook.get().changeManual('heater', 50);
                hook.get().commitManual();
            });
            if (boundary === 'new_input') await act(async () => hook.get().changeManual('heater', 60));
            if (boundary === 'drop') await hook.rerender({ ...input, roastFinished: true });
            if (boundary === 'reconnecting') await hook.rerender({ ...input, reconnecting: true });
            if (boundary === 'disconnect') await hook.rerender({ ...input, sidecarConnected: false });
            if (boundary === 'replay') await act(async () => hook.get().replay.toggle());
            if (boundary === 'unmount') await hook.unmount();
            await act(async () => vi.advanceTimersByTimeAsync(2000));
            expect(setControl.mock.calls.filter(([command]) => command.heater === 50)).toHaveLength(1);
            if (boundary !== 'unmount') await hook.unmount();
        },
    );

    it('does not blindly retry manual writes without readback support', async () => {
        getStatus.mockResolvedValue({ ...writableHeaterStatus, connection_epoch: 7 });
        setControl.mockRejectedValue(new Error('write failed'));
        const hook = await renderComposition({ ...base(), roasting: false });
        await act(async () => {
            hook.get().changeManual('heater', 50);
            hook.get().commitManual();
        });
        await act(async () => vi.advanceTimersByTimeAsync(2000));
        expect(setControl).toHaveBeenCalledExactlyOnceWith({ heater: 50 });
        await hook.unmount();
    });

    it('cancels the old manual retry when status reports a new connection epoch', async () => {
        getStatus.mockResolvedValue(verifiedHeaterStatus);
        const hook = await renderComposition({ ...base(), roasting: false });
        await act(async () => vi.advanceTimersByTimeAsync(900));
        setControl.mockRejectedValueOnce(new Error('readback mismatch'));
        await act(async () => {
            hook.get().changeManual('heater', 50);
            hook.get().commitManual();
        });
        getStatus.mockResolvedValue({ ...verifiedHeaterStatus, connection_epoch: 8 });
        await act(async () => vi.advanceTimersByTimeAsync(100));
        expect(hook.get().machine.connectionStatus?.connection_epoch).toBe(8);
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        expect(setControl).toHaveBeenCalledExactlyOnceWith({ heater: 50 });
        await hook.unmount();
    });

    it('stops only after the bounded retry budget is exhausted', async () => {
        getStatus.mockResolvedValue({ ...writableHeaterStatus, connection_epoch: 7 });
        setControl.mockRejectedValue(new Error('PLC unavailable'));
        const hook = await renderComposition({
            ...base(),
            elapsed: 0,
            replayHeaterEvents: [{ t: 0, bt: 180, heater: 0, trigger: 'time' }],
        });
        await act(async () => hook.get().replay.toggle());
        await act(async () => vi.advanceTimersByTimeAsync(1000));
        expect(setControl.mock.calls).toEqual([
            [{ heater: 0 }],
            [{ heater: 0 }, { connectionEpoch: 7 }],
            [{ heater: 0 }, { connectionEpoch: 7 }],
        ]);
        expect(hook.get().replay.active).toBe(false);
        expect(hook.get().replay.stopReason).toBe('writeFailed');
        expect(hook.get().replay.firedCount).toBe(0);
        await hook.unmount();
    });

    it('cancels scheduled retries before a manual heater commit', async () => {
        getStatus.mockResolvedValue({ ...writableHeaterStatus, connection_epoch: 7 });
        setControl.mockRejectedValueOnce(new Error('PLC write failed'));
        const hook = await renderComposition({ ...base(), elapsed: 0 });
        await act(async () => hook.get().replay.toggle());
        await act(async () => {
            hook.get().changeManual('heater', 30);
            hook.get().commitManual();
        });
        await act(async () => vi.advanceTimersByTimeAsync(2000));
        expect(setControl.mock.calls).toEqual([[{ heater: 60 }], [{ heater: 30 }]]);
        expect(hook.get().replay.stopReason).toBe('manual');
        expect(hook.get().replay.firedCount).toBe(0);
        await hook.unmount();
    });

    it('reports acknowledged gas-off with nonzero feedback while Replay stays on and sends no extra commands', async () => {
        getStatus.mockResolvedValue({ ...writableHeaterStatus, capabilities: ['heater'] });
        const input: MachineControlCompositionInput = {
            ...base(),
            elapsed: 0,
            replayHeaterEvents: [{ t: 0, bt: 180, heater: 0, trigger: 'time' }],
            diagnostics: {
                sessionId: 'batch-1',
                receivedAtMs: Date.now(),
                sample: { heater: 19, timestamp: 100, sensor_clock: 'clock-1' },
            },
        };
        const hook = await renderComposition(input);
        await act(async () => hook.get().replay.toggle());
        expect(setControl).toHaveBeenCalledExactlyOnceWith({ heater: 0 });
        for (let second = 1; second <= 5; second++) {
            await act(async () => vi.advanceTimersByTimeAsync(1000));
            await hook.rerender({
                ...input,
                elapsed: second,
                diagnostics: {
                    sessionId: 'batch-1',
                    receivedAtMs: Date.now(),
                    sample: { heater: 19, timestamp: 100 + second, sensor_clock: 'clock-1' },
                },
            });
        }
        expect(logger.capture).toHaveBeenCalledExactlyOnceWith(
            expect.any(Error),
            expect.objectContaining({
                extra: expect.objectContaining({ sessionId: 'batch-1', origins: ['replay'], requested: 0, applied: 0 }),
            }),
        );
        expect(hook.get().replay.active).toBe(true);
        expect(hook.get().replay.stopReason).toBeNull();
        expect(setControl).toHaveBeenCalledTimes(1);
        await hook.unmount();
    });

    it('clears an outstanding zero diagnostic when the composition unmounts', async () => {
        getStatus.mockResolvedValue({ ...writableHeaterStatus, capabilities: ['heater'] });
        const hook = await renderComposition({
            ...base(),
            diagnostics: { sessionId: 'batch-1', receivedAtMs: Date.now(), sample: { heater: 19, timestamp: 100 } },
        });
        await act(async () => {
            hook.get().changeManual('heater', 0);
            hook.get().commitManual();
        });
        await hook.unmount();
        await act(async () => vi.advanceTimersByTimeAsync(10000));
        expect(logger.capture).not.toHaveBeenCalled();
    });

    it('an interrupted roast holds the preheat reheat until the next Charge', async () => {
        getStatus.mockResolvedValue(verifiedHeaterStatus);
        const crossReheatBt = async (interruptedRoast: boolean) => {
            const input: MachineControlCompositionInput = {
                ...base(),
                roasting: false,
                preheating: true,
                elapsed: 0,
                replayPoints: null,
                interruptedRoast,
                reheat: { enabled: true, heater: 70, targetBt: 200 },
                pollIntervalMs: 1000,
            };
            const at = (sec: number, liveBt: number) => ({
                ...input,
                liveBt,
                lastValidReceivedAtMs: sec * 1000,
                lastValidDeviceTimestamp: sec,
                nowMs: sec * 1000,
            });
            const hook = await renderComposition(at(1, 190));
            await hook.rerender(at(2, 195));
            await hook.rerender(at(3, 201));
            return hook;
        };

        const held = await crossReheatBt(true);
        expect(setControl).not.toHaveBeenCalled();
        expect(held.get().reheat.status).toBeNull();
        await held.unmount();

        const free = await crossReheatBt(false);
        expect(setControl).toHaveBeenCalledExactlyOnceWith({ heater: 70 });
        await free.unmount();
    });
});
