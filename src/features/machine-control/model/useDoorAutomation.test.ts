// @vitest-environment jsdom

import { SidecarHttpError } from '@shared/lib/sidecar';
import type { DoorProbeResult } from '@shared/types/sidecar';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { actualTurningPoint, type ReplayPoint } from '../lib/replay';
import { appendReplayDischargeAudit, reportReplayDischargeAuditFailure } from '../lib/replayDischargeAudit';

vi.mock('../lib/replayDischargeAudit', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../lib/replayDischargeAudit')>()),
    appendReplayDischargeAudit: vi.fn(async () => {}),
    reportReplayDischargeAuditFailure: vi.fn(),
}));

import { useDoorAutomation } from './useDoorAutomation';
import { type ReplayControlInputs, useReplayControl } from './useReplayControl';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type DoorInputs = Parameters<typeof useDoorAutomation>[0];
/** What the composition feeds the two hooks, flattened. Unset door inputs take the "no door" defaults. */
type Inputs = ReplayControlInputs &
    Omit<Partial<DoorInputs>, 'afterTurningPoint' | 'dischargeAssist'> &
    Pick<DoorInputs, 'dischargeAssist'>;

const NO_DOORS = {
    hopperOpenAllowed: false,
    fillTargetBt: null,
    dischargeTargetBt: null,
    dischargeOpenSupported: false,
    roaster: null,
};

// TP: t=60/bt=95. 이벤트: t=0 h=80(시간), t=120 bt=110 h=60(BT), t=300 bt=155 h=40(BT)
const POINTS: ReplayPoint[] = [
    { t: 0, bt: 180, heaterSet: 80 },
    { t: 60, bt: 95, heaterSet: 80 },
    { t: 120, bt: 110, heaterSet: 60 },
    { t: 300, bt: 155, heaterSet: 40 },
    { t: 600, bt: 205, heaterSet: 40 },
];

const BASE: Omit<Inputs, 'writeHeater' | 'cancelUnsentHeater'> = {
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
    dischargeAssist: { enabled: true, closeEnabled: true, closeSec: 10, leadC: 1 },
};

/** repo 표준 패턴 — 실제 훅을 렌더해 반환값을 노출한다 */
const renderDoors = async (initial: Partial<Inputs> = {}) => {
    const writeHeater = vi.fn(async (value: number): Promise<number | null> => value);
    const cancelUnsentHeater = vi.fn();
    const root = createRoot(document.createElement('div'));
    let latest!: ReturnType<typeof useReplayControl> & ReturnType<typeof useDoorAutomation>;
    // The doors beside Replay, wired as `useMachineControlComposition` wires them: the doors first, then
    // Replay with the discharge signal. Many door rules are about what Replay still does around them.
    const Probe = ({ inputs }: { inputs: Partial<Inputs> }) => {
        const all: Inputs = { ...BASE, writeHeater, cancelUnsentHeater, ...inputs };
        const doors = useDoorAutomation({
            ...NO_DOORS,
            ...all,
            afterTurningPoint: actualTurningPoint(all.confirmedTurningPoint),
        });
        const replay = useReplayControl({
            ...all,
            dischargeWriting: doors.dischargeWriting,
            dischargeSending: doors.dischargeSending,
        });
        latest = { ...replay, ...doors };
        return null;
    };
    const render = (inputs: Partial<Inputs>) => act(async () => root.render(createElement(Probe, { inputs })));
    // 실기에서는 elapsed가 1초씩 흐른다 — 테스트가 0→130으로 건너뛰면 #313 타이밍 갭으로
    // 오중지되므로, 직전 입력 그대로 SAMPLE_GAP 이내 간격의 중간 틱을 채워 시간을 흘린다.
    let last: Partial<Inputs> = initial;
    const rerender = async (inputs: Partial<Inputs>) => {
        const from = last.elapsed ?? BASE.elapsed;
        const to = inputs.elapsed ?? from;
        if (inputs.roasting == null || inputs.roasting === (last.roasting ?? BASE.roasting)) {
            for (let e = from + 5; e < to; e += 5) await render({ ...last, elapsed: e });
        }
        last = inputs;
        await render(inputs);
    };
    /** 중간 틱 없이 한 번에 점프 — webview 스로틀 복귀를 흉내낸다 (#313) */
    const jump = (inputs: Partial<Inputs>) => {
        last = inputs;
        return render(inputs);
    };
    await render(initial);
    return {
        get: () => latest,
        rerender,
        jump,
        writeHeater,
        cancelUnsentHeater,
        unmount: () => act(() => root.unmount()),
    };
};

const doorResponse = (wrote: number | null = 5): DoorProbeResult => ({
    action: 'discharge_open',
    wrote,
    command_before: null,
    command_after: null,
    command_held: null,
    discharge_open_before: null,
    discharge_open_after: null,
});

