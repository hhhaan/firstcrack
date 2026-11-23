// @vitest-environment jsdom

import { logger } from '@shared/lib/logger';
import { SidecarHttpError } from '@shared/lib/sidecar';
import type { DoorProbeResult } from '@shared/types/sidecar';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type ControlCommand, createControlSender } from '../lib/controlSender';
import { createGasOffDiagnostics } from '../lib/gasOffDiagnostics';
import { HEATER_RETRY_DELAY_MS } from '../lib/heaterDelivery';
import type { ReplayPoint } from '../lib/replay';
import { appendReplayDischargeAudit, reportReplayDischargeAuditFailure } from '../lib/replayDischargeAudit';

vi.mock('../lib/replayDischargeAudit', async (importOriginal) => ({
    ...(await importOriginal<typeof import('../lib/replayDischargeAudit')>()),
    appendReplayDischargeAudit: vi.fn(async () => {}),
    reportReplayDischargeAuditFailure: vi.fn(),
}));

import { PROPOSED_OBSERVATION_STALE_LIMIT_MS, type ReplayControlInputs, useReplayControl } from './useReplayControl';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// TP: t=60/bt=95. 이벤트: t=0 h=80(시간), t=120 bt=110 h=60(BT), t=300 bt=155 h=40(BT)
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
    dischargeAssist: { enabled: true, closeEnabled: true, closeSec: 10, leadC: 1 },
};

