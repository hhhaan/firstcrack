import type { PidRuntime } from '@entities/machine';
import { FEATURE, useFeature } from '@shared/lib/features';
import { sidecar } from '@shared/lib/sidecar';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ControlCommand, ControlOrigin, ControlRole } from '../lib/controlSender';
import { createGasOffDiagnostics, type GasOffDiagnosticContext } from '../lib/gasOffDiagnostics';
import { heaterFitsBounds, numericHeaterStep, resolveHeaterBounds } from '../lib/heater-events';
import { type ObservationQuality, PROPOSED_OBSERVATION_STALE_LIMIT_MS } from '../lib/observation';
import { actualTurningPoint, type DischargeAssist, type ReplayPoint, supportsDischargeOpen } from '../lib/replay';
import { type DoorKind, resolveDoorTarget, useDoorTargetStore } from './doorTargets';
import { type DischargeDelivery, useDoorAutomation } from './useDoorAutomation';
import { useDoorShadow } from './useDoorShadow';
import { useHopperControl } from './useHopperControl';
import { type MachineFeedback, useMachineControl } from './useMachineControl';
import { usePidControl } from './usePidControl';
import { useReheatControl } from './useReheatControl';
import { type ReplayStopReason, useReplayControl } from './useReplayControl';

export interface MachineControlCompositionInput {
    hopperWaitId?: string | null;
    /**
     * Interrupted roast: beans may still be in the drum. Until the next Charge neither the automatic
     * hopper nor reheat runs. The manual hopper button and manual heat still work.
     */
    interruptedRoast?: boolean;
    hopperOpenAllowed?: boolean;
    prepareFillCharge?: () => (() => void) | null;
    fillClose?: { enabled: boolean; sec: number };
    auditOwnerId?: string;
    auditActorId?: string;
    sidecarConnected: boolean;
    /** 사이드카 재연결 대기 — 실측 동결 중이라 이탈 카운트를 멈춘다 (#307) */
    reconnecting: boolean;
    liveData: MachineFeedback;
    pidRuntime: PidRuntime | null;
    /** 배출·로스팅 종료 — PID 자동 해제 신호 */
    roastFinished: boolean;
    pidDropBehavior: 'hold' | 'zero';
    /** Charge origin (epoch ms). null before the first Charge */
    chargeOriginMs: number | null;
    /** 타겟 프로파일 커브 — Replay Assist 레퍼런스 (#300). 없으면 Replay 숨김 */
    replayPoints: ReplayPoint[] | null;
    /** 레퍼런스가 다른 기종 기록 — Replay 차단 (같은 기기만 재생) */
    replayMachineMismatch: boolean;
    /** 레퍼런스의 charge→drop 초 — 배출 후 기록 제외용 */
    replayDropTime: number | null;
    referenceTpTime?: number | null;
    /** 프로파일 heater_events jsonb (#435) */
    replayHeaterEvents?: unknown;
    /** Reference profile Charge BT (°C). Default PID target until the user sets one. */
    referenceChargeBtC?: number | null;
    /** Reference Drop BT (°C). Default discharge target on the door card. */
    referenceDropBtC?: number | null;
    /** Selected reference identity. A typed door target applies only to this reference. */
    referenceKey?: string | null;
    /** Door card automatic switches (persisted settings). Independent of Replay. */
    doorAuto?: { fill: boolean; discharge: boolean };
    onDoorAutoChange?: (door: DoorKind, enabled: boolean) => void;
    /** Reheat: one fixed heat at a BT crossed upward in preheat, or on the rise after Drop (persisted settings). */
    reheat?: { enabled: boolean; heater: number | null; targetBt: number | null };
    onReheatChange?: (patch: { enabled?: boolean; heater?: number | null; targetBt?: number | null }) => void;
    /** Raw sensor BT. `observationQuality` must validate this stream, not the display EMA. */
    liveBt: number | null;
    elapsed: number;
    roasting: boolean;
    /** Machine phase is preheating (before a Charge). Reheat may set its heat on the way up. */
    preheating?: boolean;
    /** Settings: start Replay when Charge begins. Off still starts it when the Charge releases a wait PID. */
    replayOnCharge?: boolean;
    /** Assembled at this boundary from flat roast settings. Off runs neither lead nor close. */
    dischargeAssist: DischargeAssist;
    /** 실기 TP 사실 — 게이트·대기 UI는 Replay 모듈이 파생 (#314, R08) */
    confirmedTurningPoint: { fallback?: boolean } | null;
    /** R04 제어용 관측 품질. null = 현재 generation 관측 없음 */
    observationQuality: ObservationQuality | null;
    /** Last-valid observation wall-clock for long-gap stop. null = this generation unknown */
    lastValidReceivedAtMs?: number | null;
    lastValidDeviceTimestamp?: number | null;
    pollIntervalMs?: number;
    nowMs?: number | null;
    /** 사용자·Replay가 화력 전송을 확정한 순간의 값 */
    onHeaterCommitted?: (value: number, unit: string) => void;
    /** Raw applied command. Tests use this; the heater log uses onHeaterCommitted. */
    onCommitted?: (committed: ControlCommand) => void;
    onApplied?: (applied: ControlCommand) => void;
    /** Automatic discharge-open only. The view turns an accepted issuing sample into Drop. */
    onDischargeDelivery?: (event: DischargeDelivery) => void;
    diagnostics?: Pick<GasOffDiagnosticContext, 'sessionId' | 'receivedAtMs' | 'sample'>;
}