describe('BT discharge replay', () => {
    beforeEach(() => {
        vi.mocked(appendReplayDischargeAudit).mockReset().mockResolvedValue();
        vi.mocked(reportReplayDischargeAuditFailure).mockClear();
    });
    const plan = [{ t: 0, bt: 180, heater: 80, trigger: 'time' }];
    const inputs = (sessionId: string, writeDischargeOpen = vi.fn(async () => doorResponse())): Partial<Inputs> => ({
        sessionId,
        auditOwnerId: '10000000-0000-4000-8000-000000000001',
        auditActorId: '10000000-0000-4000-8000-000000000002',
        connectionEpoch: 7,
        dischargeOpenSupported: true,
        dischargeTargetBt: 205,
        writeDischargeOpen,
        profileHeaterEvents: plan,
        liveBt: 205,
        elapsed: 300,
        confirmedTurningPoint: {},
        lastValidReceivedAtMs: 10_000,
        lastValidDeviceTimestamp: 10,
        nowMs: 10_000,
        pollIntervalMs: 500,
    });
    const sample = (options: Partial<Inputs>, receivedAtMs: number, over: Partial<Inputs> = {}): Partial<Inputs> => ({
        ...options,
        elapsed: 300 + (receivedAtMs - 10_000) / 1_000,
        lastValidReceivedAtMs: receivedAtMs,
        lastValidDeviceTimestamp: receivedAtMs / 1_000,
        nowMs: receivedAtMs,
        ...over,
    });
    /** The session was followed since Charge: its sidecar read clock started `elapsed` seconds back. */
    const followSinceCharge = async (initial: Partial<Inputs>) => {
        const sinceCharge = initial.elapsed ?? 0;
        const atCharge = (ms: number | null | undefined) => (ms == null ? ms : ms - sinceCharge * 1_000);
        const atChargeInputs = {
            ...initial,
            elapsed: 0,
            lastValidDeviceTimestamp:
                initial.lastValidDeviceTimestamp == null
                    ? initial.lastValidDeviceTimestamp
                    : initial.lastValidDeviceTimestamp - sinceCharge,
            lastValidReceivedAtMs: atCharge(initial.lastValidReceivedAtMs),
            nowMs: atCharge(initial.nowMs),
        };
        // The reading already held at Charge predates it; the read clock starts on the next one.
        const charge = await renderDoors({
            ...atChargeInputs,
            lastValidDeviceTimestamp:
                atChargeInputs.lastValidDeviceTimestamp == null
                    ? atChargeInputs.lastValidDeviceTimestamp
                    : atChargeInputs.lastValidDeviceTimestamp - 1,
        });
        await charge.rerender(atChargeInputs);
        await charge.unmount();
    };
    const renderRoast = async (initial: Partial<Inputs>) => {
        await followSinceCharge(initial);
        return renderDoors(initial);
    };
    const confirm = async (h: Awaited<ReturnType<typeof renderDoors>>, options: Partial<Inputs>) => {
        await h.rerender(sample(options, 10_500));
        await h.rerender(sample(options, 11_000));
    };

    it('persists the intended condition and qualifying raw observations before sending, then the delivery response', async () => {
        let finishIntent!: () => void;
        vi.mocked(appendReplayDischargeAudit).mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    finishIntent = resolve;
                }),
        );
        const options = { ...inputs('door-audit-payload'), roaster: 'virtual' };
        const h = await renderRoast(options);
        await h.rerender(sample(options, 10_500, { liveBt: 206 }));
        await h.rerender(sample(options, 11_000, { liveBt: 207 }));
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        expect(appendReplayDischargeAudit).toHaveBeenCalledOnce();
        const intent = vi.mocked(appendReplayDischargeAudit).mock.calls[0][0];
        expect(intent).toMatchObject({
            kind: 'intent',
            schemaVersion: 2,
            ownerId: options.auditOwnerId,
            actorId: options.auditActorId,
            sessionId: 'door-audit-payload',
            connectionEpoch: 7,
            roaster: 'virtual',
            temperatureUnit: 'celsius',
            afterTurningPoint: true,
            stepIndex: 0,
            requested: { action: 'discharge_open', command: 5, targetBt: 205, t: 0, trigger: 'bt' },
            plan: null,
            policy: { requiredDwellMs: 1000, pollIntervalMs: 500, maxObservationGapMs: 750 },
            observation: {
                rawBt: 207,
                elapsed: 301,
                deviceTimestamp: 11,
                receivedAtMs: 11_000,
                ageMs: 0,
                quality: 'valid',
            },
            dwell: {
                count: 3,
                minRawBt: 205,
                maxRawBt: 207,
                firstDeviceTimestamp: 10,
                lastDeviceTimestamp: 11,
                firstReceivedAtMs: 10_000,
                lastReceivedAtMs: 11_000,
                maxDeviceGapMs: 500,
                maxReceiptGapMs: 500,
                samples: [{ rawBt: 205 }, { rawBt: 206 }, { rawBt: 207 }],
            },
            physicalDoorState: 'unknown',
        });
        await act(async () => finishIntent());
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        expect(appendReplayDischargeAudit).toHaveBeenLastCalledWith(
            expect.objectContaining({
                kind: 'result',
                commandId: intent.commandId,
                ownerId: intent.ownerId,
                actorId: intent.actorId,
                sessionId: intent.sessionId,
                outcome: 'sent',
                response: doorResponse(),
                dispatchObservation: expect.objectContaining({ rawBt: 207 }),
                physicalDoorState: 'unknown',
            }),
        );
        h.unmount();
    });

    it('cancels a disk-pending discharge on identity change and preserves the original identity in its result', async () => {
        let finishIntent!: () => void;
        vi.mocked(appendReplayDischargeAudit).mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    finishIntent = resolve;
                }),
        );
        const options = inputs('door-audit-account-switch');
        const h = await renderRoast(options);
        await confirm(h, options);
        const intent = vi.mocked(appendReplayDischargeAudit).mock.calls[0][0];
        await h.rerender(sample(options, 11_500, { auditActorId: '10000000-0000-4000-8000-000000000099' }));
        await act(async () => finishIntent());
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        expect(appendReplayDischargeAudit).toHaveBeenLastCalledWith(
            expect.objectContaining({
                kind: 'result',
                ownerId: intent.ownerId,
                actorId: intent.actorId,
                sessionId: intent.sessionId,
                outcome: 'cancelled_before_dispatch',
            }),
        );
        h.unmount();
    });

    it('blocks physical dispatch after an audit failure and never retries, including remount', async () => {
        const error = new Error('disk unavailable');
        vi.mocked(appendReplayDischargeAudit).mockRejectedValueOnce(error);
        const options = inputs('door-audit-failure');
        const h = await renderRoast(options);
        await confirm(h, options);
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        expect(reportReplayDischargeAuditFailure).toHaveBeenCalledExactlyOnceWith(error);
        expect(h.get().deliveryAttempt).toBe(0);
        expect(h.get().dischargeStatus).toBe('failed');
        await h.rerender(sample(options, 11_500, { dischargeTargetBt: null }));
        await h.rerender(sample(options, 12_000));
        await h.rerender(sample(options, 12_500));
        await h.rerender(sample(options, 13_000));
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        h.unmount();
        const remounted = await renderDoors(options);
        await confirm(remounted, options);
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        expect(appendReplayDischargeAudit).toHaveBeenCalledOnce();
        remounted.unmount();
    });

    it.each(['switch off', 'quality', 'below_threshold', 'connection', 'pid', 'unmount', 'stalled_clock'] as const)(
        'records cancellation without sending if intent persistence waits across %s',
        async (boundary) => {
            let finishIntent!: () => void;
            vi.mocked(appendReplayDischargeAudit).mockImplementationOnce(
                () =>
                    new Promise<void>((resolve) => {
                        finishIntent = resolve;
                    }),
            );
            const options = inputs(`door-audit-wait-${boundary}`);
            const h = await renderRoast(options);
            await confirm(h, options);
            expect(options.writeDischargeOpen).not.toHaveBeenCalled();
            let clock: ReturnType<typeof vi.spyOn> | undefined;
            if (boundary === 'switch off') await h.rerender(sample(options, 11_250, { dischargeTargetBt: null }));
            if (boundary === 'quality') await h.rerender(sample(options, 11_250, { observationQuality: 'spike' }));
            if (boundary === 'below_threshold') {
                await h.rerender(sample(options, 11_250, { liveBt: 200 }));
                await h.rerender(sample(options, 11_500));
                await h.rerender(sample(options, 12_000));
                await h.rerender(sample(options, 12_500));
            }
            if (boundary === 'connection') await h.rerender(sample(options, 11_250, { connectionEpoch: 8 }));
            if (boundary === 'pid') await h.rerender(sample(options, 11_250, { pidEngaged: true }));
            if (boundary === 'unmount') h.unmount();
            if (boundary === 'stalled_clock')
                clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 1_000);
            await act(async () => finishIntent());
            clock?.mockRestore();
            expect(options.writeDischargeOpen).not.toHaveBeenCalled();
            expect(appendReplayDischargeAudit).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    kind: 'result',
                    outcome: 'cancelled_before_dispatch',
                    dispatchedAtMs: null,
                    response: null,
                }),
            );
            if (boundary !== 'unmount') h.unmount();
        },
    );

    it('revalidates and records a newer valid observation received while intent persistence waits', async () => {
        let finishIntent!: () => void;
        vi.mocked(appendReplayDischargeAudit).mockImplementationOnce(
            () =>
                new Promise<void>((resolve) => {
                    finishIntent = resolve;
                }),
        );
        const options = inputs('door-audit-new-observation');
        const h = await renderRoast(options);
        await confirm(h, options);
        await h.rerender(sample(options, 11_500, { liveBt: 208 }));
        await act(async () => finishIntent());
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        expect(appendReplayDischargeAudit).toHaveBeenLastCalledWith(
            expect.objectContaining({
                kind: 'result',
                outcome: 'sent',
                dispatchObservation: expect.objectContaining({ rawBt: 208, receivedAtMs: 11_500 }),
            }),
        );
        h.unmount();
    });

    it.each(['refused', 'timeout', 'abort'] as const)(
        'retains the terminal %s outcome after unmount',
        async (failure) => {
            let reject!: (reason: unknown) => void;
            const writeDischargeOpen = vi.fn(
                () =>
                    new Promise<DoorProbeResult>((_resolve, fail) => {
                        reject = fail;
                    }),
            );
            const options = { ...inputs(`door-audit-result-${failure}`), writeDischargeOpen };
            const h = await renderRoast(options);
            await confirm(h, options);
            h.unmount();
            const error =
                failure === 'abort'
                    ? new DOMException('secret text', 'AbortError')
                    : new SidecarHttpError('/private-path', failure === 'refused' ? 409 : 'timeout', 'secret text');
            await act(async () => reject(error));
            expect(appendReplayDischargeAudit).toHaveBeenLastCalledWith(
                expect.objectContaining({
                    kind: 'result',
                    outcome: 'unconfirmed',
                    aborted: true,
                    error:
                        failure === 'abort'
                            ? { kind: 'abort' }
                            : { kind: 'sidecar', status: failure === 'refused' ? 409 : 'timeout' },
                }),
            );
            expect(JSON.stringify(vi.mocked(appendReplayDischargeAudit).mock.calls)).not.toContain('secret text');
            expect(JSON.stringify(vi.mocked(appendReplayDischargeAudit).mock.calls)).not.toContain('private-path');
            expect(writeDischargeOpen).toHaveBeenCalledOnce();
        },
    );

    it('isolates a result-persistence failure from physical delivery and cleanup', async () => {
        vi.mocked(appendReplayDischargeAudit)
            .mockResolvedValueOnce()
            .mockRejectedValueOnce(new Error('result IO failed'));
        const options = inputs('door-audit-result-persistence');
        const h = await renderRoast(options);
        await confirm(h, options);
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        expect(h.get().deliveryAttempt).toBe(0);
        expect(reportReplayDischargeAuditFailure).toHaveBeenCalledOnce();
        await h.rerender(sample(options, 11_500));
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        h.unmount();
    });

    it('never opens within three minutes of Charge, then confirms afresh after the floor', async () => {
        const options = inputs('door-floor');
        const h = await renderRoast({ ...options, elapsed: 178.5 });
        await h.rerender(sample(options, 10_500, { elapsed: 179 }));
        await h.rerender(sample(options, 11_000, { elapsed: 179.5 }));
        await h.rerender(sample(options, 11_500, { elapsed: 180 }));
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        await h.rerender(sample(options, 12_000, { elapsed: 180.5 }));
        await h.rerender(sample(options, 12_500, { elapsed: 181 }));
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        h.unmount();
    });

    it('a host clock set forward cannot pass the three-minute floor before the sidecar read clock does', async () => {
        const options = inputs('door-host-jump');
        const at = (device: number, hostMs: number) => ({
            ...options,
            elapsed: hostMs / 1_000,
            lastValidDeviceTimestamp: device,
            lastValidReceivedAtMs: hostMs,
            nowMs: hostMs,
        });
        const h = await renderDoors(at(0.5, 500));
        await h.rerender(at(1, 1_000));
        // The host clock leaps ten minutes; the read clock keeps its 0.5 s polling.
        for (let i = 1; i <= 6; i++) await h.jump(at(1 + i * 0.5, 600_000 + i * 500));
        expect(h.get().dischargeStatus).toBe('floor');
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        for (const [device, hostMs] of [
            [180.5, 700_000],
            [181, 700_500],
            [181.5, 701_000],
        ])
            await h.jump(at(device, hostMs));
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        await h.jump(at(182, 701_500));
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        h.unmount();
    });

    it('rejects a single spike and two brief highs separated by a below-target reading', async () => {
        const options = inputs('door-short-highs');
        const h = await renderRoast({ ...options, liveBt: 200 });
        await h.rerender(sample(options, 10_500, { liveBt: 206 }));
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        await h.rerender(sample(options, 11_000, { liveBt: 200 }));
        await h.rerender(sample(options, 11_500, { liveBt: 206 }));
        await h.rerender(sample(options, 12_000, { liveBt: 206 }));
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        await h.rerender(sample(options, 12_500, { liveBt: 200 }));
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        h.unmount();
    });

    it.each([
        { pollIntervalMs: 500, arrivals: [10_500, 11_000] },
        { pollIntervalMs: 1_000, arrivals: [11_000] },
        { pollIntervalMs: 500, arrivals: [10_550, 11_100] },
        { pollIntervalMs: 1_000, arrivals: [11_200] },
    ])('opens once after continuous fresh observations at $pollIntervalMs ms, including jitter', async (timing) => {
        const options = {
            ...inputs(`door-continuous-${JSON.stringify(timing)}`),
            pollIntervalMs: timing.pollIntervalMs,
        };
        const h = await renderRoast(options);
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        for (const [index, arrival] of timing.arrivals.entries()) {
            await h.rerender(sample(options, arrival));
            expect(options.writeDischargeOpen).toHaveBeenCalledTimes(index === timing.arrivals.length - 1 ? 1 : 0);
        }
        await h.rerender(sample(options, 11_700));
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        h.unmount();
    });

    it('cannot open from wall time, elapsed ticks or repeated renders of one observation', async () => {
        const options = inputs('door-render-clock');
        const h = await renderRoast(options);
        await h.rerender({ ...options, nowMs: 10_500, elapsed: 300.5 });
        await h.rerender({ ...options, nowMs: 11_000, elapsed: 301 });
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        await h.rerender(sample(options, 11_000));
        await h.rerender(sample(options, 11_500));
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        await h.rerender(sample(options, 12_000));
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        h.unmount();
    });

    it.each([
        { liveBt: 204.9 },
        { liveBt: null },
        { liveBt: Number.NaN },
        { observationQuality: 'spike' as const },
        { observationQuality: 'null' as const },
        { observationQuality: 'stale' as const },
        { observationQuality: 'retransmit' as const },
        { observationQuality: 'poll_error' as const },
        { observationQuality: null },
        { reconnecting: true },
        { confirmedTurningPoint: null },
        { confirmedTurningPoint: { fallback: true } },
        { lastValidDeviceTimestamp: 10.5 },
        { lastValidDeviceTimestamp: 10.25 },
        { lastValidReceivedAtMs: 10_500 },
        { lastValidReceivedAtMs: null },
        { nowMs: 10_749 },
    ])('restarts confirmation after an invalid or interrupted observation %j', async (interruption) => {
        const options = inputs(`door-reset-${crypto.randomUUID()}`);
        const h = await renderRoast(options);
        await h.rerender(sample(options, 10_500));
        await h.rerender(sample(options, 10_750, interruption));
        await h.rerender(sample(options, 11_000));
        await h.rerender(sample(options, 11_500));
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        await h.rerender(sample(options, 12_000));
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        h.unmount();
    });

    it.each([500, 1_000])('restarts after a missed observation at %i ms polling', async (pollIntervalMs) => {
        const options = { ...inputs(`door-gap-${pollIntervalMs}`), pollIntervalMs };
        const h = await renderRoast(options);
        const afterGap = 10_000 + pollIntervalMs * 1.5 + 1;
        await h.rerender(sample(options, afterGap));
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        await h.rerender(sample(options, afterGap + pollIntervalMs));
        expect(options.writeDischargeOpen).toHaveBeenCalledTimes(pollIntervalMs === 1_000 ? 1 : 0);
        if (pollIntervalMs === 500) await h.rerender(sample(options, afterGap + 1_000));
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        h.unmount();
    });

    it.each(['switch off/on', 'pid', 'disconnect', 'threshold', 'session', 'connection', 'TP', 'Drop'] as const)(
        'cannot backdate confirmation with a cached observation after %s',
        async (boundary) => {
            let options = inputs(`door-boundary-${boundary}`);
            const h = await renderRoast(options);
            // No new sensor read: the ownership change arrives 700ms after the cached high reading.
            options = { ...options, nowMs: 10_700 };
            await h.rerender(options);
            if (boundary === 'switch off/on') await h.rerender({ ...options, dischargeTargetBt: null });
            if (boundary === 'pid') await h.rerender({ ...options, pidEngaged: true });
            if (boundary === 'disconnect') await h.rerender({ ...options, sidecarConnected: false });
            if (boundary === 'threshold') {
                options = { ...options, dischargeTargetBt: 204 };
                await h.rerender(options);
            }
            if (boundary === 'session') {
                options = { ...options, sessionId: 'door-boundary-new-session' };
                await followSinceCharge(options);
                await h.rerender(options);
            }
            if (boundary === 'connection') {
                options = { ...options, connectionEpoch: 8 };
                await h.rerender(options);
                // A replaced connection needs the switch turned off and on.
                await h.rerender({ ...options, dischargeTargetBt: null });
            }
            if (boundary === 'TP') await h.rerender({ ...options, confirmedTurningPoint: null });
            if (boundary === 'Drop') await h.rerender({ ...options, roastFinished: true });
            await h.rerender(options);
            await h.rerender(sample(options, 11_000));
            expect(options.writeDischargeOpen).not.toHaveBeenCalled();
            await h.rerender(sample(options, 11_500));
            expect(options.writeDischargeOpen).not.toHaveBeenCalled();
            await h.rerender(sample(options, 12_000));
            expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
            h.unmount();
        },
    );

    it.each(['Replay on', 'Replay off', 'manual stop', 'source change', 'plan removed'] as const)(
        'keeps the discharge dwell across a %s',
        async (change) => {
            const options = inputs(`door-independent-${change}`);
            const h = await renderRoast(options);
            if (change === 'Replay off') await act(async () => h.get().toggle());
            await h.rerender(sample(options, 10_500));
            if (change === 'Replay on' || change === 'Replay off') await act(async () => h.get().toggle());
            if (change === 'manual stop') await act(async () => h.get().stop('manual'));
            const over: Partial<Inputs> =
                change === 'source change'
                    ? { referenceDropTime: 600 }
                    : change === 'plan removed'
                      ? { profileHeaterEvents: null }
                      : {};
            await h.rerender(sample(options, 10_750, over));
            expect(options.writeDischargeOpen).not.toHaveBeenCalled();
            await h.rerender(sample(options, 11_000, over));
            expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
            h.unmount();
        },
    );

    it('does not wait on a pending heater acknowledgement, and the late acknowledgement sends nothing more', async () => {
        let resolve!: (value: number) => void;
        const writeHeater = vi.fn(
            () =>
                new Promise<number>((done) => {
                    resolve = done;
                }),
        );
        const options = { ...inputs('door-pending-heater'), writeHeater };
        const h = await renderRoast(options);
        await act(async () => h.get().toggle());
        expect(writeHeater).toHaveBeenCalledOnce();
        await confirm(h, options);
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        await act(async () => resolve(80));
        await h.rerender(sample(options, 11_500));
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        expect(writeHeater).toHaveBeenCalledOnce();
        h.unmount();
    });

    it('discards confirmation across a view remount', async () => {
        const options = inputs('door-remount-dwell');
        const h = await renderRoast(options);
        await h.rerender(sample(options, 10_500));
        h.unmount();
        const remounted = await renderDoors(sample(options, 11_000));
        await remounted.rerender(sample(options, 11_500));
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        await remounted.rerender(sample(options, 12_000));
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        remounted.unmount();
    });

    it('resets below-target confirmation while a heater request is pending', async () => {
        let resolve!: (value: number) => void;
        const writeHeater = vi.fn(
            () =>
                new Promise<number>((done) => {
                    resolve = done;
                }),
        );
        const options = { ...inputs('door-low-pending-heater'), writeHeater };
        const h = await renderRoast(options);
        await act(async () => h.get().toggle());
        await h.rerender(sample(options, 10_500));
        await h.rerender(sample(options, 10_750, { liveBt: 200 }));
        await h.rerender(sample(options, 11_000));
        await act(async () => resolve(80));
        await h.rerender(sample(options, 11_500));
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        await h.rerender(sample(options, 12_000));
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        h.unmount();
    });

    it.each([
        { lastValidReceivedAtMs: undefined },
        { lastValidDeviceTimestamp: undefined },
        { nowMs: undefined },
        { pollIntervalMs: undefined },
    ])('fails closed for physical discharge with missing timing %j while preserving heater replay', async (missing) => {
        const options = inputs(`door-missing-${Object.keys(missing).join()}`);
        const h = await renderRoast({ ...options, ...missing });
        await act(async () => h.get().toggle());
        await h.rerender(sample(options, 10_500, missing));
        await h.rerender(sample(options, 11_000, missing));
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        h.unmount();
    });

    describe('stirrer and cooler lead', () => {
        // The discharge row copies t=300 from nowhere near the real discharge (#1158):
        // these samples run from elapsed 400, with the BT still under the lead margin.
        const lead = (sessionId: string, over: Partial<Inputs> = {}) => ({
            ...inputs(sessionId),
            dischargeAssist: { enabled: true, closeEnabled: true, closeSec: 10, leadC: 1 },
            writePreDropOutputs: vi.fn(async () => undefined),
            elapsed: 400,
            liveBt: 200,
            ...over,
        });
        /** One new valid sidecar read, `step` polls after the first. */
        const read = (options: Partial<Inputs>, step: number, over: Partial<Inputs> = {}): Partial<Inputs> => ({
            ...options,
            elapsed: 400 + step * 0.5,
            lastValidReceivedAtMs: 10_000 + step * 500,
            lastValidDeviceTimestamp: 10 + step * 0.5,
            nowMs: 10_000 + step * 500,
            ...over,
        });

        it('starts once after two valid reads 1C under the discharge BT, not at the discharge row time', async () => {
            const options = lead('pre-drop-margin');
            const h = await renderRoast(options);
            await h.rerender(read(options, 1, { liveBt: 203.9 }));
            await h.rerender(read(options, 2, { liveBt: 203.9 }));
            expect(options.writePreDropOutputs).not.toHaveBeenCalled();
            await h.rerender(read(options, 3, { liveBt: 204.0 }));
            expect(options.writePreDropOutputs).not.toHaveBeenCalled();
            await h.rerender(read(options, 4, { liveBt: 204.1 }));
            expect(options.writePreDropOutputs).toHaveBeenCalledOnce();
            await h.rerender(read(options, 5, { liveBt: 204.2 }));
            await h.rerender(read(options, 6, { liveBt: 204.3 }));
            expect(options.writePreDropOutputs).toHaveBeenCalledOnce();
            expect(options.writeDischargeOpen).not.toHaveBeenCalled();
            h.unmount();
        });

        it('does not start at the discharge row time while the BT is far below', async () => {
            const options = lead('pre-drop-row-time', { elapsed: 289, liveBt: 180 });
            const h = await renderRoast(options);
            await h.rerender({ ...options, elapsed: 290 });
            await h.rerender({ ...options, elapsed: 300 });
            expect(options.writePreDropOutputs).not.toHaveBeenCalled();
            h.unmount();
        });

        it('does not start on one read that jumps over the margin and comes back', async () => {
            const options = lead('pre-drop-one-jump');
            const h = await renderRoast(options);
            await h.rerender(read(options, 1, { liveBt: 204.9 }));
            await h.rerender(read(options, 2, { liveBt: 200.1 }));
            await h.rerender(read(options, 3, { liveBt: 204.9 }));
            await h.rerender(read(options, 4, { liveBt: 200.2 }));
            expect(options.writePreDropOutputs).not.toHaveBeenCalled();
            h.unmount();
        });

        it('a host clock set forward cannot start the lead before three minutes on the sidecar read clock', async () => {
            const options = lead('pre-drop-host-jump', { liveBt: 204.5 });
            const at = (device: number, hostMs: number) => ({
                ...options,
                elapsed: hostMs / 1_000,
                lastValidDeviceTimestamp: device,
                lastValidReceivedAtMs: hostMs,
                nowMs: hostMs,
            });
            const h = await renderDoors(at(0.5, 500));
            await h.rerender(at(1, 1_000));
            for (let i = 1; i <= 4; i++) await h.jump(at(1 + i * 0.5, 600_000 + i * 500));
            expect(options.writePreDropOutputs).not.toHaveBeenCalled();
            await h.jump(at(180.5, 700_000));
            await h.jump(at(181, 700_500));
            expect(options.writePreDropOutputs).not.toHaveBeenCalled();
            await h.jump(at(181.5, 701_000));
            expect(options.writePreDropOutputs).toHaveBeenCalledOnce();
            h.unmount();
        });

        it('does not count a re-render of the same read twice', async () => {
            const options = lead('pre-drop-same-read');
            const h = await renderRoast(options);
            await h.rerender(read(options, 1, { liveBt: 204.9 }));
            await h.rerender(read(options, 1, { liveBt: 204.9, elapsed: 401 }));
            await h.rerender(read(options, 1, { liveBt: 204.95, elapsed: 402 }));
            expect(options.writePreDropOutputs).not.toHaveBeenCalled();
            await h.rerender(read(options, 2, { liveBt: 204.95, elapsed: 402.5 }));
            expect(options.writePreDropOutputs).toHaveBeenCalledOnce();
            h.unmount();
        });

        it.each([
            { confirmedTurningPoint: null },
            { confirmedTurningPoint: { fallback: true } },
            { observationQuality: 'spike' as const },
            { observationQuality: null },
            { reconnecting: true },
            { liveBt: null },
        ])('restarts the count on a read that cannot be trusted %j', async (hold) => {
            const options = lead(`pre-drop-hold-${JSON.stringify(hold)}`);
            const h = await renderRoast(options);
            await h.rerender(read(options, 1, { liveBt: 204.9 }));
            await h.rerender(read(options, 2, { liveBt: 204.9, ...hold }));
            await h.rerender(read(options, 3, { liveBt: 204.9 }));
            expect(options.writePreDropOutputs).not.toHaveBeenCalled();
            await h.rerender(read(options, 4, { liveBt: 204.9 }));
            expect(options.writePreDropOutputs).toHaveBeenCalledOnce();
            h.unmount();
        });

        it.each([
            { dischargeOpenSupported: false },
            { lastValidDeviceTimestamp: undefined },
            { dischargeAssist: { enabled: false, closeEnabled: true, closeSec: 10, leadC: 1 } },
        ])('never starts with %j', async (off) => {
            const options = lead(`pre-drop-off-${JSON.stringify(off)}`, off);
            const h = await renderRoast(options);
            await h.rerender(read(options, 1, { liveBt: 204.9, ...off }));
            await h.rerender(read(options, 2, { liveBt: 204.9, ...off }));
            await h.rerender(read(options, 3, { liveBt: 204.9, ...off }));
            expect(options.writePreDropOutputs).not.toHaveBeenCalled();
            h.unmount();
        });
    });

    describe('discharge close timer', () => {
        beforeEach(() => {
            vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
        });
        afterEach(() => {
            vi.useRealTimers();
        });

        const assist = { enabled: true, closeEnabled: true, closeSec: 10, leadC: 1 };

        it('closes once, 10s after an acknowledged discharge', async () => {
            const writeDischargeClose = vi.fn(async () => undefined);
            const options = {
                ...inputs('assist-close'),
                dischargeAssist: assist,
                writeDischargeClose,
            };
            const h = await renderRoast(options);
            await confirm(h, options);
            await act(async () => {
                await Promise.resolve();
            });
            expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
            expect(writeDischargeClose).not.toHaveBeenCalled();
            await act(async () => {
                await vi.advanceTimersByTimeAsync(10_000);
            });
            expect(writeDischargeClose).toHaveBeenCalledOnce();
            await act(async () => {
                await vi.advanceTimersByTimeAsync(10_000);
            });
            expect(writeDischargeClose).toHaveBeenCalledOnce();
            h.unmount();
        });

        it('still closes after the accepted Drop clears the session', async () => {
            const writeDischargeClose = vi.fn(async () => undefined);
            const options = {
                ...inputs('assist-close-after-drop'),
                dischargeAssist: assist,
                writeDischargeClose,
            };
            const h = await renderRoast(options);
            await confirm(h, options);
            await act(async () => {
                await Promise.resolve();
            });
            await h.rerender({ ...options, sessionId: null });
            await act(async () => {
                await vi.advanceTimersByTimeAsync(10_000);
            });
            expect(writeDischargeClose).toHaveBeenCalledOnce();
            h.unmount();
        });

        it('does not close when assist is off or the discharge write is rejected', async () => {
            const writeDischargeClose = vi.fn(async () => undefined);
            const off = {
                ...inputs('assist-close-off'),
                dischargeAssist: { ...assist, closeEnabled: false },
                writeDischargeClose,
            };
            const offHook = await renderRoast(off);
            await confirm(offHook, off);
            await act(async () => {
                await vi.advanceTimersByTimeAsync(10_000);
            });
            expect(off.writeDischargeOpen).toHaveBeenCalledOnce();
            expect(writeDischargeClose).not.toHaveBeenCalled();
            offHook.unmount();

            const rejectedClose = vi.fn(async () => undefined);
            const rejected = {
                ...inputs(
                    'assist-close-rejected',
                    vi.fn(async () => doorResponse(0)),
                ),
                dischargeAssist: assist,
                writeDischargeClose: rejectedClose,
            };
            const rejectedHook = await renderRoast(rejected);
            await confirm(rejectedHook, rejected);
            await act(async () => {
                await vi.advanceTimersByTimeAsync(10_000);
            });
            expect(rejected.writeDischargeOpen).toHaveBeenCalledOnce();
            expect(rejectedClose).not.toHaveBeenCalled();
            rejectedHook.unmount();
        });

        it('does not close if assist turns off, the session changes, or the view unmounts during the wait', async () => {
            const writeDischargeClose = vi.fn(async () => undefined);
            const off = {
                ...inputs('assist-close-turn-off'),
                dischargeAssist: assist,
                writeDischargeClose,
            };
            const offHook = await renderRoast(off);
            await confirm(offHook, off);
            await act(async () => {
                await Promise.resolve();
            });
            await offHook.rerender({ ...off, dischargeAssist: { ...assist, closeEnabled: false } });
            await act(async () => {
                await vi.advanceTimersByTimeAsync(10_000);
            });
            expect(off.writeDischargeOpen).toHaveBeenCalledOnce();
            expect(writeDischargeClose).not.toHaveBeenCalled();
            offHook.unmount();

            const sessionClose = vi.fn(async () => undefined);
            const session = {
                ...inputs('assist-close-session'),
                dischargeAssist: assist,
                writeDischargeClose: sessionClose,
            };
            const sessionHook = await renderRoast(session);
            await confirm(sessionHook, session);
            await act(async () => {
                await Promise.resolve();
            });
            await sessionHook.rerender({ ...session, sessionId: null });
            await sessionHook.rerender({ ...session, sessionId: 'assist-close-next' });
            await act(async () => {
                await vi.advanceTimersByTimeAsync(10_000);
            });
            expect(sessionClose).not.toHaveBeenCalled();
            sessionHook.unmount();

            const unmountClose = vi.fn(async () => undefined);
            const leaving = {
                ...inputs('assist-close-unmount'),
                dischargeAssist: assist,
                writeDischargeClose: unmountClose,
            };
            const leavingHook = await renderRoast(leaving);
            await confirm(leavingHook, leaving);
            await act(async () => {
                await Promise.resolve();
            });
            expect(unmountClose).not.toHaveBeenCalled();
            await leavingHook.unmount();
            await act(async () => {
                await vi.advanceTimersByTimeAsync(10_000);
            });
            expect(unmountClose).not.toHaveBeenCalled();
        });
    });

    it('reports the issuing sample after acknowledgement and ignores a later clock', async () => {
        let resolve!: (sent: DoorProbeResult) => void;
        const write = vi.fn(
            () =>
                new Promise<DoorProbeResult>((done) => {
                    resolve = done;
                }),
        );
        const onDischargeDelivery = vi.fn();
        const options = { ...inputs('door-command-boundary', write), onDischargeDelivery };
        const h = await renderRoast(options);
        await confirm(h, options);
        expect(onDischargeDelivery).toHaveBeenCalledExactlyOnceWith({ phase: 'started', timeSec: 301, bt: 205 });
        await h.rerender({ ...options, elapsed: 312, liveBt: 198 });
        await act(async () => resolve(doorResponse()));
        expect(onDischargeDelivery).toHaveBeenLastCalledWith({
            phase: 'settled',
            accepted: true,
            timeSec: 301,
            bt: 205,
        });
        expect(onDischargeDelivery).toHaveBeenCalledTimes(2);
        h.unmount();
    });

    it.each(['rejected', 'thrown'] as const)('does not treat a %s discharge as a completed drop', async (kind) => {
        const write = vi.fn(async () => {
            if (kind === 'thrown') throw new Error('timeout');
            return doorResponse(0);
        });
        const onDischargeDelivery = vi.fn();
        const options = { ...inputs(`door-${kind}`, write), onDischargeDelivery };
        const h = await renderRoast(options);
        await confirm(h, options);
        expect(onDischargeDelivery).toHaveBeenCalledWith({
            phase: 'settled',
            accepted: false,
            timeSec: 301,
            bt: 205,
        });
        expect(onDischargeDelivery.mock.calls.some((call) => call[0].accepted === true)).toBe(false);
        h.unmount();
    });

    it('holds a heat step due at the discharge sample until a rejected discharge settles', async () => {
        let resolve!: (sent: DoorProbeResult) => void;
        const write = vi.fn(
            () =>
                new Promise<DoorProbeResult>((done) => {
                    resolve = done;
                }),
        );
        const options = {
            ...inputs('door-heat-waits', write),
            profileHeaterEvents: [...plan, { t: 301, bt: 205, heater: 50, trigger: 'time' }],
        };
        const h = await renderRoast(options);
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);
        await confirm(h, options);
        expect(write).toHaveBeenCalledOnce();
        expect(h.writeHeater).toHaveBeenCalledOnce();
        await h.rerender(sample(options, 11_250));
        expect(h.writeHeater).toHaveBeenCalledOnce();
        await act(async () => resolve(doorResponse(0)));
        expect(h.writeHeater).toHaveBeenCalledTimes(2);
        expect(h.writeHeater).toHaveBeenLastCalledWith(50);
        h.unmount();
    });

    it('does not accept a discharge aborted before the reply', async () => {
        let resolve!: (sent: DoorProbeResult) => void;
        const write = vi.fn(
            () =>
                new Promise<DoorProbeResult>((done) => {
                    resolve = done;
                }),
        );
        const onDischargeDelivery = vi.fn();
        const options = { ...inputs('door-aborted-boundary', write), onDischargeDelivery };
        const h = await renderRoast(options);
        await confirm(h, options);
        await h.rerender(sample(options, 11_000, { dischargeTargetBt: null }));
        expect(onDischargeDelivery).toHaveBeenCalledWith({
            phase: 'settled',
            accepted: false,
            timeSec: 301,
            bt: 205,
        });
        await act(async () => resolve(doorResponse()));
        expect(onDischargeDelivery.mock.calls.some((call) => call[0].accepted === true)).toBe(false);
        h.unmount();
    });

    it('delivers heat alongside the door action, once, and stays armed for actual Drop zero', async () => {
        const options = inputs('door-success');
        const h = await renderRoast({ ...options, dropBehavior: 'zero' });
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);
        await confirm(h, { ...options, dropBehavior: 'zero' });
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        expect(h.get().dischargeStatus).toBe('sent');
        expect(h.get().firedCount).toBe(1);
        expect(h.get().active).toBe(true);
        expect(h.get().stopReason).toBeNull();
        await h.rerender({ ...options, dropBehavior: 'zero', roastFinished: true });
        expect(h.writeHeater).toHaveBeenLastCalledWith(0, 'safety');
        h.unmount();
    });

    it.each([
        { confirmedTurningPoint: null },
        { confirmedTurningPoint: { fallback: true } },
        { observationQuality: 'spike' as const },
        { observationQuality: null },
        { reconnecting: true },
        { dischargeOpenSupported: false },
        { sessionId: null },
        { auditOwnerId: undefined },
        { auditActorId: undefined },
        { connectionEpoch: undefined },
        { liveBt: 204.9 },
        { dischargeTargetBt: null },
        { pidEngaged: true },
        { roastFinished: true },
        { sidecarConnected: false },
        { roasting: false },
        { elapsed: 179 },
    ])('does not open with a failed execution gate %j', async (gate) => {
        const options = { ...inputs(`door-gate-${JSON.stringify(gate)}`), ...gate };
        const h = await renderRoast(options);
        for (const at of [10_500, 11_000, 11_500, 12_000]) await h.rerender(sample(options, at, gate));
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        h.unmount();
    });

    it('does not retry an ambiguous failure, including switch off/on, target edits, Replay and remount', async () => {
        const options = inputs(
            'door-failed-remount',
            vi.fn(async () => doorResponse(null)),
        );
        const h = await renderRoast(options);
        await confirm(h, options);
        expect(h.get().dischargeStatus).toBe('failed');
        expect(h.get().stopReason).toBeNull();
        await h.rerender(sample(options, 11_500, { dischargeTargetBt: null }));
        await act(async () => h.get().toggle());
        const edited = { ...options, dischargeTargetBt: 204 };
        for (const at of [12_000, 12_500, 13_000, 13_500]) await h.rerender(sample(edited, at));
        expect(h.get().active).toBe(true);
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        h.unmount();
        const remounted = await renderDoors(sample(edited, 14_000));
        for (const at of [14_500, 15_000, 15_500]) await remounted.rerender(sample(edited, at));
        expect(remounted.get().dischargeStatus).toBe('failed');
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        remounted.unmount();
    });

    it('blocks the discharge after a mid-roast connection change until the switch goes off and on', async () => {
        const options = inputs('door-replaced-before-send');
        const h = await renderRoast({ ...options, liveBt: 204 });
        expect(h.get().dischargeStatus).toBe('ready');
        const replaced = { ...options, connectionEpoch: 8 };
        await h.rerender({ ...replaced, liveBt: 204 });
        expect(h.get().dischargeStatus).toBe('reconnected');
        // A full qualifying dwell on the new connection still does not open.
        for (const at of [10_500, 11_000, 11_500, 12_000]) await h.rerender(sample(replaced, at));
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        await h.rerender(sample(replaced, 12_500, { dischargeTargetBt: null }));
        expect(h.get().dischargeStatus).toBeNull();
        await h.rerender(sample(replaced, 13_000));
        await h.rerender(sample(replaced, 13_500));
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        await h.rerender(sample(replaced, 14_000));
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        h.unmount();
    });

    it('keeps actual Drop zero after failure without issuing another physical command', async () => {
        const options = inputs(
            'door-failed-drop',
            vi.fn(async () => doorResponse(null)),
        );
        const h = await renderRoast({ ...options, dropBehavior: 'zero' });
        await act(async () => h.get().toggle());
        await confirm(h, { ...options, dropBehavior: 'zero' });
        expect(h.get().active).toBe(true);
        await h.rerender({ ...options, dropBehavior: 'zero', roastFinished: true });
        expect(h.writeHeater).toHaveBeenLastCalledWith(0, 'safety');
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        h.unmount();
    });

    it('does not resend the discharge for an attempted session after real Drop and Drop undo', async () => {
        const options = inputs('door-undo-auto-arm');
        const h = await renderRoast(options);
        await confirm(h, options);
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        await h.rerender({ ...sample(options, 11_500), roasting: false, roastFinished: true });
        for (const at of [12_000, 12_500, 13_000, 13_500]) await h.rerender(sample(options, at));
        expect(h.get().dischargeStatus).toBe('sent');
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        h.unmount();
    });

    it('cancels old-batch Drop zero retries on replacement', async () => {
        const options = { ...inputs('door-replaced-after-drop'), dropBehavior: 'zero' as const };
        const h = await renderRoast(options);
        await act(async () => h.get().toggle());
        await h.rerender({ ...options, roastFinished: true });
        const count = h.writeHeater.mock.calls.length;
        await h.rerender({ ...options, roastFinished: true, connectionEpoch: 8, safeOffUnacknowledged: true });
        expect(h.writeHeater).toHaveBeenCalledTimes(count);
        h.unmount();
    });

    it('fences Drop-zero ownership after Drop clears a batch-only override', async () => {
        const options = {
            ...inputs('door-batch-only-safe-off'),
            profileHeaterEvents: undefined,
            liveBt: 204,
            dropBehavior: 'zero' as const,
        };
        const h = await renderRoast(options);
        await act(async () => h.get().applyBatchEvents([{ t: 0, bt: 180, heater: 70, trigger: 'time' }]));
        expect(h.get().plan?.events.map((event) => event.heater)).toEqual([70]);
        await act(async () => h.get().toggle());
        await h.rerender({ ...options, roasting: false, roastFinished: true });
        expect(h.get().plan?.events.map((event) => event.heater)).not.toEqual([70]);
        expect(h.writeHeater).toHaveBeenLastCalledWith(0, 'safety');
        const count = h.writeHeater.mock.calls.length;
        await h.rerender({
            ...options,
            roasting: false,
            roastFinished: true,
            connectionEpoch: 8,
            safeOffUnacknowledged: true,
        });
        expect(h.writeHeater).toHaveBeenCalledTimes(count);
        h.unmount();
    });

    it('switching the hopper off mid-roast does not orphan a pending discharge', async () => {
        let resolve!: (sent: DoorProbeResult) => void;
        const write = vi.fn(
            () =>
                new Promise<DoorProbeResult>((done) => {
                    resolve = done;
                }),
        );
        const onDischargeDelivery = vi.fn();
        const options = { ...inputs('door-fill-off-pending', write), onDischargeDelivery, fillTargetBt: 180 };
        const h = await renderRoast(options);
        await confirm(h, options);
        expect(write).toHaveBeenCalledOnce();
        await h.rerender(sample(options, 11_000, { fillTargetBt: null }));
        await act(async () => resolve(doorResponse()));
        expect(onDischargeDelivery).toHaveBeenLastCalledWith({
            phase: 'settled',
            accepted: true,
            timeSec: 301,
            bt: 205,
        });
        expect(h.get().dischargeStatus).toBe('sent');
        h.unmount();
    });

    it('a new session abandons a pending discharge instead of settling it into the new batch', async () => {
        let resolve!: (sent: DoorProbeResult) => void;
        const write = vi.fn(
            (_signal: AbortSignal) =>
                new Promise<DoorProbeResult>((done) => {
                    resolve = done;
                }),
        );
        const onDischargeDelivery = vi.fn();
        const options = { ...inputs('door-session-pending'), writeDischargeOpen: write, onDischargeDelivery };
        const h = await renderRoast(options);
        await confirm(h, options);
        expect(write).toHaveBeenCalledOnce();
        await h.rerender(sample(options, 11_000, { sessionId: 'door-session-pending-next' }));
        expect(write.mock.calls[0][0].aborted).toBe(true);
        await act(async () => resolve(doorResponse()));
        expect(onDischargeDelivery.mock.calls.some((call) => call[0].accepted === true)).toBe(false);
        h.unmount();
    });

    it.each(['switch off', 'connection', 'unmount'] as const)(
        'cancels pending delivery on %s and ignores its late completion',
        async (stop) => {
            let resolve!: (sent: DoorProbeResult | null) => void;
            const write = vi.fn(
                (_signal: AbortSignal) =>
                    new Promise<DoorProbeResult | null>((done) => {
                        resolve = done;
                    }),
            );
            const options = { ...inputs(`door-pending-${stop}`), writeDischargeOpen: write };
            const h = await renderRoast({ ...options, dropBehavior: 'zero' });
            await confirm(h, { ...options, dropBehavior: 'zero' });
            expect(write).toHaveBeenCalledOnce();
            if (stop === 'switch off') await h.rerender({ ...options, dischargeTargetBt: null, dropBehavior: 'zero' });
            if (stop === 'connection') await h.rerender({ ...options, connectionEpoch: 8, dropBehavior: 'zero' });
            if (stop === 'unmount') h.unmount();
            expect(write.mock.calls[0][0].aborted).toBe(true);
            const before = h.get();
            await act(async () => resolve(doorResponse(null)));
            expect(h.get().stopReason).toBe(before.stopReason);
            expect(h.get().active).toBe(before.active);
            expect(write).toHaveBeenCalledOnce();
            if (stop !== 'unmount') expect(h.get().dischargeStatus).not.toBe('sent');
            if (stop === 'connection') {
                const count = h.writeHeater.mock.calls.length;
                await h.rerender({ ...options, connectionEpoch: 8, roastFinished: true, dropBehavior: 'zero' });
                expect(h.writeHeater).toHaveBeenCalledTimes(count);
            }
            if (stop !== 'unmount') h.unmount();
        },
    );

    it('an unset connection epoch adopts the first one without the switch going off and on', async () => {
        const options = inputs('door-arm-unset-epoch');
        const h = await renderRoast({ ...options, connectionEpoch: undefined });
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        await h.rerender(sample(options, 10_500));
        await h.rerender(sample(options, 11_000));
        expect(options.writeDischargeOpen).not.toHaveBeenCalled();
        await h.rerender(sample(options, 11_500));
        expect(options.writeDischargeOpen).toHaveBeenCalledOnce();
        h.unmount();
    });

    it('a new Charge on a replaced connection arms without the switch going off and on', async () => {
        const first = inputs('door-arm-first-session');
        const h = await renderRoast(first);
        await h.rerender(sample(first, 10_500, { connectionEpoch: 8 }));
        expect(h.get().dischargeStatus).toBe('reconnected');
        const second = { ...inputs('door-arm-second-session'), connectionEpoch: 8 };
        await followSinceCharge(second);
        await h.rerender(second);
        await confirm(h, second);
        expect(first.writeDischargeOpen).not.toHaveBeenCalled();
        expect(second.writeDischargeOpen).toHaveBeenCalledOnce();
        h.unmount();
    });
});