/** repo 표준 패턴 — 실제 훅을 렌더해 반환값을 노출한다 */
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
    // 실기에서는 elapsed가 1초씩 흐른다 — 테스트가 0→130으로 건너뛰면 #313 타이밍 갭으로
    // 오중지되므로, 직전 입력 그대로 SAMPLE_GAP 이내 간격의 중간 틱을 채워 시간을 흘린다.
    let last: Partial<ReplayControlInputs> = initial;
    const rerender = async (inputs: Partial<ReplayControlInputs>) => {
        const from = last.elapsed ?? BASE.elapsed;
        const to = inputs.elapsed ?? from;
        if (inputs.roasting == null || inputs.roasting === (last.roasting ?? BASE.roasting)) {
            for (let e = from + 5; e < to; e += 5) await render({ ...last, elapsed: e });
        }
        last = inputs;
        await render(inputs);
    };
    /** 중간 틱 없이 한 번에 점프 — webview 스로틀 복귀를 흉내낸다 (#313) */
    const jump = (inputs: Partial<ReplayControlInputs>) => {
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
    const inputs = (
        sessionId: string,
        writeDischargeOpen = vi.fn(async () => doorResponse()),
    ): Partial<ReplayControlInputs> => ({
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
    const sample = (
        options: Partial<ReplayControlInputs>,
        receivedAtMs: number,
        over: Partial<ReplayControlInputs> = {},
    ): Partial<ReplayControlInputs> => ({
        ...options,
        elapsed: 300 + (receivedAtMs - 10_000) / 1_000,
        lastValidReceivedAtMs: receivedAtMs,
        lastValidDeviceTimestamp: receivedAtMs / 1_000,
        nowMs: receivedAtMs,
        ...over,
    });
    /** The session was followed since Charge: its sidecar read clock started `elapsed` seconds back. */
    const followSinceCharge = async (initial: Partial<ReplayControlInputs>) => {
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
        const charge = await renderReplay({
            ...atChargeInputs,
            lastValidDeviceTimestamp:
                atChargeInputs.lastValidDeviceTimestamp == null
                    ? atChargeInputs.lastValidDeviceTimestamp
                    : atChargeInputs.lastValidDeviceTimestamp - 1,
        });
        await charge.rerender(atChargeInputs);
        await charge.unmount();
    };
    const renderRoast = async (initial: Partial<ReplayControlInputs>) => {
        await followSinceCharge(initial);
        return renderReplay(initial);
    };
    const confirm = async (h: Awaited<ReturnType<typeof renderReplay>>, options: Partial<ReplayControlInputs>) => {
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
        const remounted = await renderReplay(options);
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
        const h = await renderReplay(at(0.5, 500));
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
            const over: Partial<ReplayControlInputs> =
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
        const remounted = await renderReplay(sample(options, 11_000));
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
        const lead = (sessionId: string, over: Partial<ReplayControlInputs> = {}) => ({
            ...inputs(sessionId),
            dischargeAssist: { enabled: true, closeEnabled: true, closeSec: 10, leadC: 1 },
            writePreDropOutputs: vi.fn(async () => undefined),
            elapsed: 400,
            liveBt: 200,
            ...over,
        });
        /** One new valid sidecar read, `step` polls after the first. */
        const read = (
            options: Partial<ReplayControlInputs>,
            step: number,
            over: Partial<ReplayControlInputs> = {},
        ): Partial<ReplayControlInputs> => ({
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
            const h = await renderReplay(at(0.5, 500));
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
        const remounted = await renderReplay(sample(edited, 14_000));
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
});

describe('Replay plan ownership', () => {
    it('does not reuse recorded commands when the same curve changes to a profile with no plan', async () => {
        const h = await renderReplay({ profileHeaterEvents: null });
        try {
            expect(h.get().plan).toBeNull();
            expect(h.get().available).toBe(false);
            expect(h.get().missingHeatSet).toBe(true);
            await act(async () => h.get().toggle());
            expect(h.writeHeater).not.toHaveBeenCalled();

            await h.rerender({ profileHeaterEvents: undefined });
            expect(h.get().available).toBe(true);
            await act(async () => h.get().toggle());
            expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);

            await h.rerender({ profileHeaterEvents: null });
            expect(h.get().plan).toBeNull();
            expect(h.get().active).toBe(false);
            expect(h.get().overrideInvalid).toBe(false);
            expect(h.writeHeater).toHaveBeenCalledTimes(1);
        } finally {
            await h.unmount();
        }
    });
});

describe('Replay diagnostics preserve control behavior', () => {
    beforeEach(() => {
        vi.spyOn(logger, 'capture').mockImplementation(() => {
            throw new Error('diagnostic unavailable');
        });
    });
    afterEach(() => vi.restoreAllMocks());

    it.each(['timingGap', 'writeFailed'] as const)(
        'preserves %s and explicit resume even when diagnostic capture throws',
        async (reason) => {
            const h = await renderReplay({ sessionId: 'batch-1', lastValidReceivedAtMs: 1000, nowMs: 1000 });
            if (reason === 'writeFailed') h.writeHeater.mockResolvedValueOnce(null);
            await act(async () => h.get().toggle());
            if (reason === 'timingGap') await h.jump({ sessionId: 'batch-1', elapsed: 30 });
            expect(h.get().active).toBe(false);
            expect(h.get().stopReason).toBe(reason);
            expect(h.get().firedCount).toBe(reason === 'writeFailed' ? 0 : 1);
            expect(h.writeHeater).toHaveBeenCalledTimes(1);
            const reports = reason === 'writeFailed' ? 0 : 1;
            if (reports > 0)
                expect(logger.capture).toHaveBeenCalledExactlyOnceWith(
                    expect.objectContaining({ message: expect.stringContaining(`Replay stopped: ${reason}`) }),
                    expect.objectContaining({
                        fingerprint: ['replay-stopped', reason],
                        extra: expect.objectContaining({ sessionId: 'batch-1' }),
                    }),
                );
            else expect(logger.capture).not.toHaveBeenCalled();
            await h.rerender({ elapsed: 31, lastValidReceivedAtMs: 8000, nowMs: 8000 });
            expect(logger.capture).toHaveBeenCalledTimes(reports);
            expect(h.writeHeater).toHaveBeenCalledTimes(1);
            await act(async () => h.get().toggle());
            expect(h.get().active).toBe(true);
            expect(h.get().stopReason).toBeNull();
            expect(h.writeHeater).toHaveBeenCalledTimes(2);
            h.unmount();
        },
    );

    it('keeps a zero step and stops on a nonzero response even when logging throws', async () => {
        const diagnostic = createGasOffDiagnostics();
        diagnostic.updateContext({
            sessionId: 'batch-1',
            roaster: 'giesen_w45a_w60a',
            connectionEpoch: 1,
            connected: true,
            reconnecting: false,
            heaterReadable: true,
            elapsed: 0,
            bt: 180,
            receivedAtMs: null,
            sample: null,
        });
        const send = vi.fn(async (command: ControlCommand) => command);
        send.mockResolvedValueOnce({ heater: 7 });
        const sender = createControlSender({ send, observer: diagnostic });
        const inputs: Partial<ReplayControlInputs> = {
            profileHeaterEvents: [
                { t: 0, bt: 180, heater: 0 },
                { t: 5, bt: 150, heater: 25 },
            ],
            writeHeater: async (value) => {
                sender.queue('heater', value);
                return (await sender.commitNow('replay'))?.heater ?? null;
            },
        };
        const h = await renderReplay(inputs);
        await act(async () => h.get().toggle());
        expect(send).toHaveBeenCalledExactlyOnceWith({ heater: 0 });
        expect(logger.capture).toHaveBeenCalledTimes(1);
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('writeFailed');
        expect(h.get().firedCount).toBe(0);
        await h.rerender({ ...inputs, elapsed: 5 });
        expect(send).toHaveBeenCalledTimes(1);
        expect(h.get().active).toBe(false);
        expect(h.get().firedCount).toBe(0);
        h.unmount();
        diagnostic.reset();
    });

    it.each([0, 79, Number.NaN, Number.POSITIVE_INFINITY, null])(
        'keeps the requested step on an invalid or mismatched response %s',
        async (applied) => {
            const h = await renderReplay();
            h.writeHeater.mockResolvedValueOnce(applied);
            await act(async () => h.get().toggle());
            expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);
            expect(h.get().active).toBe(false);
            expect(h.get().stopReason).toBe('writeFailed');
            expect(h.get().firedCount).toBe(0);
            await h.rerender({ elapsed: 1 });
            expect(h.writeHeater).toHaveBeenCalledTimes(1);
            await act(async () => h.get().toggle());
            expect(h.writeHeater).toHaveBeenLastCalledWith(80);
            expect(h.get().firedCount).toBe(1);
            h.unmount();
        },
    );
});

describe('Replay retries retain step ownership', () => {
    beforeEach(() => vi.useFakeTimers());
    afterEach(() => vi.useRealTimers());

    it('keeps the failed target pending even when the next step becomes eligible', async () => {
        let confirm!: (value: number) => void;
        const retryHeater = vi.fn(
            () =>
                new Promise<number>((resolve) => {
                    confirm = resolve;
                }),
        );
        const inputs: Partial<ReplayControlInputs> = {
            profileHeaterEvents: [
                { t: 0, bt: 180, heater: 80, trigger: 'time' },
                { t: 1, bt: 180, heater: 20, trigger: 'time' },
            ],
            retryHeater,
            connectionEpoch: 1,
        };
        const h = await renderReplay(inputs);
        h.writeHeater.mockResolvedValueOnce(null);
        await act(async () => h.get().toggle());
        await h.rerender({ ...inputs, elapsed: 1 });
        expect(h.get().active).toBe(true);
        expect(h.get().firedCount).toBe(0);
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);
        await act(async () => vi.advanceTimersByTimeAsync(HEATER_RETRY_DELAY_MS));
        expect(retryHeater).toHaveBeenCalledExactlyOnceWith(80);
        expect(h.get().deliveryAttempt).toBe(2);
        expect(h.writeHeater).toHaveBeenCalledTimes(1);
        await act(async () => confirm(80));
        expect(h.writeHeater).toHaveBeenLastCalledWith(20);
        expect(h.get().firedCount).toBe(2);
        h.unmount();
    });

    it('stops and preserves the failed step after all three delivery attempts', async () => {
        const retryHeater = vi.fn(async () => null);
        const h = await renderReplay({ retryHeater });
        h.writeHeater.mockResolvedValueOnce(null);
        await act(async () => h.get().toggle());
        await act(async () => vi.advanceTimersByTimeAsync(HEATER_RETRY_DELAY_MS * 2));
        expect(retryHeater).toHaveBeenCalledTimes(2);
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('writeFailed');
        expect(h.get().firedCount).toBe(0);
        await act(async () => vi.advanceTimersByTimeAsync(60_000));
        expect(retryHeater).toHaveBeenCalledTimes(2);
        h.unmount();
    });

    it.each(['manual', 'pid', 'drop', 'connection', 'observation', 'profile', 'batch', 'unmount'] as const)(
        'cancels a scheduled retry on %s',
        async (boundary) => {
            const retryHeater = vi.fn(async () => 80);
            const inputs = { retryHeater, connectionEpoch: 1 };
            const h = await renderReplay(inputs);
            h.writeHeater.mockResolvedValueOnce(null);
            await act(async () => h.get().toggle());
            if (boundary === 'manual') await act(async () => h.get().stop());
            if (boundary === 'pid') await h.rerender({ ...inputs, pidEngaged: true });
            if (boundary === 'drop') await h.rerender({ ...inputs, roastFinished: true });
            if (boundary === 'connection') await h.rerender({ ...inputs, connectionEpoch: 2, reconnecting: true });
            if (boundary === 'observation') await h.rerender({ ...inputs, observationQuality: 'spike' });
            if (boundary === 'profile') await h.rerender({ ...inputs, referencePoints: [] });
            if (boundary === 'batch') await h.rerender({ ...inputs, roasting: false });
            if (boundary === 'unmount') h.unmount();
            await act(async () => vi.advanceTimersByTimeAsync(60_000));
            expect(retryHeater).not.toHaveBeenCalled();
            if (boundary === 'connection') {
                expect(h.get().active).toBe(true);
                expect(h.get().stopReason).toBeNull();
                expect(h.get().firedCount).toBe(0);
                expect(h.writeHeater).toHaveBeenCalledTimes(1);
                await h.rerender({ ...inputs, connectionEpoch: 2, reconnecting: false });
                expect(h.writeHeater).toHaveBeenCalledTimes(2);
                expect(h.get().firedCount).toBe(1);
            }
            if (boundary !== 'unmount') h.unmount();
        },
    );

    it('ignores a late retry success after manual control takes ownership', async () => {
        let confirm!: (value: number) => void;
        const retryHeater = vi.fn(
            () =>
                new Promise<number>((resolve) => {
                    confirm = resolve;
                }),
        );
        const h = await renderReplay({ retryHeater });
        h.writeHeater.mockResolvedValueOnce(null);
        await act(async () => h.get().toggle());
        await act(async () => vi.advanceTimersByTimeAsync(HEATER_RETRY_DELAY_MS));
        await act(async () => h.get().stop());
        await act(async () => confirm(80));
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('manual');
        expect(h.get().firedCount).toBe(0);
        h.unmount();
    });

    it.each(['success', 'failure'] as const)(
        'keeps Replay and its recovered delivery pending after an old connection retry %s',
        async (outcome) => {
            let finishOldRetry!: () => void;
            let confirmRecoveredWrite!: (value: number) => void;
            const retryHeater = vi.fn(
                () =>
                    new Promise<number>((resolve, reject) => {
                        finishOldRetry = () => {
                            if (outcome === 'success') resolve(80);
                            else reject(new Error('old connection failed'));
                        };
                    }),
            );
            const inputs = { retryHeater, connectionEpoch: 1 };
            const h = await renderReplay(inputs);
            h.writeHeater.mockResolvedValueOnce(null);
            await act(async () => h.get().toggle());
            await act(async () => vi.advanceTimersByTimeAsync(HEATER_RETRY_DELAY_MS));
            expect(retryHeater).toHaveBeenCalledExactlyOnceWith(80);

            await h.rerender({ ...inputs, connectionEpoch: 2, reconnecting: true });
            expect(h.get().active).toBe(true);
            expect(h.get().stopReason).toBeNull();
            expect(h.get().firedCount).toBe(0);
            expect(h.get().deliveryAttempt).toBe(0);
            h.writeHeater.mockImplementationOnce(
                () =>
                    new Promise<number>((resolve) => {
                        confirmRecoveredWrite = resolve;
                    }),
            );
            await h.rerender({ ...inputs, connectionEpoch: 2, reconnecting: false });
            expect(h.writeHeater).toHaveBeenCalledTimes(2);
            expect(h.get().deliveryAttempt).toBe(1);

            await act(async () => finishOldRetry());
            expect(h.get().active).toBe(true);
            expect(h.get().stopReason).toBeNull();
            expect(h.get().firedCount).toBe(0);
            expect(h.get().deliveryAttempt).toBe(1);
            expect(h.writeHeater).toHaveBeenCalledTimes(2);
            await act(async () => confirmRecoveredWrite(80));
            expect(h.get().firedCount).toBe(1);
            expect(h.get().deliveryAttempt).toBe(0);
            expect(retryHeater).toHaveBeenCalledTimes(1);
            h.unmount();
        },
    );
});

describe('#946 gas cutoff regressions', () => {
    it('crosses 192°C once after rejected samples in three consecutive batches', async () => {
        const inputs: Partial<ReplayControlInputs> = {
            referencePoints: [],
            profileHeaterEvents: [
                { t: 0, bt: 180, heater: 80, trigger: 'time' },
                { t: 600, bt: 192, heater: 0, trigger: 'bt' },
            ],
            elapsed: 130,
            liveBt: 191.8,
            confirmedTurningPoint: {},
        };
        const h = await renderReplay(inputs);
        for (let batch = 0; batch < 3; batch++) {
            if (batch > 0) {
                await h.rerender({ ...inputs, roasting: false, roastFinished: true });
                await h.rerender({ ...inputs, roasting: true, roastFinished: false });
            }
            await act(async () => h.get().toggle());
            const sent = h.writeHeater.mock.calls.length;
            expect(h.writeHeater).toHaveBeenLastCalledWith(80);
            await h.rerender({ ...inputs, elapsed: 131, liveBt: 192.2, observationQuality: 'spike' });
            expect(h.writeHeater).toHaveBeenCalledTimes(sent);
            await h.rerender({ ...inputs, elapsed: 132, liveBt: 192.3 });
            expect(h.writeHeater).toHaveBeenCalledTimes(sent + 1);
            expect(h.writeHeater).toHaveBeenLastCalledWith(0);
            expect(h.get().firedCount).toBe(2);
            await h.rerender({ ...inputs, elapsed: 133, liveBt: 192.4 });
            expect(h.writeHeater).toHaveBeenCalledTimes(sent + 1);
        }
        h.unmount();
    });
});

describe('stored reference TP', () => {
    it.each([false, true])('stops on a reference boundary change with savedOnly=%s', async (savedOnly) => {
        const source = savedOnly
            ? {
                  referencePoints: [],
                  profileHeaterEvents: [
                      { t: 0, bt: 180, heater: 80 },
                      { t: 120, bt: 110, heater: 60 },
                      { t: 300, bt: 155, heater: 40 },
                  ],
              }
            : {};
        const h = await renderReplay({ ...source, referenceTpTime: 120, elapsed: 130, liveBt: 100 });
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenLastCalledWith(60);
        expect(h.get().nextEventTrigger).toBe('bt');
        h.writeHeater.mockClear();

        await h.rerender({ ...source, referenceTpTime: 60, elapsed: 130, liveBt: 100 });
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('profileChanged');
        expect(h.get().tpTime).toBe(60);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });
});

describe('Replay state restored on Drop cancel', () => {
    it.each([true, false])('restores the prior On/Off state: %s', async (wasActive) => {
        const h = await renderReplay({ dropBehavior: 'zero' });
        if (wasActive) await act(async () => h.get().toggle());
        await h.rerender({ roastFinished: true, roasting: false, dropBehavior: 'zero' });
        expect(h.get().active).toBe(false);
        h.writeHeater.mockClear();
        await act(async () => {
            h.get().restore(wasActive);
            await h.rerender({
                roastFinished: false,
                roasting: true,
                elapsed: 130,
                liveBt: 120,
                confirmedTurningPoint: {},
            });
        });
        expect(h.get().active).toBe(wasActive);
        if (wasActive) expect(h.writeHeater).toHaveBeenLastCalledWith(60);
        else expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('keeps safety guards when restoring On after a disconnection', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        await h.rerender({ roastFinished: true, roasting: false });
        h.writeHeater.mockClear();
        await act(async () => {
            h.get().restore(true);
            await h.rerender({ roastFinished: false, roasting: true, sidecarConnected: false });
        });
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('disconnected');
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });
});

describe('useReplayControl', () => {
    it('profile confirmation after Drop preserves zero retries', async () => {
        const h = await renderReplay({ dropBehavior: 'zero' });
        await act(async () => h.get().toggle());
        await h.rerender({ dropBehavior: 'zero', roastFinished: true });
        expect(h.writeHeater).toHaveBeenLastCalledWith(0, 'safety');
        await act(async () => h.get().stop('profileChanged'));
        h.writeHeater.mockClear();
        await h.rerender({ dropBehavior: 'zero', roastFinished: true, safeOffUnacknowledged: true });
        expect(h.writeHeater).toHaveBeenCalledWith(0, 'safety');
        h.unmount();
    });
    it('invalid observation cancels queued Replay heater without cancelling manual fan', async () => {
        let resolveFan!: (value: ControlCommand) => void;
        const send = vi.fn(async (value: ControlCommand) => value);
        send.mockImplementationOnce(
            () =>
                new Promise<ControlCommand>((resolve) => {
                    resolveFan = resolve;
                }),
        );
        const sender = createControlSender({ send });
        sender.queue('fan', 40);
        const fan = sender.commitNow('manual');
        const inputs: Partial<ReplayControlInputs> = {
            writeHeater: async (value) => {
                sender.queue('heater', value);
                return (await sender.commitNow('replay'))?.heater ?? null;
            },
            cancelUnsentHeater: () => {
                sender.cancelUnsent({ origin: 'replay', role: 'heater' });
            },
        };
        const h = await renderReplay(inputs);
        await act(async () => h.get().toggle());
        expect(send).toHaveBeenCalledTimes(1);
        await h.rerender({ ...inputs, observationQuality: 'stale', elapsed: 1 });
        await act(async () => {
            resolveFan({ fan: 40 });
            await fan;
        });
        expect(send).toHaveBeenCalledTimes(1);
        expect(h.get().active).toBe(true);
        expect(h.get().stopReason).toBeNull();
        expect(h.get().nextEvent?.heater).toBe(80);
        await h.rerender({ ...inputs, observationQuality: 'valid', elapsed: 2 });
        expect(send).toHaveBeenLastCalledWith({ heater: 80 });
        expect(h.get().nextEvent?.heater).toBe(60);
        h.unmount();
    });

    it.each([80, null])('invalid observations ignore late applied response %s', async (applied) => {
        let resolve!: (value: number | null) => void;
        const h = await renderReplay();
        h.writeHeater.mockImplementationOnce(
            () =>
                new Promise((done) => {
                    resolve = done;
                }),
        );
        await act(async () => h.get().toggle());
        await h.rerender({ observationQuality: 'poll_error', elapsed: 1 });
        await act(async () => resolve(applied));
        expect(h.get().active).toBe(true);
        expect(h.get().stopReason).toBeNull();
        expect(h.get().nextEvent?.heater).toBe(80);
        h.unmount();
    });

    it('healthy precharge observations keep armed Replay ready at Charge', async () => {
        const h = await renderReplay({ roasting: false, lastValidReceivedAtMs: 1_000, nowMs: 1_000 });
        await act(async () => h.get().toggle());
        for (const nowMs of [3_000, 5_000, 7_000, 9_000]) {
            await h.rerender({ roasting: false, lastValidReceivedAtMs: nowMs, nowMs });
        }
        await h.rerender({ roasting: true, lastValidReceivedAtMs: 10_000, nowMs: 10_000 });
        expect(h.get().active).toBe(true);
        expect(h.get().stopReason).toBeNull();
        expect(h.writeHeater).toHaveBeenCalledWith(80);
        h.unmount();
    });

    it.each([{ heaterMax: 10 }, { heaterMin: 50 }])(
        'rejects an entire plan outside machine limits %j',
        async (limits) => {
            const h = await renderReplay(limits);
            expect(h.get().available).toBe(false);
            await act(async () => h.get().toggle());
            expect(h.get().active).toBe(false);
            expect(h.writeHeater).not.toHaveBeenCalled();
            h.unmount();
        },
    );

    it('토글 ON 직후 시간 트리거 이벤트(t=0 초기 화력)가 발화한다', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        expect(h.get().active).toBe(true);
        expect(h.writeHeater).toHaveBeenCalledWith(80);
        h.unmount();
    });

    it('다음 이벤트 trigger는 판정 경로와 같다 — TP 이전/동일은 time, 이후는 bt', async () => {
        const pre = await renderReplay({
            referencePoints: [
                { t: 0, bt: 180, heaterSet: 80 },
                { t: 30, bt: 140, heaterSet: 70 },
                { t: 60, bt: 95, heaterSet: 70 },
                { t: 120, bt: 110, heaterSet: 60 },
            ],
        });
        await act(async () => pre.get().toggle());
        expect(pre.get().nextEvent?.heater).toBe(70);
        expect(pre.get().nextEventTrigger).toBe('time');
        pre.unmount();

        const atTp = await renderReplay({
            referencePoints: [
                { t: 0, bt: 180, heaterSet: 80 },
                { t: 60, bt: 95, heaterSet: 70 },
                { t: 120, bt: 110, heaterSet: 60 },
            ],
        });
        await act(async () => atTp.get().toggle());
        expect(atTp.get().nextEvent?.t).toBe(60);
        expect(atTp.get().nextEventTrigger).toBe('time');
        atTp.unmount();

        const post = await renderReplay();
        await act(async () => post.get().toggle());
        expect(post.get().nextEvent?.heater).toBe(60);
        expect(post.get().nextEventTrigger).toBe('bt');
        post.unmount();
    });

    it('TP 확정 후 레퍼런스 이벤트 BT 도달 시 발화하고, 하강 중에는 안 한다', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        h.writeHeater.mockClear();

        // 하강 중 bt=120 ≥ 이벤트 bt=110 이지만 TP 미확정 → 침묵
        await h.rerender({ liveBt: 120, elapsed: 30, confirmedTurningPoint: null });
        expect(h.writeHeater).not.toHaveBeenCalled();

        // TP 확정 + 도달 → 발화
        await h.rerender({ liveBt: 111, elapsed: 130, confirmedTurningPoint: { fallback: false } });
        expect(h.writeHeater).toHaveBeenCalledWith(60);
        h.unmount();
    });

    it('fallback TP는 BT를 열지 않고, TIME은 이미 발화한 채 실감지 승격 후 BT가 나간다', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledWith(80);
        h.writeHeater.mockClear();

        await h.rerender({ liveBt: 111, elapsed: 130, confirmedTurningPoint: { fallback: true } });
        expect(h.writeHeater).not.toHaveBeenCalled();
        expect(h.get().active).toBe(true);
        expect(h.get().nextEvent?.t).toBe(120);
        expect(h.get().confirmedTurningPoint?.fallback).toBe(true);

        await h.rerender({ liveBt: 111, elapsed: 135, confirmedTurningPoint: { fallback: false } });
        expect(h.writeHeater).toHaveBeenCalledWith(60);
        h.unmount();
    });

    it('reconnecting 동안은 이벤트를 소비하지 않는다 — 복구 후 밀린 이벤트를 한 번에 따라잡는다', async () => {
        // t=30 시간축 이벤트 — 링크 복구 대기 중 elapsed만 흐르는 동안 409로 버려지면 안 된다
        const pts: ReplayPoint[] = [
            { t: 0, bt: 180, heaterSet: 80 },
            { t: 30, bt: 140, heaterSet: 70 },
            { t: 60, bt: 95, heaterSet: 70 },
            { t: 300, bt: 155, heaterSet: 40 },
        ];
        const h = await renderReplay({ referencePoints: pts, connectionEpoch: 1 });
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledWith(80);
        await h.rerender({ referencePoints: pts, elapsed: 1, liveBt: 170, reconnecting: true, connectionEpoch: 2 });
        await h.rerender({ referencePoints: pts, elapsed: 31, liveBt: 140, reconnecting: true, connectionEpoch: 3 });
        await h.rerender({ referencePoints: pts, elapsed: 35, liveBt: 140, reconnecting: true, connectionEpoch: 3 });
        expect(h.writeHeater).toHaveBeenCalledTimes(1);
        expect(h.get().active).toBe(true);
        expect(h.get().stopReason).toBeNull();
        expect(h.get().nextEvent?.heater).toBe(70);
        await h.rerender({ referencePoints: pts, elapsed: 36, liveBt: 138, reconnecting: false, connectionEpoch: 3 });
        expect(h.writeHeater).toHaveBeenLastCalledWith(70);
        expect(h.writeHeater).toHaveBeenCalledTimes(2);
        h.unmount();
    });

    it('roasting이 아니면 판정하지 않는다', async () => {
        const h = await renderReplay({ roasting: false, elapsed: 10 });
        await act(async () => h.get().toggle());
        expect(h.get().active).toBe(true);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('PID가 켜지면 즉시 중지된다', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        await h.rerender({ pidEngaged: true });
        expect(h.get().active).toBe(false);
        h.unmount();
    });

    it('연결 끊김 / 배출 시 중지된다', async () => {
        for (const cut of [{ sidecarConnected: false }, { roastFinished: true }]) {
            const h = await renderReplay();
            await act(async () => h.get().toggle());
            await h.rerender(cut);
            expect(h.get().active).toBe(false);
            h.unmount();
        }
    });

    it('Drop-zero retry signal does not stop ordinary Replay', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        await h.rerender({ safeOffUnacknowledged: true });
        expect(h.get().active).toBe(true);
        expect(h.get().blocked).toBe(false);
        expect(h.writeHeater).not.toHaveBeenCalledWith(0, 'safety');
        h.unmount();
    });

    it('중지 조건과 새 샘플이 같은 커밋에 오면 쓰지 않는다 — stale write 회귀', async () => {
        // PID·연결·제어 권한은 새 liveBt와 같은 커밋에 바뀔 수 있다.
        // setActive(false)는 다음 렌더에나 반영되므로 판정 effect의 stopCause 가드가 막아야 한다.
        for (const cut of [{ pidEngaged: true }, { sidecarConnected: false }, { heaterWritable: false }]) {
            const h = await renderReplay();
            await act(async () => h.get().toggle()); // t=0 이벤트 발화
            h.writeHeater.mockClear();
            await h.rerender({ ...cut, liveBt: 111, elapsed: 130, confirmedTurningPoint: { fallback: false } });
            expect(h.get().active).toBe(false);
            expect(h.writeHeater).not.toHaveBeenCalled();
            h.unmount();
        }
    });

    it('PID가 켜져 있으면 blocked=true — UI가 체크박스를 disabled로 보여야 한다', async () => {
        const h = await renderReplay({ pidEngaged: true });
        expect(h.get().blocked).toBe(true);
        await act(async () => h.get().toggle());
        expect(h.get().active).toBe(false);
        h.unmount();
    });

    it('stop() — 수동 슬라이더 개입 — 꺼진 동안은 이벤트가 발화하지 않는다', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        h.writeHeater.mockClear();
        await act(async () => h.get().stop());
        await h.rerender({ liveBt: 160, elapsed: 400, confirmedTurningPoint: { fallback: false } });
        expect(h.get().active).toBe(false);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('stop(profileChanged)는 수동이 아니라 프로파일 변경 사유를 남긴다', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        await act(async () => h.get().stop('profileChanged'));
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('profileChanged');
        h.unmount();
    });

    it('수동 중지 후 다시 켜면 현재 레퍼런스 화력을 복원하고 이어간다', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle()); // t=0 h=80, index=1
        h.writeHeater.mockClear();
        await act(async () => h.get().stop());

        // 다음 BT 이벤트(110°) 전에도 수동 화력을 현재 레퍼런스 값으로 복원한다.
        await act(async () => h.get().toggle());
        expect(h.get().active).toBe(true);
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(80);
        h.writeHeater.mockClear();

        await h.rerender({ liveBt: 111, elapsed: 130, confirmedTurningPoint: { fallback: false } });
        expect(h.writeHeater).toHaveBeenCalledTimes(1);
        expect(h.writeHeater).toHaveBeenCalledWith(60);
        expect(h.writeHeater).not.toHaveBeenCalledWith(80);
        h.unmount();
    });

    it.each([30, 50])('TP 이전 %s초 시작·재개는 마지막 시간 이벤트 하나만 적용한다', async (elapsed) => {
        const h = await renderReplay({
            elapsed,
            referencePoints: [
                { t: 15, bt: 160, heaterSet: 70 },
                { t: 45, bt: 110, heaterSet: 60 },
                { t: 60, bt: 95, heaterSet: 60 },
                { t: 120, bt: 110, heaterSet: 50 },
            ],
        });
        const expected = elapsed < 45 ? 70 : 60;
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(expected);
        await act(async () => h.get().toggle());
        h.writeHeater.mockClear();
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(expected);
        h.unmount();
    });

    it.each([160, 140])('전체 소진 후 BT %s에서 재개하면 현재 조건으로 다시 맞춘다', async (liveBt) => {
        const inputs = { elapsed: 400, liveBt: 160, confirmedTurningPoint: { fallback: false } };
        const h = await renderReplay(inputs);
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(40);
        expect(h.get().nextEvent).toBeNull();
        await act(async () => h.get().stop());
        await h.rerender({ ...inputs, liveBt });
        h.writeHeater.mockClear();
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(liveBt >= 155 ? 40 : 60);
        h.unmount();
    });

    it('재개 관측 보류 후 최신 BT로 동기화한다', async () => {
        const inputs = { elapsed: 200, liveBt: 120, confirmedTurningPoint: { fallback: false } };
        const h = await renderReplay(inputs);
        await act(async () => h.get().toggle());
        await act(async () => h.get().stop());
        h.writeHeater.mockClear();
        await h.rerender({ ...inputs, observationQuality: 'stale' });
        await act(async () => h.get().toggle());
        expect(h.writeHeater).not.toHaveBeenCalled();
        await h.rerender({ ...inputs, liveBt: 160, elapsed: 201 });
        expect(h.writeHeater).toHaveBeenCalledExactlyOnceWith(40);
        h.unmount();
    });

    it('첫 이벤트 이전에 시작·재개해도 화력을 쓰지 않는다', async () => {
        const h = await renderReplay({ referencePoints: POINTS.map((p) => ({ ...p, t: p.t + 15 })) });
        await act(async () => h.get().toggle());
        await act(async () => h.get().stop());
        await act(async () => h.get().toggle());
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('레퍼런스가 바뀌면 재생이 중지되고 인덱스가 초기화된다', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        await h.rerender({
            referencePoints: [...POINTS.map((p) => ({ ...p, heaterSet: (p.heaterSet ?? 0) + 5 }))],
        });
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('profileChanged');
        h.unmount();
    });

    it('레퍼런스 교체 커밋에서 옛 인덱스로 새 계획을 판정하지 않는다 — stale write 회귀', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle()); // t=0 이벤트 발화, index=1
        h.writeHeater.mockClear();
        // 교체와 동시에 새 계획의 남은 이벤트가 전부 발화 가능한 조건을 준다.
        // 리셋이 effect였다면 판정 effect가 stale active로 한 번 실행돼 catch-up 쓰기가 나간다.
        await h.rerender({
            referencePoints: POINTS.map((p) => ({ ...p, heaterSet: (p.heaterSet ?? 0) + 5 })),
            liveBt: 160,
            elapsed: 400,
            confirmedTurningPoint: { fallback: false },
        });
        expect(h.get().active).toBe(false);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('자동 중지 시 사유가 남고, 다시 켜면 지워진다', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        await h.rerender({ pidEngaged: true });
        expect(h.get().stopReason).toBe('pid');
        await h.rerender({ pidEngaged: false });
        await act(async () => h.get().toggle());
        expect(h.get().active).toBe(true);
        expect(h.get().stopReason).toBeNull();
        h.unmount();
    });

    it('stop()은 active일 때만 manual 사유를 남기고, 직접 토글 OFF는 사유가 없다', async () => {
        const h = await renderReplay();
        // 비활성 상태의 슬라이더 조작(stop 호출)은 사유를 만들지 않는다
        await act(async () => h.get().stop());
        expect(h.get().stopReason).toBeNull();
        await act(async () => h.get().toggle());
        await act(async () => h.get().stop());
        expect(h.get().stopReason).toBe('manual');
        await act(async () => h.get().toggle());
        await act(async () => h.get().toggle()); // 직접 OFF
        expect(h.get().stopReason).toBeNull();
        h.unmount();
    });

    it('이전 배치에서 이벤트를 소진해도 새 배치가 시작되면 처음부터 재생한다', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        // 배치 1: 늦은 시각 + 고온으로 전 이벤트 소진
        await h.rerender({ liveBt: 210, elapsed: 650, confirmedTurningPoint: { fallback: false } });
        expect(h.get().nextEvent).toBeNull();
        // 배출 → 종료
        await h.rerender({
            liveBt: 210,
            elapsed: 660,
            confirmedTurningPoint: { fallback: false },
            roastFinished: true,
            roasting: false,
        });
        // 배치 2: 같은 레퍼런스로 새로 시작
        await h.rerender({ liveBt: 180, elapsed: 0, confirmedTurningPoint: null });
        h.writeHeater.mockClear();
        await act(async () => h.get().toggle());
        expect(h.get().active).toBe(true);
        expect(h.writeHeater).toHaveBeenCalledWith(80); // 초기 화력 이벤트가 다시 발화
        h.unmount();
    });

    it('배치 종료 후 차지 전에 토글해도 stale index가 "완료"로 보이지 않는다', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        // 배치 1: 전 이벤트 소진 → 배출로 종료
        await h.rerender({ liveBt: 210, elapsed: 650, confirmedTurningPoint: { fallback: false } });
        await h.rerender({
            liveBt: 210,
            elapsed: 660,
            confirmedTurningPoint: { fallback: false },
            roastFinished: true,
            roasting: false,
        });
        // 차지 전(standby/preheat)에 미리 켠다 — 하강 에지에서 index가 리셋됐어야 한다
        await h.rerender({ liveBt: 180, elapsed: 0, confirmedTurningPoint: null, roasting: false });
        await act(async () => h.get().toggle());
        expect(h.get().active).toBe(true);
        expect(h.get().nextEvent).not.toBeNull();
        expect(h.get().stopReason).toBeNull();
        h.unmount();
    });

    describe('배출 시 화력 정책 (#316) — pidDropBehavior 공용', () => {
        // 실제 흐름: Drop 마크 시점에 phase는 아직 'roasting'이다(endRoast까지 유지).
        const dropMarked = {
            liveBt: 205,
            elapsed: 650,
            confirmedTurningPoint: { fallback: false },
            roastFinished: true,
        };

        it('zero: 재생 중 배출되면 즉시 heater 0을 쓴다 — 반복 커밋에도 한 번만', async () => {
            const h = await renderReplay({ dropBehavior: 'zero' });
            await act(async () => h.get().toggle());
            h.writeHeater.mockClear();
            await h.rerender({ dropBehavior: 'zero', ...dropMarked });
            expect(h.get().active).toBe(false);
            expect(h.writeHeater).toHaveBeenCalledWith(0, 'safety');
            await h.rerender({ dropBehavior: 'zero', ...dropMarked, liveBt: 200 });
            expect(h.writeHeater).toHaveBeenCalledTimes(1);
            h.unmount();
        });

        it('hold: 배출 시 아무 write도 하지 않는다 — 설정으로 선택된 잔류', async () => {
            const h = await renderReplay({ dropBehavior: 'hold' });
            await act(async () => h.get().toggle());
            h.writeHeater.mockClear();
            await h.rerender({ dropBehavior: 'hold', ...dropMarked });
            expect(h.get().active).toBe(false);
            expect(h.writeHeater).not.toHaveBeenCalled();
            h.unmount();
        });

        it('zero: 기기가 안 따라오면(unacknowledged) 다시 쓴다 — safe-off 재시도', async () => {
            const h = await renderReplay({ dropBehavior: 'zero' });
            await act(async () => h.get().toggle());
            await h.rerender({ dropBehavior: 'zero', ...dropMarked });
            h.writeHeater.mockClear();
            await h.rerender({ dropBehavior: 'zero', ...dropMarked, safeOffUnacknowledged: true });
            expect(h.writeHeater).toHaveBeenCalledWith(0, 'safety');
            h.unmount();
        });

        it('zero: End Roast 확정(roasting 하강) 후에도 재시도가 살아 있다', async () => {
            // Drop(roasting 유지) → 몇 초 뒤 End Roast 확정이 실제 2단계 흐름이다.
            // roasting 에지에서 재시도 상태를 지우면 이 흐름에서 safe-off가 죽는다.
            const h = await renderReplay({ dropBehavior: 'zero' });
            await act(async () => h.get().toggle());
            await h.rerender({ dropBehavior: 'zero', ...dropMarked });
            await h.rerender({ dropBehavior: 'zero', ...dropMarked, roasting: false });
            h.writeHeater.mockClear();
            await h.rerender({ dropBehavior: 'zero', ...dropMarked, roasting: false, safeOffUnacknowledged: true });
            expect(h.writeHeater).toHaveBeenCalledWith(0, 'safety');
            h.unmount();
        });

        it('zero: 새 배치가 시작되면 재시도를 멈춘다 — 이전 배치 정책이 새 배치 화력을 덮지 않는다', async () => {
            const h = await renderReplay({ dropBehavior: 'zero' });
            await act(async () => h.get().toggle());
            await h.rerender({ dropBehavior: 'zero', ...dropMarked });
            await h.rerender({ dropBehavior: 'zero', ...dropMarked, roasting: false });
            // 새 배치 차지
            await h.rerender({ dropBehavior: 'zero', liveBt: 180, elapsed: 0, confirmedTurningPoint: null });
            h.writeHeater.mockClear();
            await h.rerender({
                dropBehavior: 'zero',
                liveBt: 180,
                elapsed: 5,
                confirmedTurningPoint: null,
                safeOffUnacknowledged: true,
            });
            expect(h.writeHeater).not.toHaveBeenCalled();
            h.unmount();
        });

        it('zero: 수동 슬라이더 개입(stop)은 재시도를 취소한다 — 화력 소유권은 사람에게 넘어간다', async () => {
            const h = await renderReplay({ dropBehavior: 'zero' });
            await act(async () => h.get().toggle());
            await h.rerender({ dropBehavior: 'zero', ...dropMarked });
            await act(async () => h.get().stop());
            h.writeHeater.mockClear();
            await h.rerender({ dropBehavior: 'zero', ...dropMarked, safeOffUnacknowledged: true });
            expect(h.writeHeater).not.toHaveBeenCalled();
            h.unmount();
        });

        it('zero: 배출 전에 수동 중지된 상태였으면 쓰지 않는다 — 재생이 화력을 잡고 있던 경우만', async () => {
            const h = await renderReplay({ dropBehavior: 'zero' });
            await act(async () => h.get().toggle());
            await act(async () => h.get().stop());
            h.writeHeater.mockClear();
            await h.rerender({ dropBehavior: 'zero', ...dropMarked });
            expect(h.writeHeater).not.toHaveBeenCalled();
            h.unmount();
        });

        it('zero: 배출 시점에 끊겨 있어도 write를 시도한다 — 실패는 토스트/Sentry로 관측된다', async () => {
            const h = await renderReplay({ dropBehavior: 'zero' });
            await act(async () => h.get().toggle());
            h.writeHeater.mockClear();
            await h.rerender({ dropBehavior: 'zero', ...dropMarked, sidecarConnected: false });
            expect(h.writeHeater).toHaveBeenCalledWith(0, 'safety');
            h.unmount();
        });

        it('zero: Drop 언토글 후 unack이어도 0 재시도 없음 — 재개된 재생을 덮지 않는다', async () => {
            const h = await renderReplay({ dropBehavior: 'zero' });
            await act(async () => h.get().toggle());
            h.writeHeater.mockClear();
            await h.rerender({ dropBehavior: 'zero', ...dropMarked });
            expect(h.writeHeater).toHaveBeenCalledWith(0, 'safety');
            expect(h.writeHeater).toHaveBeenCalledTimes(1);

            // un-drop. unack는 아직 false — 같은 커밋에서 retry effect가 stale safeOffIssued로
            // 한 번 더 쓰는 레이스를 피하고, 다음 렌더의 유지된 unack으로 재시도를 검증한다.
            await h.rerender({
                dropBehavior: 'zero',
                liveBt: 205,
                elapsed: 650,
                confirmedTurningPoint: { fallback: false },
                roastFinished: false,
            });
            h.writeHeater.mockClear();
            await h.rerender({
                dropBehavior: 'zero',
                liveBt: 205,
                elapsed: 651,
                confirmedTurningPoint: { fallback: false },
                roastFinished: false,
                safeOffUnacknowledged: true,
            });
            expect(h.writeHeater).not.toHaveBeenCalled();

            await h.rerender({
                dropBehavior: 'zero',
                liveBt: 205,
                elapsed: 652,
                confirmedTurningPoint: { fallback: false },
                roastFinished: false,
            });
            await act(async () => h.get().toggle());
            expect(h.writeHeater).toHaveBeenCalled();
            expect(h.writeHeater).not.toHaveBeenCalledWith(0);
            expect(h.writeHeater).not.toHaveBeenCalledWith(0, 'safety');
            h.unmount();
        });
    });

    it('heater 기록이 없는 레퍼런스(합성)에서는 available=false, 토글해도 켜지지 않는다', async () => {
        const h = await renderReplay({
            referencePoints: POINTS.map((p) => ({ ...p, heater: p.heaterSet ?? 80, heaterSet: null })),
        });
        expect(h.get().available).toBe(false);
        expect(h.get().missingHeatSet).toBe(true);
        expect(h.get().referenceLoading).toBe(false);
        await act(async () => h.get().toggle());
        expect(h.get().active).toBe(false);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });

    it('referencePoints null이면 로딩으로 보고 이전 계획을 쓰지 않는다', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        expect(h.get().active).toBe(true);
        h.writeHeater.mockClear();
        await h.rerender({ referencePoints: null });
        expect(h.get().active).toBe(false);
        expect(h.get().referenceLoading).toBe(true);
        expect(h.get().missingHeatSet).toBe(false);
        expect(h.get().available).toBe(false);
        expect(h.writeHeater).not.toHaveBeenCalled();
        await act(async () => h.get().toggle());
        expect(h.get().active).toBe(false);
        h.unmount();
    });

    it('다른 기종 기록(machine mismatch)이면 available=false, 토글해도 켜지지 않는다', async () => {
        const h = await renderReplay({ referenceMachineMismatch: true });
        expect(h.get().available).toBe(false);
        expect(h.get().machineMismatch).toBe(true);
        await act(async () => h.get().toggle());
        expect(h.get().active).toBe(false);
        expect(h.writeHeater).not.toHaveBeenCalled();
        h.unmount();
    });
    it('elapsed가 크게 점프하면(webview 스로틀 복귀) 밀린 이벤트를 쓰지 않고 timingGap으로 멈춘다 (#313)', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        h.writeHeater.mockClear();
        await h.rerender({ liveBt: 150, elapsed: 30 });
        // 5분 동안 JS가 멈췄다 — 복귀 렌더는 TP 확정·BT 도달 상태지만 write 없이 중지
        await h.jump({ liveBt: 160, elapsed: 330, confirmedTurningPoint: { fallback: false } });
        expect(h.writeHeater).not.toHaveBeenCalled();
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('timingGap');
        // 사람이 다시 켜면 남은 이벤트부터 이어간다
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledWith(40);
        h.unmount();
    });

    it('lookback 자동 차지로 elapsed가 0보다 크게 시작해도 오중지하지 않는다', async () => {
        const h = await renderReplay({ roasting: false, elapsed: 0 });
        await h.rerender({ roasting: true, elapsed: 45 });
        await act(async () => h.get().toggle());
        expect(h.get().active).toBe(true);
        expect(h.get().stopReason).toBeNull();
        h.unmount();
    });
    it('/control 실패 시 이벤트를 소진하지 않고 writeFailed로 멈춘다 — 재개하면 같은 이벤트부터 (#312)', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        h.writeHeater.mockClear();
        h.writeHeater.mockResolvedValueOnce(null);
        await h.rerender({ liveBt: 111, elapsed: 130, confirmedTurningPoint: { fallback: false } });
        expect(h.writeHeater).toHaveBeenCalledTimes(1);
        expect(h.writeHeater).toHaveBeenCalledWith(60);
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('writeFailed');
        // 실측이 우연히 목표와 같아도 실패는 숨겨지지 않는다 — 다시 켜면 60부터 재발화
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenLastCalledWith(60);
        expect(h.get().nextEvent?.heater).toBe(40);
        h.unmount();
    });

    describe('무효 관측 중 일반 이벤트 보류 (R05)', () => {
        const timePts: ReplayPoint[] = [
            { t: 0, bt: 180, heaterSet: 80 },
            { t: 30, bt: 140, heaterSet: 70 },
            { t: 60, bt: 95, heaterSet: 70 },
            { t: 300, bt: 155, heaterSet: 40 },
        ];

        it.each(['stale', 'null', 'spike', 'poll_error'] as const)(
            '%s + TIME 충족이어도 write 없고 index·active를 유지한다',
            async (quality) => {
                const h = await renderReplay({ referencePoints: timePts });
                await act(async () => h.get().toggle());
                expect(h.writeHeater).toHaveBeenCalledWith(80);
                await h.rerender({ referencePoints: timePts, elapsed: 26, liveBt: 150 });
                h.writeHeater.mockClear();
                await h.jump({
                    referencePoints: timePts,
                    elapsed: 31,
                    liveBt: 140,
                    observationQuality: quality,
                });
                expect(h.writeHeater).not.toHaveBeenCalled();
                expect(h.get().active).toBe(true);
                expect(h.get().observationHold).toBe(true);
                expect(h.get().nextEvent?.heater).toBe(70);
                h.unmount();
            },
        );

        it('null 관측 + BT 충족이어도 write 없다', async () => {
            const h = await renderReplay();
            await act(async () => h.get().toggle());
            h.writeHeater.mockClear();
            await h.rerender({ liveBt: 100, elapsed: 125, confirmedTurningPoint: { fallback: false } });
            await h.jump({
                liveBt: 111,
                elapsed: 130,
                confirmedTurningPoint: { fallback: false },
                observationQuality: 'null',
            });
            expect(h.writeHeater).not.toHaveBeenCalled();
            expect(h.get().active).toBe(true);
            expect(h.get().nextEvent?.heater).toBe(60);
            h.unmount();
        });

        it('무효 관측 중 elapsed 틱만으로 TIME을 쓰지 않는다', async () => {
            const h = await renderReplay({ referencePoints: timePts });
            await act(async () => h.get().toggle());
            await h.rerender({ referencePoints: timePts, elapsed: 25, liveBt: 150 });
            await h.rerender({
                referencePoints: timePts,
                elapsed: 25,
                liveBt: 150,
                observationQuality: 'stale',
            });
            h.writeHeater.mockClear();
            await h.rerender({
                referencePoints: timePts,
                elapsed: 31,
                liveBt: 150,
                observationQuality: 'stale',
            });
            expect(h.writeHeater).not.toHaveBeenCalled();
            expect(h.get().observationHold).toBe(true);
            expect(h.get().nextEvent?.heater).toBe(70);
            h.unmount();
        });

        it('invalid 전환과 threshold가 같은 커밋이면 낡은 정상 상태로 쓰지 않는다', async () => {
            const h = await renderReplay({ referencePoints: timePts });
            await act(async () => h.get().toggle());
            await h.rerender({ referencePoints: timePts, elapsed: 26, liveBt: 150 });
            h.writeHeater.mockClear();
            await h.jump({
                referencePoints: timePts,
                elapsed: 30,
                liveBt: 140,
                observationQuality: 'stale',
            });
            expect(h.writeHeater).not.toHaveBeenCalled();
            expect(h.get().active).toBe(true);
            expect(h.get().nextEvent?.heater).toBe(70);
            h.unmount();
        });

        it('정상 관측 복귀 후 밀린 이벤트를 catch-up하고 순서를 유지한다', async () => {
            const h = await renderReplay({ referencePoints: timePts });
            await act(async () => h.get().toggle());
            await h.rerender({ referencePoints: timePts, elapsed: 26, liveBt: 150 });
            await h.jump({
                referencePoints: timePts,
                elapsed: 31,
                liveBt: 140,
                observationQuality: 'stale',
            });
            expect(h.get().nextEvent?.heater).toBe(70);
            h.writeHeater.mockClear();
            await h.rerender({
                referencePoints: timePts,
                elapsed: 32,
                liveBt: 138,
                observationQuality: 'valid',
            });
            expect(h.writeHeater).toHaveBeenCalledWith(70);
            expect(h.get().observationHold).toBe(false);
            expect(h.get().active).toBe(true);
            expect(h.get().nextEvent?.heater).toBe(40);
            h.unmount();
        });

        it('DROP zero는 무효 관측 gate에 막히지 않는다', async () => {
            const h = await renderReplay({ dropBehavior: 'zero' });
            await act(async () => h.get().toggle());
            h.writeHeater.mockClear();
            await h.rerender({
                dropBehavior: 'zero',
                liveBt: 205,
                elapsed: 650,
                confirmedTurningPoint: { fallback: false },
                roastFinished: true,
                observationQuality: 'stale',
            });
            expect(h.get().active).toBe(false);
            expect(h.writeHeater).toHaveBeenCalledWith(0, 'safety');
            h.unmount();
        });

        it('DROP zero는 관측 없음(null)에도 막히지 않는다', async () => {
            const h = await renderReplay({ dropBehavior: 'zero' });
            await act(async () => h.get().toggle());
            h.writeHeater.mockClear();
            await h.rerender({
                dropBehavior: 'zero',
                liveBt: 205,
                elapsed: 650,
                confirmedTurningPoint: { fallback: false },
                roastFinished: true,
                observationQuality: null,
            });
            expect(h.get().active).toBe(false);
            expect(h.writeHeater).toHaveBeenCalledWith(0, 'safety');
            h.unmount();
        });

        it('관측 없음(null) + 이전 BT로 켜도 write 없다', async () => {
            const h = await renderReplay({ observationQuality: null, liveBt: 180, elapsed: 0 });
            await act(async () => h.get().toggle());
            expect(h.writeHeater).not.toHaveBeenCalled();
            expect(h.get().active).toBe(true);
            expect(h.get().observationHold).toBe(true);
            expect(h.get().nextEvent?.heater).toBe(80);
            h.unmount();
        });

        it('unknown(null) 상태에서 elapsed만 흘러도 TIME을 쓰지 않는다', async () => {
            const h = await renderReplay({
                referencePoints: timePts,
                observationQuality: null,
                liveBt: 180,
            });
            await act(async () => h.get().toggle());
            await h.rerender({
                referencePoints: timePts,
                observationQuality: null,
                liveBt: 180,
                elapsed: 31,
            });
            expect(h.writeHeater).not.toHaveBeenCalled();
            expect(h.get().active).toBe(true);
            expect(h.get().observationHold).toBe(true);
            expect(h.get().nextEvent?.heater).toBe(80);
            h.unmount();
        });

        it('장비/사이드카 generation 초기화(관측 null, 표시 BT 유지) 후 첫 valid에서만 발화한다', async () => {
            const h = await renderReplay({ referencePoints: timePts });
            await act(async () => h.get().toggle());
            expect(h.writeHeater).toHaveBeenCalledWith(80);
            await h.rerender({ referencePoints: timePts, elapsed: 26, liveBt: 150 });
            h.writeHeater.mockClear();
            await h.jump({
                referencePoints: timePts,
                elapsed: 31,
                liveBt: 150,
                observationQuality: null,
            });
            expect(h.writeHeater).not.toHaveBeenCalled();
            expect(h.get().observationHold).toBe(true);
            expect(h.get().nextEvent?.heater).toBe(70);
            await h.rerender({
                referencePoints: timePts,
                elapsed: 32,
                liveBt: 138,
                observationQuality: 'valid',
            });
            expect(h.writeHeater).toHaveBeenCalledWith(70);
            expect(h.get().observationHold).toBe(false);
            expect(h.get().active).toBe(true);
            expect(h.get().nextEvent?.heater).toBe(40);
            h.unmount();
        });
    });

    it('write 응답 대기 중 새 샘플은 같은 이벤트를 다시 쓰지 않는다', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        h.writeHeater.mockClear();
        let resolve!: (applied: number | null) => void;
        h.writeHeater.mockImplementationOnce(() => new Promise<number | null>((r) => (resolve = r)));
        await h.rerender({ liveBt: 111, elapsed: 130, confirmedTurningPoint: { fallback: false } });
        await h.rerender({ liveBt: 112, elapsed: 131, confirmedTurningPoint: { fallback: false } });
        expect(h.writeHeater).toHaveBeenCalledTimes(1);
        await act(async () => resolve(60));
        expect(h.get().nextEvent?.heater).toBe(40);
        h.unmount();
    });

    describe('중단된 실행의 늦은 응답 무효화 (#368 R02)', () => {
        it('write pending → OFF → 늦은 성공: OFF 유지, 재개해도 같은 이벤트를 다시 쓴다', async () => {
            const h = await renderReplay();
            let resolveWrite!: (applied: number | null) => void;
            h.writeHeater.mockImplementationOnce(() => new Promise<number | null>((r) => (resolveWrite = r)));
            await act(async () => h.get().toggle());
            expect(h.writeHeater).toHaveBeenCalledWith(80);
            await act(async () => h.get().toggle());
            expect(h.get().active).toBe(false);
            expect(h.get().stopReason).toBeNull();

            await act(async () => resolveWrite(80));
            expect(h.get().active).toBe(false);
            expect(h.get().stopReason).toBeNull();

            h.writeHeater.mockClear();
            await act(async () => h.get().toggle());
            expect(h.get().active).toBe(true);
            expect(h.writeHeater).toHaveBeenCalledWith(80);
            expect(h.writeHeater).not.toHaveBeenCalledWith(60);
            h.unmount();
        });

        it('write pending → 수동 중단 → 늦은 실패: writeFailed가 manual을 덮지 않는다', async () => {
            const h = await renderReplay();
            let resolveWrite!: (applied: number | null) => void;
            h.writeHeater.mockImplementationOnce(() => new Promise<number | null>((r) => (resolveWrite = r)));
            await act(async () => h.get().toggle());
            await act(async () => h.get().stop());
            expect(h.get().active).toBe(false);
            expect(h.get().stopReason).toBe('manual');

            await act(async () => resolveWrite(null));
            expect(h.get().active).toBe(false);
            expect(h.get().stopReason).toBe('manual');
            h.unmount();
        });

        it('write pending → PID 중단 → 늦은 실패: writeFailed가 pid를 덮지 않는다', async () => {
            const h = await renderReplay();
            let resolveWrite!: (applied: number | null) => void;
            h.writeHeater.mockImplementationOnce(() => new Promise<number | null>((r) => (resolveWrite = r)));
            await act(async () => h.get().toggle());
            await h.rerender({ pidEngaged: true });
            expect(h.get().active).toBe(false);
            expect(h.get().stopReason).toBe('pid');

            await act(async () => resolveWrite(null));
            expect(h.get().active).toBe(false);
            expect(h.get().stopReason).toBe('pid');
            h.unmount();
        });

        it('write pending → PID 중단 → 늦은 성공: index를 소비하지 않는다', async () => {
            const h = await renderReplay();
            let resolveWrite!: (applied: number | null) => void;
            h.writeHeater.mockImplementationOnce(() => new Promise<number | null>((r) => (resolveWrite = r)));
            await act(async () => h.get().toggle());
            await h.rerender({ pidEngaged: true });
            expect(h.get().stopReason).toBe('pid');

            await act(async () => resolveWrite(80));
            expect(h.get().active).toBe(false);
            expect(h.get().stopReason).toBe('pid');

            await h.rerender({ pidEngaged: false });
            h.writeHeater.mockClear();
            await act(async () => h.get().toggle());
            expect(h.writeHeater).toHaveBeenCalledWith(80);
            h.unmount();
        });

        it('OFF→ON 후 옛 응답이 새 요청의 writing을 해제하거나 index를 소비하지 않는다', async () => {
            const h = await renderReplay();
            let resolveOld!: (applied: number | null) => void;
            let resolveNew!: (applied: number | null) => void;
            h.writeHeater
                .mockImplementationOnce(() => new Promise<number | null>((r) => (resolveOld = r)))
                .mockImplementationOnce(() => new Promise<number | null>((r) => (resolveNew = r)));
            await act(async () => h.get().toggle());
            await act(async () => h.get().toggle());
            await act(async () => h.get().toggle());
            expect(h.writeHeater).toHaveBeenCalledTimes(2);
            expect(h.get().active).toBe(true);
            expect(h.get().nextEvent?.heater).toBe(80);

            await act(async () => resolveOld(80));
            expect(h.get().active).toBe(true);
            expect(h.get().nextEvent?.heater).toBe(80);

            await h.rerender({ liveBt: 180, elapsed: 1 });
            expect(h.writeHeater).toHaveBeenCalledTimes(2);

            await act(async () => resolveNew(80));
            expect(h.get().nextEvent?.heater).toBe(60);
            h.unmount();
        });

        it('현재 실행에서 정상 완료된 요청은 인덱스를 정확히 한 번 전진한다', async () => {
            const h = await renderReplay();
            let resolveWrite!: (applied: number | null) => void;
            h.writeHeater.mockImplementationOnce(() => new Promise<number | null>((r) => (resolveWrite = r)));
            await act(async () => h.get().toggle());
            expect(h.get().nextEvent?.heater).toBe(80);
            await h.rerender({ liveBt: 180, elapsed: 1 });
            expect(h.writeHeater).toHaveBeenCalledTimes(1);

            await act(async () => resolveWrite(80));
            expect(h.get().active).toBe(true);
            expect(h.get().nextEvent?.heater).toBe(60);

            await h.rerender({ liveBt: 180, elapsed: 2 });
            expect(h.writeHeater).toHaveBeenCalledTimes(1);
            expect(h.get().nextEvent?.heater).toBe(60);
            h.unmount();
        });
    });

    describe('중단 시 미전송 heater 취소 연결 (#368 R03)', () => {
        it('toggle OFF / 수동 / PID / 프로파일·배치에서 cancelUnsentHeater를 호출한다', async () => {
            const h = await renderReplay();
            await act(async () => h.get().toggle());
            h.cancelUnsentHeater.mockClear();
            await act(async () => h.get().toggle());
            expect(h.cancelUnsentHeater).toHaveBeenCalled();
            h.unmount();

            const manual = await renderReplay();
            await act(async () => manual.get().toggle());
            manual.cancelUnsentHeater.mockClear();
            await act(async () => manual.get().stop());
            expect(manual.cancelUnsentHeater).toHaveBeenCalled();
            manual.unmount();

            const pid = await renderReplay();
            await act(async () => pid.get().toggle());
            pid.cancelUnsentHeater.mockClear();
            await pid.rerender({ pidEngaged: true });
            expect(pid.cancelUnsentHeater).toHaveBeenCalled();
            pid.unmount();

            const profile = await renderReplay();
            await act(async () => profile.get().toggle());
            profile.cancelUnsentHeater.mockClear();
            await profile.rerender({
                referencePoints: [
                    { t: 0, bt: 180, heaterSet: 40 },
                    { t: 60, bt: 95, heaterSet: 40 },
                    { t: 300, bt: 155, heaterSet: 20 },
                ],
            });
            expect(profile.cancelUnsentHeater).toHaveBeenCalled();
            profile.unmount();

            const batch = await renderReplay();
            await act(async () => batch.get().toggle());
            batch.cancelUnsentHeater.mockClear();
            await batch.rerender({ roasting: false });
            expect(batch.cancelUnsentHeater).toHaveBeenCalled();
            batch.unmount();
        });
    });

    it('TP 미확정 119/120/121초에도 시간만으로 중지하지 않고 BT 이벤트를 보류한다', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        h.writeHeater.mockClear();
        for (const elapsed of [119, 120, 121]) {
            await h.rerender({ liveBt: 180, elapsed, confirmedTurningPoint: null });
            expect(h.get().active).toBe(true);
            expect(h.get().stopReason).toBeNull();
            expect(h.writeHeater).not.toHaveBeenCalled();
            expect(h.get().nextEvent?.heater).toBe(60);
        }
        await h.rerender({ liveBt: 111, elapsed: 130, confirmedTurningPoint: { fallback: false } });
        expect(h.writeHeater).toHaveBeenCalledWith(60);
        expect(h.get().active).toBe(true);
        h.unmount();
    });

    describe('장기 센서 공백 보류 (last-valid >5s, 중지 없음)', () => {
        const LAST = 1_000;
        const timePts: ReplayPoint[] = [
            { t: 0, bt: 180, heaterSet: 80 },
            { t: 30, bt: 140, heaterSet: 70 },
            { t: 60, bt: 95, heaterSet: 70 },
            { t: 300, bt: 155, heaterSet: 40 },
        ];
        const clock = (nowMs: number, over: Partial<ReplayControlInputs> = {}): Partial<ReplayControlInputs> => ({
            referencePoints: timePts,
            lastValidReceivedAtMs: LAST,
            nowMs,
            ...over,
        });
        const recovered = (over: Partial<ReplayControlInputs> = {}) =>
            clock(LAST + 8_000, {
                observationQuality: 'valid',
                lastValidReceivedAtMs: LAST + 8_000,
                ...over,
            });

        it('elapsed가 흘러도 last-valid age가 5초이면 짧은 보류만 하고 중지하지 않는다', async () => {
            const h = await renderReplay(clock(LAST));
            await act(async () => h.get().toggle());
            expect(h.writeHeater).toHaveBeenCalledWith(80);
            h.writeHeater.mockClear();
            await h.rerender(clock(LAST + 5_000, { elapsed: 4, liveBt: 150, observationQuality: 'stale' }));
            expect(h.writeHeater).not.toHaveBeenCalled();
            expect(h.get().active).toBe(true);
            expect(h.get().observationHold).toBe(true);
            expect(h.get().stopReason).toBeNull();
            expect(h.get().nextEvent?.heater).toBe(70);
            h.unmount();
        });

        it('elapsed 진행 + last-valid age >5초여도 On을 유지하고 index를 남긴다', async () => {
            const h = await renderReplay(clock(LAST));
            await act(async () => h.get().toggle());
            h.writeHeater.mockClear();
            await h.rerender(
                clock(LAST + PROPOSED_OBSERVATION_STALE_LIMIT_MS + 1, {
                    elapsed: 6,
                    liveBt: 150,
                    observationQuality: 'stale',
                }),
            );
            expect(h.writeHeater).not.toHaveBeenCalled();
            expect(h.get().active).toBe(true);
            expect(h.get().observationHold).toBe(true);
            expect(h.get().stopReason).toBeNull();
            expect(h.get().nextEvent?.heater).toBe(70);
            await h.rerender(recovered({ elapsed: 32, liveBt: 138 }));
            expect(h.get().active).toBe(true);
            expect(h.writeHeater).toHaveBeenCalledWith(70);
            expect(h.writeHeater).not.toHaveBeenCalledWith(80);
            h.unmount();
        });

        it('새 센서 샘플이 없어도 elapsed 틱의 age로 보류한다 — 품질이 valid로 남아 있어도', async () => {
            const h = await renderReplay(clock(LAST));
            await act(async () => h.get().toggle());
            h.writeHeater.mockClear();
            await h.rerender(
                clock(LAST + PROPOSED_OBSERVATION_STALE_LIMIT_MS + 1, {
                    elapsed: 6,
                    liveBt: 150,
                    observationQuality: 'valid',
                }),
            );
            expect(h.writeHeater).not.toHaveBeenCalled();
            expect(h.get().active).toBe(true);
            expect(h.get().observationHold).toBe(true);
            expect(h.get().stopReason).toBeNull();
            h.unmount();
        });

        it('첫 복구 sample이 last-valid를 갱신하면 밀린 화력을 따라잡는다', async () => {
            const h = await renderReplay(clock(LAST));
            await act(async () => h.get().toggle());
            await h.rerender(clock(LAST, { elapsed: 26, liveBt: 150 }));
            h.writeHeater.mockClear();
            await h.rerender(recovered({ elapsed: 31, liveBt: 140 }));
            expect(h.get().active).toBe(true);
            expect(h.get().stopReason).toBeNull();
            expect(h.writeHeater).toHaveBeenCalledWith(70);
            h.unmount();
        });

        it('재연결이 5초를 넘어도 Replay를 켜 두고, 복구 첫 유효 관측에서 따라잡는다', async () => {
            const h = await renderReplay(clock(LAST));
            await act(async () => h.get().toggle());
            expect(h.writeHeater).toHaveBeenCalledWith(80);
            h.writeHeater.mockClear();
            await h.rerender(
                clock(2_000, {
                    elapsed: 1,
                    liveBt: 170,
                    reconnecting: true,
                    connectionEpoch: 2,
                    observationQuality: 'reconnecting',
                }),
            );
            await h.rerender(
                clock(7_000, {
                    elapsed: 31,
                    liveBt: 140,
                    reconnecting: true,
                    connectionEpoch: 3,
                    observationQuality: 'reconnecting',
                }),
            );
            expect(h.writeHeater).not.toHaveBeenCalled();
            expect(h.get().active).toBe(true);
            expect(h.get().stopReason).toBeNull();
            expect(h.get().nextEvent?.heater).toBe(70);
            await h.rerender(
                recovered({
                    elapsed: 36,
                    liveBt: 138,
                    reconnecting: false,
                    connectionEpoch: 3,
                }),
            );
            expect(h.get().active).toBe(true);
            expect(h.writeHeater).toHaveBeenCalledWith(70);
            h.unmount();
        });

        it('복구 중 PID가 켜지면 재개를 막는다', async () => {
            const h = await renderReplay(clock(LAST));
            await act(async () => h.get().toggle());
            await h.rerender(
                clock(LAST + PROPOSED_OBSERVATION_STALE_LIMIT_MS + 1, {
                    elapsed: 6,
                    liveBt: 150,
                    observationQuality: 'stale',
                }),
            );
            expect(h.get().active).toBe(true);
            h.writeHeater.mockClear();
            await h.rerender(recovered({ elapsed: 8, liveBt: 150, pidEngaged: true }));
            expect(h.get().active).toBe(false);
            expect(h.get().stopReason).toBe('pid');
            expect(h.writeHeater).not.toHaveBeenCalled();
            await act(async () => h.get().toggle());
            expect(h.get().active).toBe(false);
            h.unmount();
        });

        it('same-commit stale + DROP zero는 0을 쓰고, stale만이면 쓰지 않는다', async () => {
            const dropOn = {
                dropBehavior: 'zero' as const,
                elapsed: 4,
                nowMs: 4_000,
                lastValidReceivedAtMs: 0,
                observationQuality: 'valid' as const,
            };
            const h = await renderReplay(dropOn);
            await act(async () => h.get().toggle());
            h.writeHeater.mockClear();
            await h.rerender({
                ...dropOn,
                elapsed: 6,
                nowMs: 6_000,
                liveBt: 205,
                confirmedTurningPoint: { fallback: false },
                roastFinished: true,
                observationQuality: 'stale',
            });
            expect(h.get().active).toBe(false);
            expect(h.writeHeater).toHaveBeenCalledWith(0, 'safety');
            h.unmount();

            const staleOnly = await renderReplay(clock(LAST));
            await act(async () => staleOnly.get().toggle());
            staleOnly.writeHeater.mockClear();
            await staleOnly.rerender(
                clock(LAST + PROPOSED_OBSERVATION_STALE_LIMIT_MS + 1, {
                    elapsed: 6,
                    liveBt: 150,
                    observationQuality: 'stale',
                }),
            );
            expect(staleOnly.writeHeater).not.toHaveBeenCalled();
            expect(staleOnly.get().active).toBe(true);
            staleOnly.unmount();
        });
    });

    it('프로파일 heater_events가 TSV 추출보다 우선한다', async () => {
        const h = await renderReplay({
            profileHeaterEvents: [{ t: 0, bt: 180, heater: 90, trigger: 'time' }],
        });
        expect(h.get().source).toBe('profile');
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledWith(90);
        h.unmount();
    });

    it('배치 편집은 재생을 끄지 않고 다음 이벤트부터 이어간다', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledWith(80);
        h.writeHeater.mockClear();
        await act(async () =>
            h.get().applyBatchEvents([
                { t: 0, bt: 180, heater: 80, trigger: 'time' },
                { t: 120, bt: 110, heater: 45, trigger: 'bt' },
            ]),
        );
        expect(h.get().active).toBe(true);
        expect(h.get().source).toBe('batch');
        expect(h.get().stopReason).toBeNull();
        await h.rerender({ liveBt: 111, elapsed: 130, confirmedTurningPoint: { fallback: false } });
        expect(h.writeHeater).toHaveBeenCalledWith(45);
        h.unmount();
    });

    it('실행한 행을 지우면 다음 미실행 스텝을 건너뛰지 않는다', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledWith(80);
        h.writeHeater.mockClear();
        const rest = h.get().plan?.events.slice(1) ?? [];
        await act(async () => h.get().applyBatchEvents(rest));
        expect(h.get().active).toBe(true);
        expect(h.get().nextEvent?.heater).toBe(60);
        await h.rerender({ liveBt: 111, elapsed: 130, confirmedTurningPoint: { fallback: false } });
        expect(h.writeHeater).toHaveBeenCalledWith(60);
        h.unmount();
    });

    it('already-acked heater edit does not re-write', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledWith(80);
        h.writeHeater.mockClear();
        await act(async () =>
            h.get().applyBatchEvents([
                { t: 0, bt: 180, heater: 90, trigger: 'time' },
                { t: 120, bt: 110, heater: 60, trigger: 'bt' },
            ]),
        );
        expect(h.get().active).toBe(true);
        expect(h.writeHeater).not.toHaveBeenCalled();
        expect(h.get().nextEvent?.heater).toBe(60);
        await h.rerender({ liveBt: 111, elapsed: 130, confirmedTurningPoint: { fallback: false } });
        expect(h.writeHeater).toHaveBeenCalledWith(60);
        expect(h.writeHeater).not.toHaveBeenCalledWith(90);
        h.unmount();
    });

    it('pending edit keeps in-flight success and then writes the new step', async () => {
        const h = await renderReplay();
        let resolveWrite!: (applied: number | null) => void;
        h.writeHeater.mockImplementationOnce(() => new Promise<number | null>((r) => (resolveWrite = r)));
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledWith(80);
        h.cancelUnsentHeater.mockClear();
        await act(async () =>
            h.get().applyBatchEvents([
                { t: 0, bt: 180, heater: 80, trigger: 'time' },
                { t: 30, bt: 160, heater: 55, trigger: 'time' },
            ]),
        );
        expect(h.get().active).toBe(true);
        expect(h.cancelUnsentHeater).not.toHaveBeenCalled();
        await act(async () => resolveWrite(80));
        expect(h.get().active).toBe(true);
        expect(h.get().stopReason).toBeNull();
        expect(h.get().firedCount).toBe(1);
        h.writeHeater.mockClear();
        await h.rerender({ elapsed: 35, liveBt: 160 });
        expect(h.writeHeater).toHaveBeenCalledWith(55);
        expect(h.writeHeater).not.toHaveBeenCalledWith(80);
        h.unmount();
    });

    it('pending edit keeps in-flight failure and does not skip the failed step', async () => {
        const h = await renderReplay();
        let resolveWrite!: (applied: number | null) => void;
        h.writeHeater.mockImplementationOnce(() => new Promise<number | null>((r) => (resolveWrite = r)));
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledWith(80);
        h.cancelUnsentHeater.mockClear();
        await act(async () =>
            h.get().applyBatchEvents([
                { t: 0, bt: 180, heater: 80, trigger: 'time' },
                { t: 30, bt: 160, heater: 55, trigger: 'time' },
            ]),
        );
        await act(async () => resolveWrite(null));
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('writeFailed');
        expect(h.get().firedCount).toBe(0);
        h.writeHeater.mockClear();
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledWith(80);
        expect(h.writeHeater).not.toHaveBeenCalledWith(55);
        h.unmount();
    });

    it('rejects a profile override that is not on the device step', async () => {
        const h = await renderReplay({
            heaterStep: 1,
            profileHeaterEvents: [{ t: 0, bt: 180, heater: 50.5, trigger: 'time' }],
        });
        expect(h.get().available).toBe(false);
        expect(h.get().overrideInvalid).toBe(true);
        h.unmount();
    });

    it('catch-up in-flight failure survives an unrelated pending edit', async () => {
        const h = await renderReplay();
        let resolveWrite!: (applied: number | null) => void;
        h.writeHeater.mockImplementationOnce(() => new Promise<number | null>((r) => (resolveWrite = r)));
        await act(async () =>
            h.get().applyBatchEvents([
                { t: 0, bt: 180, heater: 80, trigger: 'time' },
                { t: 0, bt: 175, heater: 70, trigger: 'time' },
                { t: 30, bt: 160, heater: 55, trigger: 'time' },
            ]),
        );
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledWith(80);
        const inFlight = h.get().plan?.events.slice(0, 2) ?? [];
        await act(async () => h.get().applyBatchEvents([...inFlight, { t: 30, bt: 160, heater: 50, trigger: 'time' }]));
        await act(async () => resolveWrite(null));
        expect(h.get().active).toBe(false);
        expect(h.get().stopReason).toBe('writeFailed');
        expect(h.get().firedCount).toBe(0);
        h.writeHeater.mockClear();
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledWith(80);
        expect(h.writeHeater).not.toHaveBeenCalledWith(50);
        h.unmount();
    });

    it('catch-up in-flight success consumes result.nextIndex then writes the pending edit', async () => {
        const h = await renderReplay();
        let resolveWrite!: (applied: number | null) => void;
        h.writeHeater.mockImplementationOnce(() => new Promise<number | null>((r) => (resolveWrite = r)));
        await act(async () =>
            h.get().applyBatchEvents([
                { t: 0, bt: 180, heater: 80, trigger: 'time' },
                { t: 0, bt: 175, heater: 70, trigger: 'time' },
                { t: 30, bt: 160, heater: 55, trigger: 'time' },
            ]),
        );
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledWith(80);
        const inFlight = h.get().plan?.events.slice(0, 2) ?? [];
        await act(async () => h.get().applyBatchEvents([...inFlight, { t: 30, bt: 160, heater: 50, trigger: 'time' }]));
        await act(async () => resolveWrite(80));
        expect(h.get().active).toBe(true);
        expect(h.get().firedCount).toBe(2);
        h.writeHeater.mockClear();
        await h.rerender({ elapsed: 35, liveBt: 160 });
        expect(h.writeHeater).toHaveBeenCalledWith(50);
        expect(h.writeHeater).not.toHaveBeenCalledWith(80);
        h.unmount();
    });

    it('insert before acked rows does not re-run them', async () => {
        const h = await renderReplay();
        await act(async () => h.get().toggle());
        expect(h.writeHeater).toHaveBeenCalledWith(80);
        h.writeHeater.mockClear();
        const events = h.get().plan?.events ?? [];
        await act(async () =>
            h.get().applyBatchEvents([{ id: 'new', t: 0, bt: 10, heater: 75, trigger: 'time' }, ...events]),
        );
        expect(h.get().active).toBe(true);
        expect(h.writeHeater).not.toHaveBeenCalled();
        expect(h.get().nextEvent?.heater).toBe(60);
        h.unmount();
    });
});

