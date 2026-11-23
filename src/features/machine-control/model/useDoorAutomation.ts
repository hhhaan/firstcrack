import {
    newTurnaround,
    noteTurnaround,
    TURNAROUND_RISE_C,
    type Turnaround,
    turnaroundFloorPassed,
} from '@shared/lib/batchTurnaround';
import { isSidecarHttpError } from '@shared/lib/sidecar';
import type { DoorProbeResult } from '@shared/types/sidecar';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { type DischargeAssist, PRE_DROP_CONFIRM_SAMPLES, preDropLeadDue } from '../lib/replay';
import {
    appendReplayDischargeAudit,
    type DischargeDwellEvidence,
    type DischargeObservation,
    type ReplayDischargeAudit,
    reportReplayDischargeAuditFailure,
} from '../lib/replayDischargeAudit';
import { consumeHopperAttempt, hopperAttempted } from './useHopperControl';

/** Matches R04 `ObservationQuality`. Duplicated so this slice does not import another feature. */
export type ObservationQuality = 'valid' | 'stale' | 'retransmit' | 'null' | 'spike' | 'poll_error' | 'reconnecting';

/** Door card status line while that door's automatic switch is on. null = nothing to say. */
export type FillAutoStatus = 'notReady' | 'fall' | 'floor' | 'ready' | 'sent' | 'failed' | 'cancelled' | 'reconnected';

export type DischargeDelivery =
    | { phase: 'started'; timeSec: number; bt: number }
    | { phase: 'settled'; accepted: boolean; timeSec: number; bt: number };

/** Door card status line while that door's automatic switch is on. null = nothing to say. */
export type DischargeAutoStatus = 'tp' | 'floor' | 'pid' | 'ready' | 'sent' | 'failed' | 'reconnected' | 'unavailable';

/** Last-valid age above this holds ordinary writes. Replay stays on. */
export const PROPOSED_OBSERVATION_STALE_LIMIT_MS = 5_000;

const cancelledHopperWaits = new Set<string>();
// A failed or unconfirmed hopper send, per wait. Module-wide like the attempt itself, so a remount keeps it.
const failedHopperWaits = new Set<string>();
// Per Charge wait: when it was first seen and the lowest valid BT since. Survives a view remount.
type HopperWait = {
    sinceMs: number;
    /** Sidecar read clock of the first current reading in this wait. null = none yet, floor not passed. */
    sinceDevice: number | null;
    /** Bottom search over post-floor readings. The hopper reads only its bottom. */
    seen: Turnaround;
    lastReceivedAtMs: number;
    epoch: number | undefined;
};
const hopperWaits = new Map<string, HopperWait>();
/**
 * Earliest the automatic hopper may open after a Charge wait starts. A floor, not a tuned value:
 * no drum is ready for the next Charge within a minute of Drop.
 */
const hopperFloorPassed = (wait: HopperWait, hostMs: number, deviceTimestamp: number | null | undefined) =>
    turnaroundFloorPassed(wait.sinceMs, hostMs, wait.sinceDevice, deviceTimestamp);

// Session lifetime, including view remount and Drop undo. An ambiguous delivery is still an attempt.
const dischargeAttemptedSessions = new Set<string>();
/**
 * Earliest roast time an automatic discharge may open. A floor, not a tuned value: no real roast
 * drops within three minutes of Charge, and a manual Drop is never gated.
 */
const DISCHARGE_FLOOR_SEC = 180;
/**
 * Per live Charge session, the sidecar read clock of its first reading taken after Charge. Every
 * floor must also pass on this clock: the host clock behind `elapsed` and `nowMs` can be set
 * forward. `before` is the reading already held when the session appeared; it predates Charge, so
 * only a newer one starts the clock.
 */
const dischargeDeviceStarts = new Map<string, { before: number | null; start: number | null }>();

/**
 * How a new valid reading continues a door action's one-second hold. Both clocks must move forward
 * and neither may skip more than `gapMs`; anything else starts the hold over. Shared by the hopper
 * and discharge doors. `device` is the sidecar read clock in seconds, `receipt` the host clock in ms.
 */
export const dwellStep = (
    last: { device: number; receipt: number } | null,
    device: number,
    receipt: number,
    gapMs: number,
): 'same' | 'reset' | 'start' | 'extend' => {
    if (!last) return 'start';
    if (last.device === device && last.receipt === receipt) return 'same';
    if (device <= last.device || receipt <= last.receipt) return 'reset';
    return (device - last.device) * 1000 > gapMs || receipt - last.receipt > gapMs ? 'start' : 'extend';
};
/** The hold has lasted a second on both clocks. */
export const dwellHeld = (firstDevice: number, firstReceipt: number, device: number, receipt: number) =>
    device - firstDevice >= 1 && receipt - firstReceipt >= 1000;