describe('optional pre-Charge hopper replay', () => {
    beforeEach(() => {
        vi.mocked(appendReplayDischargeAudit).mockReset().mockResolvedValue();
    });
    const heat = { t: 0, bt: 180, heater: 80, trigger: 'time' } as const;
    const waiting = (extra: Partial<Inputs> = {}): Partial<Inputs> => ({
        ...BASE,
        roasting: false,
        hopperOpenAllowed: true,
        hopperWaitId: crypto.randomUUID(),
        sessionId: null,
        fillTargetBt: 180,
        profileHeaterEvents: [heat],
        dischargeOpenSupported: true,
        connectionEpoch: 1,
        liveBt: 181,
        lastValidReceivedAtMs: 1000,
        lastValidDeviceTimestamp: 1,
        pollIntervalMs: 1000,
        nowMs: 1000,
        ...extra,
    });
    const next = (input: Partial<Inputs>, n: number) => ({
        ...input,
        nowMs: n * 1000,
        lastValidReceivedAtMs: n * 1000,
        lastValidDeviceTimestamp: n,
    });
    /** A wait that fell below the target a minute ago, so the tests below exercise arming and the dwell. */
    const settled = async (extra: Partial<Inputs> = {}) => {
        const input = waiting(extra);
        // The wait starts two minutes back; the fall is seen one minute in, after the first-minute blind spot.
        const h = await renderDoors({
            ...input,
            armOnCharge: false,
            nowMs: -120_000,
            lastValidReceivedAtMs: -120_000,
            lastValidDeviceTimestamp: -120,
        });
        // Two consecutive readings: one dip alone never counts as the fall.
        for (const sec of [-60, -59])
            await h.rerender({
                ...input,
                armOnCharge: false,
                liveBt: 170,
                nowMs: sec * 1000,
                lastValidReceivedAtMs: sec * 1000,
                lastValidDeviceTimestamp: sec,
            });
        await h.unmount();
        return input;
    };
    const audit = {
        auditOwnerId: '10000000-0000-4000-8000-000000000001',
        auditActorId: '10000000-0000-4000-8000-000000000002',
    };
    /** A roasting sample after Charge: real TP, raw BT at the discharge target. */
    const roastAt = (input: Partial<Inputs>, n: number, elapsed: number) => ({
        ...next(input, n),
        roasting: true,
        hopperOpenAllowed: false,
        confirmedTurningPoint: {},
        liveBt: 205,
        elapsed,
    });

    it('requires the switch on, then one second of fresh BT; Charge continues heat without reopening', async () => {
        const writeFillOpen = vi.fn(async (_signal: AbortSignal, guard: () => boolean) =>
            guard() ? ({ wrote: 1 } as DoorProbeResult) : null,
        );
        const input = await settled({ writeFillOpen, armOnCharge: true });
        const off = { ...input, fillTargetBt: null };
        const h = await renderDoors(off);
        await h.rerender(next(off, 2));
        await h.rerender(next(off, 3));
        expect(writeFillOpen).not.toHaveBeenCalled();
        expect(h.get().fillStatus).toBeNull();
        await h.rerender(next(input, 4));
        expect(h.get().fillStatus).toBe('ready');
        expect(writeFillOpen).not.toHaveBeenCalled();
        await h.rerender(next(input, 5));
        expect(writeFillOpen).toHaveBeenCalledOnce();
        expect(h.get().fillStatus).toBe('sent');
        expect(h.get().active).toBe(false);
        expect(h.writeHeater).not.toHaveBeenCalled();
        await h.rerender({ ...next(input, 6), roasting: true, hopperOpenAllowed: false, sessionId: 'filled-batch' });
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);
        expect(h.get().firedCount).toBe(1);
        expect(writeFillOpen).toHaveBeenCalledOnce();
        await h.unmount();
    });

    it('ordinary Charge ends the wait without opening the hopper', async () => {
        const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
        const input = waiting({ writeFillOpen, armOnCharge: true, liveBt: 170 });
        const h = await renderDoors(input);
        await h.rerender({ ...next(input, 2), roasting: true, hopperOpenAllowed: false, sessionId: 'ordinary-batch' });
        expect(writeFillOpen).not.toHaveBeenCalled();
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);
        await h.unmount();
    });
    it.each(['stale', 'null', 'spike', 'retransmit', 'poll_error', 'reconnecting'] as const)(
        '%s resets qualifying dwell',
        async (quality) => {
            const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
            const input = await settled({ writeFillOpen });
            const h = await renderDoors(input);
            await h.rerender({ ...next(input, 2), observationQuality: quality });
            await h.rerender(next(input, 3));
            expect(writeFillOpen).not.toHaveBeenCalled();
            await h.rerender(next(input, 4));
            expect(writeFillOpen).toHaveBeenCalledOnce();
            await h.unmount();
        },
    );
    it.each([
        { lastValidReceivedAtMs: 1000, lastValidDeviceTimestamp: 1, nowMs: 3000 },
        { lastValidReceivedAtMs: 2000, lastValidDeviceTimestamp: 1, nowMs: 2000 },
        { lastValidReceivedAtMs: 1000, lastValidDeviceTimestamp: 2, nowMs: 2000 },
        { lastValidReceivedAtMs: 3000, lastValidDeviceTimestamp: 3, nowMs: 3000 },
        { lastValidReceivedAtMs: 500, lastValidDeviceTimestamp: 0.5, nowMs: 2000 },
    ])('does not count stale, duplicate, gapped or reversed clocks: %j', async (sample) => {
        const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
        const input = await settled({ writeFillOpen });
        const h = await renderDoors(input);
        await h.rerender({ ...input, ...sample });
        expect(writeFillOpen).not.toHaveBeenCalled();
        await h.unmount();
    });
    it('does not retry uncertain delivery after switch off/on, reconnect or remount in the same wait', async () => {
        const writeFillOpen = vi.fn(async () => {
            throw new Error('lost response');
        });
        const input = await settled({ writeFillOpen });
        const h = await renderDoors(input);
        await h.rerender(next(input, 2));
        expect(writeFillOpen).toHaveBeenCalledOnce();
        expect(h.get().fillStatus).toBe('failed');
        expect(h.get().stopReason).toBeNull();
        await h.rerender({ ...next(input, 3), fillTargetBt: null });
        for (const n of [4, 5, 6]) await h.rerender(next(input, n));
        await h.rerender({ ...next(input, 7), connectionEpoch: 2, fillTargetBt: null });
        for (const n of [8, 9, 10]) await h.rerender({ ...next(input, n), connectionEpoch: 2 });
        await h.unmount();
        const remount = await renderDoors({ ...next(input, 11), connectionEpoch: 2 });
        for (const n of [12, 13]) await remount.rerender({ ...next(input, n), connectionEpoch: 2 });
        expect(writeFillOpen).toHaveBeenCalledOnce();
        await remount.unmount();
    });
    it('a wait PID does not block the hopper, and heat starts once the PID is released at Charge', async () => {
        const writeFillOpen = vi.fn(async (_signal: AbortSignal, guard: () => boolean) =>
            guard() ? ({ wrote: 1 } as DoorProbeResult) : null,
        );
        const input = await settled({ writeFillOpen, armOnCharge: true, pidEngaged: true });
        const h = await renderDoors(input);
        await h.rerender(next(input, 2));
        expect(writeFillOpen).toHaveBeenCalledOnce();
        // The composition keeps Replay out of roasting while the wait PID owns the heater.
        await h.rerender({ ...next(input, 3), hopperOpenAllowed: false, sessionId: 'pid-filled' });
        expect(h.get().active).toBe(false);
        expect(h.writeHeater).not.toHaveBeenCalled();
        await h.rerender({
            ...next(input, 4),
            hopperOpenAllowed: false,
            sessionId: 'pid-filled',
            roasting: true,
            pidEngaged: false,
        });
        expect(h.get().active).toBe(true);
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);
        expect(writeFillOpen).toHaveBeenCalledOnce();
        await h.unmount();
    });
    it('never opens on a BT that has not fallen below the target, however long the wait', async () => {
        const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
        const input = waiting({ writeFillOpen });
        const h = await renderDoors(input);
        for (const n of [61, 62, 63, 64]) await h.rerender(next(input, n));
        expect(h.get().fillStatus).toBe('fall');
        expect(writeFillOpen).not.toHaveBeenCalled();
        await h.unmount();
    });
    it('a dip inside the first minute after Drop is not the fall; only a fall after it counts', async () => {
        const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
        const input = waiting({ writeFillOpen });
        const h = await renderDoors(input);
        // Two low readings right at Drop, then BT stays at the target.
        for (const n of [2, 3]) await h.rerender({ ...next(input, n), liveBt: 150 });
        for (const n of [3, 4, 5, 59, 60, 61, 62, 90]) await h.rerender(next(input, n));
        expect(h.get().fillStatus).toBe('fall');
        expect(writeFillOpen).not.toHaveBeenCalled();
        // One low reading after the first minute is still only a dip.
        await h.rerender({ ...next(input, 91), liveBt: 170 });
        for (const n of [92, 93, 94]) await h.rerender(next(input, n));
        expect(writeFillOpen).not.toHaveBeenCalled();
        // A real fall: two consecutive low readings, then the rise back.
        for (const n of [95, 96]) await h.rerender({ ...next(input, n), liveBt: 170 });
        for (const n of [97, 98]) await h.rerender(next(input, n));
        expect(writeFillOpen).toHaveBeenCalledOnce();
        await h.unmount();
    });
    it('a host clock set forward cannot pass the first minute before the sidecar read clock does', async () => {
        const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
        const input = waiting({ writeFillOpen });
        const at = (device: number, hostMs: number, liveBt: number) => ({
            ...input,
            liveBt,
            lastValidDeviceTimestamp: device,
            lastValidReceivedAtMs: hostMs,
            nowMs: hostMs,
        });
        const h = await renderDoors(input);
        // The host clock leaps ten minutes; a whole fall, rise and dwell arrive one second apart on the read clock.
        for (const [device, bt] of [
            [2, 170],
            [3, 170],
            [4, 181],
            [5, 181],
            [6, 182],
            [7, 182],
        ])
            await h.rerender(at(device, 600_000 + device * 1000, bt));
        expect(writeFillOpen).not.toHaveBeenCalled();
        // That fall was inside the first minute on the read clock, so it never counts.
        for (const device of [61, 62, 63, 64]) await h.rerender(at(device, 700_000 + device * 1000, 181));
        expect(h.get().fillStatus).toBe('fall');
        expect(writeFillOpen).not.toHaveBeenCalled();
        for (const [device, bt] of [
            [65, 170],
            [66, 170],
            [67, 181],
        ])
            await h.rerender(at(device, 700_000 + device * 1000, bt));
        expect(writeFillOpen).not.toHaveBeenCalled();
        await h.rerender(at(68, 768_000, 181));
        expect(writeFillOpen).toHaveBeenCalledOnce();
        await h.unmount();
    });

    it('a reading cached from before the wait does not start its read clock early', async () => {
        const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
        // The wait starts at 5 s while the last reading is from 1 s.
        const input = waiting({ writeFillOpen, nowMs: 5000 });
        const h = await renderDoors(input);
        await h.rerender(next(input, 6));
        // 65 s is a minute after the wait on the host clock but not yet a minute after the first fresh read.
        for (const n of [65, 66]) await h.rerender({ ...next(input, n), liveBt: 170 });
        for (const n of [67, 68]) await h.rerender(next(input, n));
        expect(writeFillOpen).not.toHaveBeenCalled();
        for (const n of [69, 70]) await h.rerender({ ...next(input, n), liveBt: 170 });
        for (const n of [71, 72]) await h.rerender(next(input, n));
        expect(writeFillOpen).toHaveBeenCalledOnce();
        await h.unmount();
    });

    it('a wobble across the target is not a recovery: BT must rise 5°C off the sustained bottom', async () => {
        const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
        const input = waiting({ writeFillOpen });
        const h = await renderDoors(input);
        for (const n of [61, 62]) await h.rerender({ ...next(input, n), liveBt: 179.7 });
        for (const n of [63, 64, 65]) await h.rerender({ ...next(input, n), liveBt: 180.1 });
        expect(writeFillOpen).not.toHaveBeenCalled();
        for (const n of [66, 67]) await h.rerender({ ...next(input, n), liveBt: 184.7 });
        expect(writeFillOpen).toHaveBeenCalledOnce();
        await h.unmount();
    });
    it('Drop undo and a second Drop on the same wait id start the wait over', async () => {
        const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
        const input = waiting({ writeFillOpen });
        const h = await renderDoors({ ...input, liveBt: 150 });
        await h.rerender({ ...next(input, 61), roasting: true, hopperOpenAllowed: false, sessionId: 'undone' });
        for (const n of [62, 63, 64]) await h.rerender(next(input, n));
        expect(writeFillOpen).not.toHaveBeenCalled();
        await h.unmount();
    });

    it('never runs door rows saved in a profile plan while both door switches are off', async () => {
        const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
        const writeDischargeOpen = vi.fn(async () => doorResponse());
        const fillRow = { kind: 'fill_open', t: 0, bt: 180, trigger: 'bt' };
        const dischargeRow = { kind: 'discharge_open', t: 300, bt: 205, trigger: 'bt' };
        const input = await settled({
            ...audit,
            writeFillOpen,
            writeDischargeOpen,
            armOnCharge: true,
            fillTargetBt: null,
            dischargeTargetBt: null,
            profileHeaterEvents: [fillRow, heat, dischargeRow],
        });
        const h = await renderDoors(input);
        expect(h.get().plan?.events).toEqual([expect.objectContaining({ heater: 80 })]);
        for (const n of [2, 3, 4, 5]) await h.rerender(next(input, n));
        const roast = { ...input, sessionId: crypto.randomUUID() };
        await h.rerender({ ...roastAt(roast, 6, 0), liveBt: 180 });
        expect(h.get().active).toBe(true);
        for (const [n, elapsed] of [
            [7, 180],
            [8, 181],
            [9, 182],
            [10, 183],
        ])
            await h.rerender(roastAt(roast, n, elapsed));
        expect(writeFillOpen).not.toHaveBeenCalled();
        expect(writeDischargeOpen).not.toHaveBeenCalled();
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);
        await h.unmount();

        const doorsOnly = await renderDoors({ ...input, profileHeaterEvents: [fillRow, dischargeRow] });
        expect(doorsOnly.get().plan).toBeNull();
        await doorsOnly.unmount();
    });

    it('opens the hopper and the discharge with Replay never switched on and no heat plan', async () => {
        const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
        const writeDischargeOpen = vi.fn(async () => doorResponse());
        const input = waiting({
            ...audit,
            writeFillOpen,
            writeDischargeOpen,
            dischargeTargetBt: 205,
            profileHeaterEvents: null,
        });
        const h = await renderDoors(input);
        for (const n of [2, 3, 60]) await h.rerender(next(input, n));
        for (const n of [61, 62]) await h.rerender({ ...next(input, n), liveBt: 150 });
        expect(writeFillOpen).not.toHaveBeenCalled();
        for (const n of [63, 64]) await h.rerender(next(input, n));
        expect(writeFillOpen).toHaveBeenCalledOnce();
        expect(h.get().plan).toBeNull();
        expect(h.get().active).toBe(false);

        const roast = { ...input, sessionId: crypto.randomUUID() };
        // Charge at 65 s on the read clock.
        await h.rerender({ ...roastAt(roast, 64, 0), confirmedTurningPoint: null });
        await h.rerender({ ...roastAt(roast, 65, 0), confirmedTurningPoint: null });
        expect(h.get().dischargeStatus).toBe('tp');
        await h.rerender(roastAt(roast, 185, 120));
        expect(h.get().dischargeStatus).toBe('floor');
        for (const elapsed of [178, 179, 180]) await h.rerender(roastAt(roast, 65 + elapsed, elapsed));
        expect(writeDischargeOpen).not.toHaveBeenCalled();
        await h.rerender(roastAt(roast, 246, 181));
        expect(writeDischargeOpen).toHaveBeenCalledOnce();
        expect(h.get().active).toBe(false);
        expect(h.get().dischargeStatus).toBe('sent');
        expect(h.writeHeater).not.toHaveBeenCalled();
        expect(writeFillOpen).toHaveBeenCalledOnce();
        await h.unmount();
    });

    it('blocks the hopper after a mid-wait connection change until the switch goes off and on', async () => {
        const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
        const input = await settled({ writeFillOpen });
        const h = await renderDoors({ ...input, liveBt: 179 });
        const replaced = { ...input, connectionEpoch: 2 };
        await h.rerender({ ...next(replaced, 2), liveBt: 179 });
        expect(h.get().fillStatus).toBe('reconnected');
        for (const n of [3, 4, 5]) await h.rerender(next(replaced, n));
        expect(writeFillOpen).not.toHaveBeenCalled();
        await h.rerender({ ...next(replaced, 6), fillTargetBt: null });
        for (const n of [7, 8, 9]) await h.rerender(next(replaced, n));
        // The new connection has not seen a fall yet: the wait starts over on it.
        expect(h.get().fillStatus).toBe('fall');
        expect(writeFillOpen).not.toHaveBeenCalled();
        for (const n of [70, 71]) await h.rerender({ ...next(replaced, n), liveBt: 170 });
        for (const n of [72, 73]) await h.rerender(next(replaced, n));
        expect(writeFillOpen).toHaveBeenCalledOnce();
        await h.unmount();
    });

    it('a manual heater stop does not cancel the hopper', async () => {
        const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
        const input = await settled({ writeFillOpen });
        const h = await renderDoors({ ...input, liveBt: 179 });
        await act(async () => h.get().toggle());
        expect(h.get().active).toBe(true);
        await act(async () => h.get().stop('manual'));
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('manual');
        await h.rerender(next(input, 2));
        await h.rerender(next(input, 3));
        expect(writeFillOpen).toHaveBeenCalledOnce();
        await h.unmount();
    });

    it('cancelHopperWait ends automatic opening for the rest of the wait, across remount, until the next wait', async () => {
        const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
        const input = await settled({ writeFillOpen });
        const h = await renderDoors({ ...input, liveBt: 179 });
        await act(async () => h.get().cancelHopperWait());
        expect(h.get().fillStatus).toBe('cancelled');
        for (const n of [2, 3, 4, 5]) await h.rerender(next(input, n));
        expect(writeFillOpen).not.toHaveBeenCalled();
        await h.unmount();
        const remount = await renderDoors(next(input, 6));
        for (const n of [7, 8]) await remount.rerender(next(input, n));
        expect(remount.get().fillStatus).toBe('cancelled');
        expect(writeFillOpen).not.toHaveBeenCalled();
        const nextWait = await settled({ writeFillOpen });
        for (const n of [9, 10]) await remount.rerender(next(nextWait, n));
        expect(writeFillOpen).toHaveBeenCalledOnce();
        await remount.unmount();
    });

    it('re-checks the hold at dispatch: a stalled UI or a broken hold refuses, a newer reading keeps it', async () => {
        const guards: Array<() => boolean> = [];
        const writeFillOpen = vi.fn((_signal: AbortSignal, guard: () => boolean) => {
            guards.push(guard);
            return new Promise<DoorProbeResult | null>(() => {});
        });
        const input = await settled({ writeFillOpen });
        const h = await renderDoors(input);
        await h.rerender(next(input, 2));
        expect(writeFillOpen).toHaveBeenCalledOnce();
        const guard = guards[0];
        expect(guard()).toBe(true);
        // A newer valid reading extends the same hold.
        await h.rerender(next(input, 3));
        expect(guard()).toBe(true);
        // The UI stalls past 1.5 polling intervals since the hold was last judged.
        const clock = vi.spyOn(performance, 'now').mockReturnValue(performance.now() + 1_600);
        expect(guard()).toBe(false);
        clock.mockRestore();
        expect(guard()).toBe(true);
        await h.rerender({ ...next(input, 4), observationQuality: 'spike' });
        expect(guard()).toBe(false);
        await h.rerender(next(input, 5));
        expect(guard()).toBe(false);
        expect(writeFillOpen).toHaveBeenCalledOnce();
        await h.unmount();
    });

    it('an unset connection epoch adopts the first one without the switch going off and on', async () => {
        const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
        const input = await settled({ writeFillOpen });
        const h = await renderDoors({ ...input, connectionEpoch: undefined });
        await h.rerender({ ...next(input, 2), connectionEpoch: undefined });
        await h.rerender({ ...next(input, 3), connectionEpoch: undefined });
        expect(writeFillOpen).not.toHaveBeenCalled();
        await h.rerender(next(input, 4));
        expect(writeFillOpen).not.toHaveBeenCalled();
        await h.rerender(next(input, 5));
        expect(writeFillOpen).toHaveBeenCalledOnce();
        await h.unmount();
    });

    it('a new wait on a replaced connection arms without the switch going off and on', async () => {
        const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
        const first = await settled({ writeFillOpen });
        const h = await renderDoors({ ...first, liveBt: 179 });
        await h.rerender({ ...next(first, 2), connectionEpoch: 2, liveBt: 179 });
        expect(h.get().fillStatus).toBe('reconnected');
        const second = await settled({ writeFillOpen, connectionEpoch: 2 });
        await h.rerender(next(second, 3));
        expect(writeFillOpen).not.toHaveBeenCalled();
        await h.rerender(next(second, 4));
        expect(writeFillOpen).toHaveBeenCalledOnce();
        await h.unmount();
    });
});

