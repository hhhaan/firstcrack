import {
    newTurnaround,
    noteTurnaround,
    TURNAROUND_RISE_C,
    type Turnaround,
    turnaroundFloorPassed,
} from '@shared/lib/batchTurnaround';
import type { DoorProbeResult } from '@shared/types/sidecar';
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from 'react';
import { consumeHopperAttempt, hopperAttempted } from './useHopperControl';

/** Matches R04 `ObservationQuality`. Duplicated so this slice does not import another feature. */
export type ObservationQuality = 'valid' | 'stale' | 'retransmit' | 'null' | 'spike' | 'poll_error' | 'reconnecting';

/** Door card status line while that door's automatic switch is on. null = nothing to say. */
export type FillAutoStatus = 'notReady' | 'fall' | 'floor' | 'ready' | 'sent' | 'failed' | 'cancelled' | 'reconnected';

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
    writeFillOpen?: (signal: AbortSignal, canDispatch: () => boolean) => Promise<DoorProbeResult | null>;
    liveBt: number | null;
    roasting: boolean;
    reconnecting: boolean;
    observationQuality: ObservationQuality | null;
    lastValidReceivedAtMs?: number | null;
    lastValidDeviceTimestamp?: number | null;
    pollIntervalMs?: number;
    nowMs?: number | null;
    connectionEpoch?: number;
    dischargeOpenSupported: boolean;
};

export const useDoorAutomation = ({
    hopperWaitId,
    hopperOpenAllowed,
    fillTargetBt,
    writeFillOpen,
    liveBt,
    roasting,
    reconnecting,
    observationQuality,
    lastValidReceivedAtMs,
    lastValidDeviceTimestamp,
    pollIntervalMs,
    nowMs,
    connectionEpoch,
    dischargeOpenSupported,
}: DoorAutomationInputs) => {
    const hasFill = fillTargetBt != null && Number.isFinite(fillTargetBt);
    // Door automation runs only on the connection it was armed on. Arming happens when the switch
    // turns on, on a new Charge wait (hopper), or on a new Charge (discharge). A replacement link
    // mid-wait or mid-roast needs the switch turned off and on. An unset epoch adopts the first one.
    const fillArmKey = hasFill ? (hopperWaitId ?? '') : null;
    const [fillArm, setFillArm] = useState({ key: fillArmKey, epoch: connectionEpoch });
    if (fillArm.key !== fillArmKey || (fillArm.epoch == null && connectionEpoch != null))
        setFillArm({ key: fillArmKey, epoch: connectionEpoch });
    const fillArmed =
        hasFill && fillArm.key === fillArmKey && connectionEpoch != null && fillArm.epoch === connectionEpoch;

    // Each door has its own generation: a heat stop or the other door must not cancel its delivery.
    const fillGenRef = useRef(0);
    const fillController = useRef<AbortController | null>(null);
    const [fillWriting, setFillWriting] = useState(false);
    const [, setCancelTick] = useState(0);
    const fillDwell = useRef<{
        firstDevice: number;
        firstReceipt: number;
        device: number;
        receipt: number;
        judged: number;
        age: number;
    } | null>(null);

    // Switching a door off, a replaced connection, or a new batch abandons that door's pending delivery.
    useEffect(() => {
        if (fillArmed) return;
        fillGenRef.current += 1;
        fillController.current?.abort();
        fillDwell.current = null;
        setFillWriting(false);
    }, [fillArmed]);
    useEffect(
        () => () => {
            fillGenRef.current += 1;
            fillController.current?.abort();
        },
        [],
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

    return { fillStatus, cancelHopperWait, doorReplaced };
};