describe('optional pre-Charge hopper replay', () => {
    beforeEach(() => {
        vi.mocked(appendReplayDischargeAudit).mockReset().mockResolvedValue();
    });
    const heat = { t: 0, bt: 180, heater: 80, trigger: 'time' } as const;
    const waiting = (extra: Partial<ReplayControlInputs> = {}): Partial<ReplayControlInputs> => ({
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
    const next = (input: Partial<ReplayControlInputs>, n: number) => ({
        ...input,
        nowMs: n * 1000,
        lastValidReceivedAtMs: n * 1000,
        lastValidDeviceTimestamp: n,
    });
    /** A wait that fell below the target a minute ago, so the tests below exercise arming and the dwell. */
    const settled = async (extra: Partial<ReplayControlInputs> = {}) => {
        const input = waiting(extra);
        // The wait starts two minutes back; the fall is seen one minute in, after the first-minute blind spot.
        const h = await renderReplay({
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
    const roastAt = (input: Partial<ReplayControlInputs>, n: number, elapsed: number) => ({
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
        const h = await renderReplay(off);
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
        const h = await renderReplay(input);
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
            const h = await renderReplay(input);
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
        const h = await renderReplay(input);
        await h.rerender({ ...input, ...sample });
        expect(writeFillOpen).not.toHaveBeenCalled();
        await h.unmount();
    });
    it('does not retry uncertain delivery after switch off/on, reconnect or remount in the same wait', async () => {
        const writeFillOpen = vi.fn(async () => {
            throw new Error('lost response');
        });
        const input = await settled({ writeFillOpen });
        const h = await renderReplay(input);
        await h.rerender(next(input, 2));
        expect(writeFillOpen).toHaveBeenCalledOnce();
        expect(h.get().fillStatus).toBe('failed');
        expect(h.get().stopReason).toBeNull();
        await h.rerender({ ...next(input, 3), fillTargetBt: null });
        for (const n of [4, 5, 6]) await h.rerender(next(input, n));
        await h.rerender({ ...next(input, 7), connectionEpoch: 2, fillTargetBt: null });
        for (const n of [8, 9, 10]) await h.rerender({ ...next(input, n), connectionEpoch: 2 });
        await h.unmount();
        const remount = await renderReplay({ ...next(input, 11), connectionEpoch: 2 });
        for (const n of [12, 13]) await remount.rerender({ ...next(input, n), connectionEpoch: 2 });
        expect(writeFillOpen).toHaveBeenCalledOnce();
        await remount.unmount();
    });
    it('a wait PID does not block the hopper, and heat starts once the PID is released at Charge', async () => {
        const writeFillOpen = vi.fn(async (_signal: AbortSignal, guard: () => boolean) =>
            guard() ? ({ wrote: 1 } as DoorProbeResult) : null,
        );
        const input = await settled({ writeFillOpen, armOnCharge: true, pidEngaged: true });
        const h = await renderReplay(input);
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
        const h = await renderReplay(input);
        for (const n of [61, 62, 63, 64]) await h.rerender(next(input, n));
        expect(h.get().fillStatus).toBe('fall');
        expect(writeFillOpen).not.toHaveBeenCalled();
        await h.unmount();
    });
    it('a dip inside the first minute after Drop is not the fall; only a fall after it counts', async () => {
        const writeFillOpen = vi.fn(async () => ({ wrote: 1 }) as DoorProbeResult);
        const input = waiting({ writeFillOpen });
        const h = await renderReplay(input);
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
        const h = await renderReplay(input);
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
        const h = await renderReplay(input);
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
        const h = await renderReplay(input);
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
        const h = await renderReplay({ ...input, liveBt: 150 });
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
        const h = await renderReplay(input);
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

        const doorsOnly = await renderReplay({ ...input, profileHeaterEvents: [fillRow, dischargeRow] });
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
        const h = await renderReplay(input);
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
        const h = await renderReplay({ ...input, liveBt: 179 });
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
        const h = await renderReplay({ ...input, liveBt: 179 });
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
        const h = await renderReplay({ ...input, liveBt: 179 });
        await act(async () => h.get().cancelHopperWait());
        expect(h.get().fillStatus).toBe('cancelled');
        for (const n of [2, 3, 4, 5]) await h.rerender(next(input, n));
        expect(writeFillOpen).not.toHaveBeenCalled();
        await h.unmount();
        const remount = await renderReplay(next(input, 6));
        for (const n of [7, 8]) await remount.rerender(next(input, n));
        expect(remount.get().fillStatus).toBe('cancelled');
        expect(writeFillOpen).not.toHaveBeenCalled();
        const nextWait = await settled({ writeFillOpen });
        for (const n of [9, 10]) await remount.rerender(next(nextWait, n));
        expect(writeFillOpen).toHaveBeenCalledOnce();
        await remount.unmount();
    });
});