/**
 * Manual setpoint, PID, Replay, and the door automation share one lifetime.
 * Display (collapse, entitlement, empty panel) must not mount or unmount this hook.
 * Replay stop cancels unsent Replay heater writes and does not restart.
 */
export const useMachineControlComposition = ({
    hopperWaitId: currentHopperWaitId,
    interruptedRoast = false,
    hopperOpenAllowed = false,
    prepareFillCharge,
    fillClose,
    auditOwnerId,
    auditActorId,
    sidecarConnected,
    reconnecting,
    liveData,
    pidRuntime,
    roastFinished,
    pidDropBehavior,
    chargeOriginMs,
    replayPoints,
    replayMachineMismatch,
    replayDropTime,
    referenceTpTime,
    replayHeaterEvents,
    referenceChargeBtC,
    referenceDropBtC,
    referenceKey = null,
    doorAuto,
    onDoorAutoChange,
    reheat: reheatSettings,
    onReheatChange,
    liveBt,
    elapsed,
    roasting,
    preheating = false,
    replayOnCharge,
    dischargeAssist,
    confirmedTurningPoint,
    observationQuality,
    lastValidReceivedAtMs,
    lastValidDeviceTimestamp,
    pollIntervalMs,
    nowMs,
    onHeaterCommitted,
    onCommitted,
    onApplied,
    onDischargeDelivery,
    diagnostics,
}: MachineControlCompositionInput) => {
    const replayEntitled = useFeature(FEATURE.machineReplay);
    // The one place an interrupted roast holds the automatic actions of this wait.
    const hopperWaitId = interruptedRoast ? null : currentHopperWaitId;
    const controlEntitled = useFeature(FEATURE.machineControl);
    const gasOffDiagnostics = useMemo(() => createGasOffDiagnostics(), []);
    const heaterUnitRef = useRef('%');
    const handleCommitted = useCallback(
        (committed: ControlCommand) => {
            onCommitted?.(committed);
            if (committed.heater !== undefined) onHeaterCommitted?.(committed.heater, heaterUnitRef.current);
        },
        [onCommitted, onHeaterCommitted],
    );
    const pidActive = (pidRuntime?.state ?? 'off') !== 'off';
    const waitPidActive = pidActive && pidRuntime?.until === 'charge';
    const replayRoasting = roasting && !waitPidActive;
    // 대기 PID는 Charge에서 그 순간의 duty를 남긴다. 프로파일 계획이 있으면 Replay가 넘겨받아
    // 시작 화력이 배치마다 달라지지 않게 한다. FAULT는 안전 정지라 넘기지 않는다.
    const [chargedFromWaitPid, setChargedFromWaitPid] = useState(false);
    const waitPidRunning = waitPidActive && (pidRuntime?.state === 'running' || pidRuntime?.state === 'holding');
    if (roasting && waitPidRunning && !chargedFromWaitPid) setChargedFromWaitPid(true);
    if (!roasting && chargedFromWaitPid) setChargedFromWaitPid(false);
    const machine = useMachineControl(
        sidecarConnected,
        liveData,
        handleCommitted,
        onApplied,
        gasOffDiagnostics,
        !pidActive && !roastFinished && !reconnecting,
        reconnecting,
    );
    useEffect(() => {
        gasOffDiagnostics.updateContext({
            sessionId: diagnostics?.sessionId ?? null,
            receivedAtMs: diagnostics?.receivedAtMs ?? null,
            sample: diagnostics?.sample ?? null,
            roaster: machine.connectionStatus?.roaster ?? null,
            connectionEpoch: machine.connectionStatus?.connection_epoch ?? null,
            connected: sidecarConnected,
            reconnecting,
            heaterReadable: (machine.connectionStatus?.capabilities ?? []).includes('heater'),
            elapsed,
            bt: liveBt,
        });
    }, [gasOffDiagnostics, diagnostics, machine.connectionStatus, sidecarConnected, reconnecting, elapsed, liveBt]);
    useEffect(() => () => gasOffDiagnostics.reset(), [gasOffDiagnostics]);
    useEffect(() => {
        heaterUnitRef.current = machine.limits.heater?.unit ?? '%';
    }, [machine.limits.heater?.unit]);

    // PID lifetime includes DROP safe-off. It stays mounted when the panel is hidden (#269).
    const pid = usePidControl({
        sidecarConnected,
        capability: machine.pidCapability,
        runtime: pidRuntime,
        roastFinished,
        roasting,
        chargeOriginMs,
        dropBehavior: pidDropBehavior,
        liveBt,
        defaultSvC: referenceChargeBtC ?? null,
        startAllowed: controlEntitled && machine.writable && machine.limits.heater != null && !reconnecting,
    });

    // Replay writes only through setValue + commitNow. A drag preview is not a send.
    const writeHeater = useCallback(
        async (value: number, origin: ControlOrigin = 'replay') => {
            machine.setValue('heater', value);
            const applied = await machine.commitNow(origin);
            return applied?.heater ?? null;
        },
        [machine.setValue, machine.commitNow],
    );
    const commitManual = useCallback(() => {
        void machine.commitNow('manual');
    }, [machine.commitNow]);
    const retryEpoch = machine.connectionStatus?.connection_epoch;
    const dischargeOpenSupported = supportsDischargeOpen(machine.connectionStatus?.roaster);
    const hopper = useHopperControl({
        waitId: hopperWaitId,
        allowed:
            controlEntitled &&
            machine.writable &&
            dischargeOpenSupported &&
            hopperOpenAllowed &&
            !reconnecting &&
            (!pidActive || waitPidRunning),
        connectionEpoch: retryEpoch,
        prepareCharge: prepareFillCharge,
        fillClose,
    });
    const writeDischargeOpen = useCallback(
        async (signal: AbortSignal) => {
            if (!dischargeOpenSupported || retryEpoch == null || signal.aborted) return null;
            // Only the door card's automation calls this; the Open button sends no epoch and no flag.
            return sidecar.doorProbe('discharge_open', { connectionEpoch: retryEpoch, automatic: true, signal });
        },
        [dischargeOpenSupported, retryEpoch],
    );
    const writePreDropOutputs = useCallback(
        async (signal: AbortSignal) => {
            if (!dischargeOpenSupported || signal.aborted) return;
            await Promise.all(
                (['stirrer_on', 'cooling_on'] as const).map((action) =>
                    sidecar.doorProbe(action, { signal }).catch(() => undefined),
                ),
            );
        },
        [dischargeOpenSupported],
    );
    const writeDischargeClose = useCallback(
        async (signal: AbortSignal) => {
            if (!dischargeOpenSupported || signal.aborted) return;
            await sidecar.doorProbe('discharge_close', { signal });
        },
        [dischargeOpenSupported],
    );
    const retryHeater = useCallback(
        async (value: number) => {
            if (retryEpoch == null) return null;
            machine.setValue('heater', value);
            return (await machine.commitNow('replay', { connectionEpoch: retryEpoch }))?.heater ?? null;
        },
        [retryEpoch, machine.setValue, machine.commitNow],
    );
    // Another machine's reference temperatures are not this drum's; only a typed target remains.
    const referenceFillBt = replayMachineMismatch ? null : (referenceChargeBtC ?? null);
    const referenceDischargeBt = replayMachineMismatch ? null : (referenceDropBtC ?? null);
    const fillOverride = useDoorTargetStore((state) => state.fill);
    const dischargeOverride = useDoorTargetStore((state) => state.discharge);
    const setDoorOverride = useDoorTargetStore((state) => state.setOverride);
    const fillTarget = resolveDoorTarget(fillOverride, referenceKey, referenceFillBt);
    const dischargeTarget = resolveDoorTarget(dischargeOverride, referenceKey, referenceDischargeBt);
    const doorsWritable = controlEntitled && machine.writable && dischargeOpenSupported;
    // The doors run beside Replay, not through it, and before it: Replay's heat effect reads this
    // hook's discharge-sending flag in the same effect flush. They see the same roasting flag as
    // Replay, so a batch still under its wait PID has not started for them either.
    const doorAutomation = useDoorAutomation({
        // The wait exists only between batches, whatever a wait PID does to that roasting flag.
        hopperWaitId: roasting ? null : hopperWaitId,
        hopperOpenAllowed,
        fillTargetBt: doorsWritable && doorAuto?.fill ? fillTarget.bt : null,
        dischargeTargetBt: doorsWritable && doorAuto?.discharge ? dischargeTarget.bt : null,
        writeFillOpen: hopper.openHopper,
        sessionId: diagnostics?.sessionId ?? null,
        auditOwnerId,
        auditActorId,
        liveBt,
        elapsed,
        roasting: replayRoasting,
        afterTurningPoint: actualTurningPoint(confirmedTurningPoint),
        // fault included, as for Replay
        pidEngaged: pidActive,
        roastFinished,
        sidecarConnected,
        reconnecting,
        observationQuality,
        lastValidReceivedAtMs,
        lastValidDeviceTimestamp,
        pollIntervalMs,
        nowMs,
        onDischargeDelivery,
        connectionEpoch: retryEpoch,
        dischargeOpenSupported,
        roaster: machine.connectionStatus?.roaster ?? null,
        writeDischargeOpen,
        writePreDropOutputs: dischargeOpenSupported ? writePreDropOutputs : undefined,
        writeDischargeClose: dischargeOpenSupported ? writeDischargeClose : undefined,
        dischargeAssist,
    });
    // The sidecar judges the same opens beside this and writes nothing; it only reports the comparison.
    useDoorShadow({
        facts: doorAutomation.shadow,
        connectionEpoch: retryEpoch,
        pollIntervalMs,
        nowMs,
        elapsed,
    });
    const replay = useReplayControl({
        sessionId: diagnostics?.sessionId ?? null,
        referencePoints: replayPoints,
        referenceMachineMismatch: replayMachineMismatch,
        referenceDropTime: replayDropTime,
        referenceTpTime,
        profileHeaterEvents: replayHeaterEvents,
        liveBt,
        elapsed,
        roasting: replayRoasting,
        armOnCharge: replayEntitled && replayOnCharge,
        armAfterWaitPid: replayEntitled && roasting && chargedFromWaitPid,
        confirmedTurningPoint,
        heaterWritable: replayEntitled && machine.writable && machine.limits.heater != null,
        // fault included — heater ownership stays with PID until it is off
        pidEngaged: pidActive,
        roastFinished,
        sidecarConnected,
        safeOffUnacknowledged: machine.safeOffUnacknowledged,
        dropBehavior: pidDropBehavior,
        reconnecting,
        observationQuality,
        lastValidReceivedAtMs,
        nowMs,
        dischargeWriting: doorAutomation.dischargeWriting,
        dischargeSending: doorAutomation.dischargeSending,
        writeHeater,
        retryHeater: retryEpoch == null ? undefined : retryHeater,
        connectionEpoch: retryEpoch,
        cancelUnsentHeater: machine.cancelUnsentReplayHeater,
        heaterMax: machine.limits.heater?.max,
        heaterMin: machine.limits.heater?.min,
        heaterStep: numericHeaterStep((machine.limits.heater as { step?: unknown } | undefined)?.step),
    });

    useEffect(() => {
        if (replay.active) machine.cancelManualHeaterRetry();
    }, [replay.active, machine.cancelManualHeaterRetry]);

    useEffect(() => {
        if (waitPidActive) replay.stop();
    }, [waitPidActive, replay.stop]);

    const heaterLimit = machine.limits.heater as
        | { min?: number | null; max?: number | null; unit?: string | null; step?: unknown }
        | undefined;
    const heaterBounds = resolveHeaterBounds({
        min: heaterLimit?.min,
        max: heaterLimit?.max,
        unit: heaterLimit?.unit,
        step: numericHeaterStep(heaterLimit?.step),
    });
    const reheatHeater =
        reheatSettings?.heater != null && heaterFitsBounds(reheatSettings.heater, heaterBounds)
            ? reheatSettings.heater
            : null;
    // Sent on the Replay lane: no manual retry resends it, and a queued write can be cancelled.
    const writeReheat = useCallback((value: number) => writeHeater(value, 'replay'), [writeHeater]);
    const reheat = useReheatControl({
        enabled: controlEntitled && !interruptedRoast && (reheatSettings?.enabled ?? false),
        heater: reheatHeater,
        targetBt: reheatSettings?.targetBt ?? null,
        writable:
            controlEntitled &&
            sidecarConnected &&
            !reconnecting &&
            machine.writable &&
            heaterLimit != null &&
            !pidActive &&
            !replay.active,
        roasting,
        preheating,
        roastFinished,
        liveBt,
        btValid:
            observationQuality === 'valid' &&
            lastValidReceivedAtMs != null &&
            nowMs != null &&
            // Same reading age as the automatic hopper admits.
            nowMs - lastValidReceivedAtMs <= PROPOSED_OBSERVATION_STALE_LIMIT_MS,
        btReceivedAtMs: lastValidReceivedAtMs,
        btDeviceTimestamp: lastValidDeviceTimestamp,
        connectionEpoch: retryEpoch,
        fillTargetBt: fillTarget.bt,
        nowMs,
        writeHeater: writeReheat,
        cancelWrite: machine.cancelUnsentReplayHeater,
        // A Drop safe-off retry would overwrite the reheat. A manual stop cancels it.
        beforeWrite: replay.stop,
    });

    // Manual heater edits stop Replay and this wait's reheat. Their own writes must not stop themselves.
    const changeManual = useCallback(
        (role: ControlRole, value: number) => {
            if (role === 'heater') {
                replay.stop();
                reheat.stop();
            }
            machine.setValue(role, value);
        },
        [replay.stop, reheat.stop, machine.setValue],
    );

    const cancelHopperClose = useCallback(() => {
        hopper.cancel();
        doorAutomation.cancelHopperWait();
    }, [hopper.cancel, doorAutomation.cancelHopperWait]);

    const setDoorAuto = useCallback(
        (door: DoorKind, enabled: boolean) => onDoorAutoChange?.(door, enabled),
        [onDoorAutoChange],
    );
    const setDoorTarget = useCallback(
        (door: DoorKind, bt: number | null) => setDoorOverride(door, bt == null ? null : { referenceKey, bt }),
        [setDoorOverride, referenceKey],
    );
    const doors = {
        fill: {
            enabled: doorAuto?.fill ?? false,
            ...fillTarget,
            referenceBt: referenceFillBt,
            status: doorAutomation.fillStatus,
        },
        discharge: {
            enabled: doorAuto?.discharge ?? false,
            ...dischargeTarget,
            referenceBt: referenceDischargeBt,
            status: doorAutomation.dischargeStatus,
        },
        setEnabled: setDoorAuto,
        setTarget: setDoorTarget,
    };

    return {
        machine,
        pid,
        replay,
        pidActive,
        changeManual,
        commitManual,
        openHopper: hopper.openHopper,
        cancelHopperClose,
        hopperCloseError: hopper.closeError,
        doors,
        reheat: {
            enabled: reheatSettings?.enabled ?? false,
            heater: reheatSettings?.heater ?? null,
            targetBt: reheatSettings?.targetBt ?? null,
            valid: reheatHeater != null,
            bounds: heaterBounds,
            status: reheat.status,
            setEnabled: (enabled: boolean) => onReheatChange?.({ enabled }),
            setHeater: (heater: number | null) => onReheatChange?.({ heater }),
            setTargetBt: (targetBt: number | null) => onReheatChange?.({ targetBt }),
        },
    };
};

export type MachineControlComposition = ReturnType<typeof useMachineControlComposition>;
export type { ReplayStopReason };