type DoorAutomationInputs = {
    hopperWaitId?: string | null;
    hopperOpenAllowed: boolean;
    fillTargetBt: number | null;
    dischargeTargetBt: number | null;
    writeFillOpen?: (signal: AbortSignal, canDispatch: () => boolean) => Promise<DoorProbeResult | null>;
    sessionId?: string | null;
    auditOwnerId?: string;
    auditActorId?: string;
    liveBt: number | null;
    elapsed: number;
    roasting: boolean;
    /** Replay's actual-TP fact: a fallback TP does not count. */
    afterTurningPoint: boolean;
    pidEngaged: boolean;
    roastFinished: boolean;
    sidecarConnected: boolean;
    reconnecting: boolean;
    observationQuality: ObservationQuality | null;
    lastValidReceivedAtMs?: number | null;
    lastValidDeviceTimestamp?: number | null;
    pollIntervalMs?: number;
    nowMs?: number | null;
    lastValidAgeHold: boolean;
    onDischargeDelivery?: (event: DischargeDelivery) => void;
    connectionEpoch?: number;
    dischargeOpenSupported: boolean;
    roaster: string | null;
    writeDischargeOpen?: (signal: AbortSignal) => Promise<DoorProbeResult | null>;
    writePreDropOutputs?: (signal: AbortSignal) => Promise<void>;
    writeDischargeClose?: (signal: AbortSignal) => Promise<void>;
    dischargeAssist: DischargeAssist;
};