describe('door shadow facts', () => {
    const armed: Partial<Inputs> = {
        sessionId: 'shadow-facts-1',
        auditOwnerId: '10000000-0000-4000-8000-000000000001',
        auditActorId: '10000000-0000-4000-8000-000000000002',
        connectionEpoch: 7,
        dischargeOpenSupported: true,
        dischargeTargetBt: 205,
        writeDischargeOpen: vi.fn(async () => doorResponse()),
        nowMs: 10_000,
        pollIntervalMs: 500,
    };

    it('a roast carries the discharge switch, its target and the actual-TP fact', async () => {
        const h = await renderDoors(armed);
        expect(h.get().shadow).toEqual({
            fill: null,
            discharge: { id: 'shadow-facts-1', targetBt: 205, enabled: true, afterTp: false },
        });
        await h.jump({ ...armed, confirmedTurningPoint: {} });
        expect(h.get().shadow?.discharge?.afterTp).toBe(true);
        // Switch off: the roast is still named, with nothing to open.
        await h.jump({ ...armed, dischargeTargetBt: null });
        expect(h.get().shadow?.discharge).toMatchObject({ targetBt: null, enabled: false });
        await h.unmount();
    });

    it('a Charge wait carries the hopper switch and when the wait started', async () => {
        const waiting: Partial<Inputs> = {
            ...armed,
            roasting: false,
            sessionId: null,
            dischargeTargetBt: null,
            hopperWaitId: 'shadow-wait-1',
            hopperOpenAllowed: true,
            fillTargetBt: 200,
            writeFillOpen: vi.fn(async () => null),
        };
        const h = await renderDoors(waiting);
        expect(h.get().shadow).toEqual({
            fill: { id: 'shadow-wait-1', targetBt: 200, enabled: true, sinceMs: 10_000 },
            discharge: null,
        });
        // A manual hopper command ends automatic opening for this wait.
        await act(async () => h.get().cancelHopperWait());
        expect(h.get().shadow?.fill?.enabled).toBe(false);
        await h.unmount();
    });

    it('a machine without door commands has no facts', async () => {
        const h = await renderDoors({ ...armed, dischargeOpenSupported: false });
        expect(h.get().shadow).toBeNull();
        await h.unmount();
    });
});