export const useDoorAutomation = ({
    hopperWaitId,
    hopperOpenAllowed,
    fillTargetBt,
    dischargeTargetBt,
    writeFillOpen,
    sessionId,
    auditOwnerId,
    auditActorId,
    liveBt,
    elapsed,
    roasting,
    afterTurningPoint,
    pidEngaged,
    roastFinished,
    sidecarConnected,
    reconnecting,
    observationQuality,
    lastValidReceivedAtMs,
    lastValidDeviceTimestamp,
    pollIntervalMs,
    nowMs,
    lastValidAgeHold,
    onDischargeDelivery,
    connectionEpoch,
    dischargeOpenSupported,
    roaster,
    writeDischargeOpen,
    writePreDropOutputs,
    writeDischargeClose,
    dischargeAssist,
}: DoorAutomationInputs) => {
    const hasFill = fillTargetBt != null && Number.isFinite(fillTargetBt);
    const hasDischarge = dischargeTargetBt != null && Number.isFinite(dischargeTargetBt);
    // Door automation runs only on the connection it was armed on. Arming happens when the switch
    // turns on, on a new Charge wait (hopper), or on a new Charge (discharge). A replacement link
    // mid-wait or mid-roast needs the switch turned off and on. An unset epoch adopts the first one.
    const fillArmKey = hasFill ? (hopperWaitId ?? '') : null;
    const [fillArm, setFillArm] = useState({ key: fillArmKey, epoch: connectionEpoch });
    if (fillArm.key !== fillArmKey || (fillArm.epoch == null && connectionEpoch != null))
        setFillArm({ key: fillArmKey, epoch: connectionEpoch });
    const fillArmed =
        hasFill && fillArm.key === fillArmKey && connectionEpoch != null && fillArm.epoch === connectionEpoch;
    const dischargeArmKey = hasDischarge ? (sessionId ?? '') : null;
    const [dischargeArm, setDischargeArm] = useState({ key: dischargeArmKey, epoch: connectionEpoch });
    if (dischargeArm.key !== dischargeArmKey || (dischargeArm.epoch == null && connectionEpoch != null))
        setDischargeArm({ key: dischargeArmKey, epoch: connectionEpoch });
    const dischargeArmed =
        hasDischarge &&
        dischargeArm.key === dischargeArmKey &&
        connectionEpoch != null &&
        dischargeArm.epoch === connectionEpoch;

    // Each door has its own generation: a heat stop or the other door must not cancel its delivery.
    const fillGenRef = useRef(0);
    const dischargeGenRef = useRef(0);
    const fillController = useRef<AbortController | null>(null);
    const dischargeController = useRef<AbortController | null>(null);
    const [fillWriting, setFillWriting] = useState(false);
    const [dischargeWriting, setDischargeWriting] = useState(false);
    // Set with dischargeWriting, but readable by Replay's heat effect in the same flush.
    const dischargeSendingRef = useRef(false);
    const [dischargeOutcome, setDischargeOutcome] = useState<{ sessionId: string; sent: boolean } | null>(null);
    const [, setCancelTick] = useState(0);
    const dischargeDwell = useRef<DischargeDwellEvidence | null>(null);
    const fillDwell = useRef<{
        firstDevice: number;
        firstReceipt: number;
        device: number;
        receipt: number;
        judged: number;
        age: number;
    } | null>(null);
    const dischargeObservation = useRef<{ sample: DischargeObservation; monotonicMs: number } | null>(null);
    const onDischargeDeliveryRef = useRef(onDischargeDelivery);
    useLayoutEffect(() => {
        onDischargeDeliveryRef.current = onDischargeDelivery;
    }, [onDischargeDelivery]);
    const dischargeFlight = useRef<{ timeSec: number; bt: number } | null>(null);
    const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const closeAbortRef = useRef<AbortController | null>(null);
    const closeSessionRef = useRef<string | null>(null);
    const dischargeAssistRef = useRef(dischargeAssist);
    const writeDischargeCloseRef = useRef(writeDischargeClose);
    const sessionIdRef = useRef(sessionId);
    useLayoutEffect(() => {
        dischargeAssistRef.current = dischargeAssist;
        writeDischargeCloseRef.current = writeDischargeClose;
        sessionIdRef.current = sessionId;
    }, [dischargeAssist, writeDischargeClose, sessionId]);
    const clearDischargeClose = useCallback(() => {
        if (closeTimerRef.current != null) {
            clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
        }
        closeAbortRef.current?.abort();
        closeAbortRef.current = null;
    }, []);
    const armDischargeClose = useCallback(
        (forSession: string) => {
            const assist = dischargeAssistRef.current;
            const writeClose = writeDischargeCloseRef.current;
            if (!assist.closeEnabled || writeClose == null || sessionIdRef.current !== forSession) return;
            clearDischargeClose();
            closeSessionRef.current = forSession;
            const controller = new AbortController();
            closeAbortRef.current = controller;
            closeTimerRef.current = setTimeout(() => {
                closeTimerRef.current = null;
                if (
                    controller.signal.aborted ||
                    !dischargeAssistRef.current.closeEnabled ||
                    (sessionIdRef.current != null && sessionIdRef.current !== forSession)
                ) {
                    return;
                }
                void writeClose(controller.signal).catch(() => undefined);
            }, assist.closeSec * 1000);
        },
        [clearDischargeClose],
    );
    useEffect(() => {
        if (!dischargeAssist.closeEnabled) clearDischargeClose();
    }, [dischargeAssist.closeEnabled, clearDischargeClose]);
    // An accepted discharge ends the roast, which clears sessionId. Only another batch cancels the pending close.
    useEffect(() => {
        if (sessionId != null && sessionId !== closeSessionRef.current) clearDischargeClose();
    }, [sessionId, clearDischargeClose]);
    useEffect(() => clearDischargeClose, [clearDischargeClose]);
    const settleDischarge = useCallback((accepted: boolean) => {
        const flight = dischargeFlight.current;
        if (!flight) return;
        dischargeFlight.current = null;
        onDischargeDeliveryRef.current?.({
            phase: 'settled',
            accepted,
            timeSec: flight.timeSec,
            bt: flight.bt,
        });
    }, []);
    const dischargeSending = useCallback(() => dischargeSendingRef.current, []);

    // Switching a door off, a replaced connection, or a new batch abandons that door's pending delivery.
    useEffect(() => {
        if (fillArmed) return;
        fillGenRef.current += 1;
        fillController.current?.abort();
        fillDwell.current = null;
        setFillWriting(false);
    }, [fillArmed]);
    const abandonDischarge = useCallback(() => {
        dischargeGenRef.current += 1;
        dischargeController.current?.abort();
        dischargeDwell.current = null;
        dischargeSendingRef.current = false;
        setDischargeWriting(false);
        settleDischarge(false);
    }, [settleDischarge]);
    useEffect(() => {
        if (!dischargeArmed) abandonDischarge();
    }, [dischargeArmed, abandonDischarge]);
    // A new session re-arms in the same render, so the armed check alone never sees it.
    const dischargeSessionRef = useRef(sessionId);
    useEffect(() => {
        if (dischargeSessionRef.current === sessionId) return;
        dischargeSessionRef.current = sessionId;
        abandonDischarge();
    }, [sessionId, abandonDischarge]);
    useEffect(
        () => () => {
            fillGenRef.current += 1;
            fillController.current?.abort();
        },
        [],
    );
    useEffect(
        () => () => {
            dischargeGenRef.current += 1;
            dischargeController.current?.abort();
            settleDischarge(false);
        },
        [settleDischarge],
    );

    /** A manual hopper command ends automatic opening for this wait. Heat changes do not. */
    const cancelHopperWait = useCallback(() => {
        if (!hopperWaitId) return;
        cancelledHopperWaits.add(hopperWaitId);
        fillGenRef.current += 1;
        fillController.current?.abort();
        fillDwell.current = null;
        setFillWriting(false);
        setCancelTick((n) => n + 1);
    }, [hopperWaitId]);

    // Render-phase and idempotent. Only the current session is kept.
    if (roasting && sessionId) {
        let clock = dischargeDeviceStarts.get(sessionId);
        if (!clock) {
            clock = { before: lastValidDeviceTimestamp ?? null, start: null };
            dischargeDeviceStarts.clear();
            dischargeDeviceStarts.set(sessionId, clock);
        }
        if (
            clock.start == null &&
            !reconnecting &&
            observationQuality === 'valid' &&
            !lastValidAgeHold &&
            lastValidDeviceTimestamp != null &&
            Number.isFinite(lastValidDeviceTimestamp) &&
            (clock.before == null || lastValidDeviceTimestamp > clock.before)
        )
            clock.start = lastValidDeviceTimestamp;
    }
    const dischargeDeviceStart = sessionId ? dischargeDeviceStarts.get(sessionId)?.start : undefined;
    const dischargeFloorPassed =
        elapsed >= DISCHARGE_FLOOR_SEC &&
        dischargeDeviceStart != null &&
        lastValidDeviceTimestamp != null &&
        lastValidDeviceTimestamp - dischargeDeviceStart >= DISCHARGE_FLOOR_SEC;

    // The automatic hopper opens only once BT has fallen below the row and risen back, never on the
    // Drop-time BT. Tracked with Replay off too, so arming late still finds the fall. Render-phase
    // and idempotent. Any Charge ends every wait: Drop undo returns to the same wait id.
    // No wait id means no wait: Drop undo under a wait PID hides the roasting render from this hook.
    if (roasting || !hopperWaitId) hopperWaits.clear();
    else if (hopperWaitId && nowMs != null && Number.isFinite(nowMs)) {
        const known = hopperWaits.get(hopperWaitId);
        // Another connection's readings are not this wait's evidence: the wait starts over on it.
        const wait: HopperWait =
            known && (known.epoch == null || connectionEpoch == null || known.epoch === connectionEpoch)
                ? known
                : {
                      sinceMs: nowMs,
                      sinceDevice: null,
                      seen: newTurnaround(),
                      lastReceivedAtMs: Number.NEGATIVE_INFINITY,
                      epoch: connectionEpoch,
                  };
        wait.epoch ??= connectionEpoch;
        const current =
            !reconnecting &&
            observationQuality === 'valid' &&
            liveBt != null &&
            liveBt >= 0 &&
            liveBt <= 400 &&
            lastValidReceivedAtMs != null &&
            nowMs >= lastValidReceivedAtMs &&
            nowMs - lastValidReceivedAtMs <= PROPOSED_OBSERVATION_STALE_LIMIT_MS;
        // A reading cached from before the wait would start the read clock early.
        if (
            current &&
            wait.sinceDevice == null &&
            lastValidDeviceTimestamp != null &&
            Number.isFinite(lastValidDeviceTimestamp) &&
            lastValidReceivedAtMs >= wait.sinceMs
        )
            wait.sinceDevice = lastValidDeviceTimestamp;
        if (
            current &&
            // Each reading counts once, and only one received after the first minute: a probe blip
            // at Drop, or a late render of an early reading, is never the fall.
            lastValidReceivedAtMs > wait.lastReceivedAtMs &&
            hopperFloorPassed(wait, lastValidReceivedAtMs, lastValidDeviceTimestamp)
        ) {
            wait.seen = noteTurnaround(wait.seen, liveBt);
            wait.lastReceivedAtMs = lastValidReceivedAtMs;
        }
        hopperWaits.set(hopperWaitId, wait);
    }
    const hopperWait = hopperWaitId ? hopperWaits.get(hopperWaitId) : undefined;

    const fillEligible =
        fillArmed &&
        fillTargetBt != null &&
        !roasting &&
        hopperOpenAllowed &&
        !!hopperWaitId &&
        !cancelledHopperWaits.has(hopperWaitId) &&
        dischargeOpenSupported &&
        !!writeFillOpen &&
        !reconnecting &&
        observationQuality === 'valid' &&
        liveBt != null &&
        Number.isFinite(liveBt) &&
        liveBt >= fillTargetBt &&
        // Risen off the bottom, not merely wobbling across the target.
        liveBt >= (hopperWait?.seen.min ?? Number.POSITIVE_INFINITY) + TURNAROUND_RISE_C &&
        liveBt >= 0 &&
        liveBt <= 400 &&
        pollIntervalMs != null &&
        Number.isFinite(pollIntervalMs) &&
        pollIntervalMs > 0 &&
        pollIntervalMs <= 1000 &&
        lastValidDeviceTimestamp != null &&
        Number.isFinite(lastValidDeviceTimestamp) &&
        lastValidReceivedAtMs != null &&
        Number.isFinite(lastValidReceivedAtMs) &&
        nowMs != null &&
        Number.isFinite(nowMs) &&
        nowMs >= lastValidReceivedAtMs &&
        nowMs - lastValidReceivedAtMs <= pollIntervalMs * 1.5 &&
        !!hopperWait &&
        hopperWait.seen.min < fillTargetBt &&
        hopperFloorPassed(hopperWait, nowMs, lastValidDeviceTimestamp);
    const fillEligibility = useRef(false);
    useLayoutEffect(() => {
        fillEligibility.current = fillEligible;
        if (!fillEligible) fillDwell.current = null;
    }, [fillEligible]);
    useEffect(() => {
        if (!fillEligible || !hopperWaitId) {
            fillDwell.current = null;
            return;
        }
        const gap = pollIntervalMs * 1.5;
        const dwell = fillDwell.current;
        const step = dwellStep(dwell, lastValidDeviceTimestamp, lastValidReceivedAtMs, gap);
        if (step === 'same') return;
        if (step === 'reset') {
            fillDwell.current = null;
            return;
        }
        if (step === 'start' || !dwell) {
            fillDwell.current = {
                firstDevice: lastValidDeviceTimestamp,
                firstReceipt: nowMs,
                device: lastValidDeviceTimestamp,
                receipt: lastValidReceivedAtMs,
                judged: performance.now(),
                age: nowMs - lastValidReceivedAtMs,
            };
            return;
        }
        dwell.device = lastValidDeviceTimestamp;
        dwell.receipt = lastValidReceivedAtMs;
        dwell.judged = performance.now();
        dwell.age = nowMs - lastValidReceivedAtMs;
        if (
            !dwellHeld(dwell.firstDevice, dwell.firstReceipt, dwell.device, dwell.receipt) ||
            fillWriting ||
            hopperAttempted(hopperWaitId)
        )
            return;
        consumeHopperAttempt(hopperWaitId);
        const gen = ++fillGenRef.current;
        const controller = new AbortController();
        fillController.current = controller;
        setFillWriting(true);
        const waitId = hopperWaitId;
        const evidence = dwell;
        void writeFillOpen(
            controller.signal,
            () =>
                gen === fillGenRef.current &&
                !controller.signal.aborted &&
                fillEligibility.current &&
                fillDwell.current === evidence &&
                evidence.age + performance.now() - evidence.judged <= gap,
        ).then(
            (response) => {
                if (gen !== fillGenRef.current) return;
                setFillWriting(false);
                if (response?.wrote !== 1) {
                    failedHopperWaits.add(waitId);
                    setCancelTick((n) => n + 1);
                }
            },
            () => {
                if (gen !== fillGenRef.current) return;
                setFillWriting(false);
                failedHopperWaits.add(waitId);
                setCancelTick((n) => n + 1);
            },
        );
    }, [
        fillEligible,
        hopperWaitId,
        writeFillOpen,
        pollIntervalMs,
        lastValidDeviceTimestamp,
        lastValidReceivedAtMs,
        nowMs,
        fillWriting,
    ]);

    // Stirrer and cooler lead. Same gates as an ordinary BT write: before TP the BT falls
    // through the discharge threshold, and a held observation is not a reading.
    const dropBt = dischargeTargetBt;
    const preDropSession = useRef<string | null>(null);
    const preDropConfirm = useRef<{ deviceTimestamp: number; count: number } | null>(null);
    useEffect(() => {
        if (
            !dischargeAssist.enabled ||
            !dischargeArmed ||
            pidEngaged ||
            !sidecarConnected ||
            roastFinished ||
            !roasting ||
            reconnecting ||
            observationQuality !== 'valid' ||
            lastValidAgeHold ||
            !afterTurningPoint ||
            !dischargeFloorPassed ||
            !sessionId ||
            !dischargeOpenSupported ||
            !writePreDropOutputs ||
            dropBt == null ||
            liveBt == null ||
            lastValidDeviceTimestamp == null ||
            !Number.isFinite(lastValidDeviceTimestamp) ||
            !preDropLeadDue(dropBt, liveBt, dischargeAssist.leadC)
        ) {
            preDropConfirm.current = null;
            return;
        }
        // A render cannot count twice; only a newer sidecar read is another observation.
        const seen = preDropConfirm.current;
        if (seen?.deviceTimestamp === lastValidDeviceTimestamp) return;
        const count = seen && lastValidDeviceTimestamp > seen.deviceTimestamp ? seen.count + 1 : 1;
        preDropConfirm.current = { deviceTimestamp: lastValidDeviceTimestamp, count };
        if (count < PRE_DROP_CONFIRM_SAMPLES) return;
        if (preDropSession.current === sessionId || dischargeAttemptedSessions.has(sessionId)) return;
        preDropSession.current = sessionId;
        const controller = new AbortController();
        void writePreDropOutputs(controller.signal);
    }, [
        dischargeAssist.enabled,
        dischargeAssist.leadC,
        dischargeArmed,
        pidEngaged,
        sidecarConnected,
        roastFinished,
        roasting,
        reconnecting,
        observationQuality,
        lastValidAgeHold,
        afterTurningPoint,
        dischargeFloorPassed,
        sessionId,
        dischargeOpenSupported,
        writePreDropOutputs,
        dropBt,
        liveBt,
        lastValidDeviceTimestamp,
    ]);

    // biome-ignore lint/correctness/useExhaustiveDependencies: each ownership boundary must restart physical confirmation
    useEffect(() => {
        dischargeDwell.current = null;
    }, [
        dischargeTargetBt,
        dischargeArmed,
        afterTurningPoint,
        roasting,
        reconnecting,
        pidEngaged,
        roastFinished,
        sessionId,
        auditOwnerId,
        auditActorId,
        connectionEpoch,
        pollIntervalMs,
    ]);

    useEffect(() => {
        let dischargeConfirmed = false;
        const targetBt = dischargeTargetBt;
        // A render or elapsed tick cannot extend the physical hold; both clocks must advance on a new valid read.
        const maxObservationGapMs = pollIntervalMs != null ? pollIntervalMs * 1.5 : 0;
        if (
            !dischargeArmed ||
            targetBt == null ||
            pidEngaged ||
            !sidecarConnected ||
            roastFinished ||
            !roasting ||
            reconnecting ||
            !afterTurningPoint ||
            !dischargeFloorPassed ||
            !dischargeOpenSupported ||
            !writeDischargeOpen ||
            !sessionId ||
            !auditOwnerId ||
            !auditActorId ||
            connectionEpoch == null ||
            liveBt == null ||
            !Number.isFinite(liveBt) ||
            liveBt < targetBt ||
            liveBt < 0 ||
            liveBt > 400 ||
            observationQuality !== 'valid' ||
            pollIntervalMs == null ||
            !Number.isFinite(pollIntervalMs) ||
            pollIntervalMs <= 0 ||
            pollIntervalMs > 1_000 ||
            lastValidReceivedAtMs == null ||
            !Number.isFinite(lastValidReceivedAtMs) ||
            lastValidDeviceTimestamp == null ||
            !Number.isFinite(lastValidDeviceTimestamp) ||
            nowMs == null ||
            !Number.isFinite(nowMs) ||
            nowMs < lastValidReceivedAtMs ||
            nowMs - lastValidReceivedAtMs > maxObservationGapMs
        ) {
            dischargeDwell.current = null;
            dischargeObservation.current = null;
        } else {
            const observation: DischargeObservation = {
                rawBt: liveBt,
                elapsed,
                deviceTimestamp: lastValidDeviceTimestamp,
                receivedAtMs: lastValidReceivedAtMs,
                judgedAtMs: nowMs,
                ageMs: nowMs - lastValidReceivedAtMs,
                quality: 'valid',
            };
            dischargeObservation.current = { sample: observation, monotonicMs: performance.now() };
            const dwell = dischargeDwell.current;
            const step = dwellStep(
                dwell && { device: dwell.lastDeviceTimestamp, receipt: dwell.lastReceivedAtMs },
                lastValidDeviceTimestamp,
                lastValidReceivedAtMs,
                maxObservationGapMs,
            );
            if (step !== 'same') {
                if (step === 'reset') {
                    dischargeDwell.current = null;
                    dischargeObservation.current = null;
                } else if (step === 'start' || !dwell) {
                    dischargeDwell.current = {
                        firstDeviceTimestamp: lastValidDeviceTimestamp,
                        lastDeviceTimestamp: lastValidDeviceTimestamp,
                        // A cached valid read cannot backdate confirmation across rearming or a plan/TP reset.
                        firstReceivedAtMs: nowMs,
                        lastReceivedAtMs: lastValidReceivedAtMs,
                        count: 1,
                        minRawBt: liveBt,
                        maxRawBt: liveBt,
                        maxDeviceGapMs: 0,
                        maxReceiptGapMs: 0,
                        samples: [observation],
                    };
                } else {
                    dwell.maxDeviceGapMs = Math.max(
                        dwell.maxDeviceGapMs,
                        (lastValidDeviceTimestamp - dwell.lastDeviceTimestamp) * 1_000,
                    );
                    dwell.maxReceiptGapMs = Math.max(
                        dwell.maxReceiptGapMs,
                        lastValidReceivedAtMs - dwell.lastReceivedAtMs,
                    );
                    dwell.lastDeviceTimestamp = lastValidDeviceTimestamp;
                    dwell.lastReceivedAtMs = lastValidReceivedAtMs;
                    dwell.count += 1;
                    dwell.minRawBt = Math.min(dwell.minRawBt, liveBt);
                    dwell.maxRawBt = Math.max(dwell.maxRawBt, liveBt);
                    dwell.samples.push(observation);
                    if (dwell.samples.length > 64) dwell.samples.splice(1, 1);
                    dischargeConfirmed = dwellHeld(
                        dwell.firstDeviceTimestamp,
                        dwell.firstReceivedAtMs,
                        lastValidDeviceTimestamp,
                        lastValidReceivedAtMs,
                    );
                }
            }
        }
        if (
            dischargeConfirmed &&
            !dischargeWriting &&
            !dischargeAttemptedSessions.has(sessionId ?? '') &&
            targetBt != null &&
            liveBt != null &&
            sessionId &&
            auditOwnerId &&
            auditActorId &&
            connectionEpoch != null &&
            writeDischargeOpen
        ) {
            const dwell = dischargeDwell.current;
            const observation = dischargeObservation.current;
            if (!dwell || !observation || pollIntervalMs == null) return;
            const commandId = crypto.randomUUID();
            const intent: ReplayDischargeAudit = {
                kind: 'intent',
                schemaVersion: 2,
                ownerId: auditOwnerId,
                actorId: auditActorId,
                commandId,
                recordedAtMs: Date.now(),
                appVersion: __APP_VERSION__,
                sessionId,
                connectionEpoch,
                roaster,
                temperatureUnit: 'celsius',
                afterTurningPoint: true,
                // The door card has no plan row; the audit schema keeps the fields.
                stepIndex: 0,
                requested: { action: 'discharge_open', command: 5, targetBt, t: 0, trigger: 'bt' },
                plan: null,
                policy: { requiredDwellMs: 1000, pollIntervalMs, maxObservationGapMs },
                observation: observation.sample,
                dwell,
                physicalDoorState: 'unknown',
            };
            // Delivery can be ambiguous. Consume this one attempt before sending.
            dischargeAttemptedSessions.add(sessionId);
            dischargeGenRef.current += 1;
            const gen = dischargeGenRef.current;
            const controller = new AbortController();
            dischargeController.current = controller;
            const issued = { timeSec: elapsed, bt: liveBt };
            dischargeFlight.current = issued;
            onDischargeDeliveryRef.current?.({ phase: 'started', ...issued });
            dischargeSendingRef.current = true;
            setDischargeWriting(true);
            void (async () => {
                try {
                    await appendReplayDischargeAudit(intent);
                } catch (error) {
                    reportReplayDischargeAuditFailure(error);
                    if (gen === dischargeGenRef.current) {
                        dischargeSendingRef.current = false;
                        setDischargeWriting(false);
                        setDischargeOutcome({ sessionId, sent: false });
                        settleDischarge(false);
                    }
                    return;
                }
                let outcome: Extract<ReplayDischargeAudit, { kind: 'result' }>['outcome'] = 'cancelled_before_dispatch';
                let dispatchedAtMs: number | null = null;
                let dispatchObservation: DischargeObservation | null = null;
                let response: DoorProbeResult | null = null;
                let error: Extract<ReplayDischargeAudit, { kind: 'result' }>['error'] = null;
                const latest = dischargeObservation.current;
                const currentDwell = dischargeDwell.current;
                // Disk IO can stall while React receives new observations, or while the entire UI is paused.
                const ageMs = latest
                    ? latest.sample.ageMs + performance.now() - latest.monotonicMs
                    : Number.POSITIVE_INFINITY;
                if (
                    gen === dischargeGenRef.current &&
                    !controller.signal.aborted &&
                    latest &&
                    currentDwell === dwell &&
                    currentDwell.lastDeviceTimestamp - currentDwell.firstDeviceTimestamp >= 1 &&
                    currentDwell.lastReceivedAtMs - currentDwell.firstReceivedAtMs >= 1_000 &&
                    ageMs <= maxObservationGapMs
                ) {
                    dispatchObservation = {
                        ...latest.sample,
                        judgedAtMs: latest.sample.receivedAtMs + ageMs,
                        ageMs,
                    };
                    dispatchedAtMs = Date.now();
                    try {
                        response = await writeDischargeOpen(controller.signal);
                        outcome =
                            response == null ? 'cancelled_before_dispatch' : response.wrote === 5 ? 'sent' : 'failed';
                        if (response == null) dispatchedAtMs = null;
                    } catch (cause) {
                        // A lost/aborted response cannot establish whether the sidecar sent the command.
                        outcome = 'unconfirmed';
                        error = isSidecarHttpError(cause)
                            ? { kind: 'sidecar', status: cause.status }
                            : {
                                  kind:
                                      (cause instanceof Error || cause instanceof DOMException) &&
                                      cause.name === 'AbortError'
                                          ? 'abort'
                                          : (cause instanceof Error || cause instanceof DOMException) &&
                                              cause.name === 'TimeoutError'
                                            ? 'timeout'
                                            : 'unknown',
                              };
                    }
                }
                if (outcome === 'sent' && sessionId) armDischargeClose(sessionId);
                try {
                    await appendReplayDischargeAudit({
                        kind: 'result',
                        schemaVersion: 2,
                        ownerId: intent.ownerId,
                        actorId: intent.actorId,
                        sessionId: intent.sessionId,
                        commandId,
                        recordedAtMs: Date.now(),
                        outcome,
                        dispatchedAtMs,
                        dispatchObservation,
                        response,
                        error,
                        aborted: controller.signal.aborted,
                        physicalDoorState: 'unknown',
                    });
                } catch (error) {
                    reportReplayDischargeAuditFailure(error);
                } finally {
                    if (gen === dischargeGenRef.current) {
                        dischargeSendingRef.current = false;
                        setDischargeWriting(false);
                        setDischargeOutcome({ sessionId, sent: outcome === 'sent' });
                        // Accepted delivery ends the roast at the issuing sample. Failure, timeout, and abort do not.
                        settleDischarge(outcome === 'sent');
                    }
                }
            })();
            return;
        }
    }, [
        dischargeArmed,
        dischargeTargetBt,
        pidEngaged,
        sidecarConnected,
        roastFinished,
        roasting,
        reconnecting,
        afterTurningPoint,
        dischargeFloorPassed,
        dischargeOpenSupported,
        writeDischargeOpen,
        sessionId,
        auditOwnerId,
        auditActorId,
        connectionEpoch,
        liveBt,
        elapsed,
        observationQuality,
        pollIntervalMs,
        lastValidReceivedAtMs,
        lastValidDeviceTimestamp,
        nowMs,
        dischargeWriting,
        roaster,
        settleDischarge,
        armDischargeClose,
    ]);

    const doorReplaced = (epoch: number | undefined) =>
        epoch != null && connectionEpoch != null && epoch !== connectionEpoch;
    const fillStatus: FillAutoStatus | null =
        !hasFill || roasting || !hopperWaitId || fillTargetBt == null
            ? null
            : cancelledHopperWaits.has(hopperWaitId)
              ? 'cancelled'
              : failedHopperWaits.has(hopperWaitId)
                ? 'failed'
                : hopperAttempted(hopperWaitId)
                  ? 'sent'
                  : doorReplaced(fillArm.epoch)
                    ? 'reconnected'
                    : !hopperOpenAllowed || !dischargeOpenSupported || !writeFillOpen
                      ? 'notReady'
                      : !hopperWait || !(hopperWait.seen.min < fillTargetBt)
                        ? 'fall'
                        : nowMs == null || !hopperFloorPassed(hopperWait, nowMs, lastValidDeviceTimestamp)
                          ? 'floor'
                          : 'ready';
    const dischargeStatus: DischargeAutoStatus | null =
        !hasDischarge || !roasting || !sessionId
            ? null
            : dischargeAttemptedSessions.has(sessionId)
              ? dischargeOutcome?.sessionId === sessionId && dischargeOutcome.sent
                  ? 'sent'
                  : dischargeWriting
                    ? 'ready'
                    : 'failed'
              : doorReplaced(dischargeArm.epoch)
                ? 'reconnected'
                : !dischargeOpenSupported || !writeDischargeOpen || !auditOwnerId || !auditActorId
                  ? 'unavailable'
                  : pidEngaged
                    ? 'pid'
                    : !afterTurningPoint
                      ? 'tp'
                      : !dischargeFloorPassed
                        ? 'floor'
                        : 'ready';

    return { fillStatus, dischargeStatus, cancelHopperWait, dischargeWriting, dischargeSending };
};
