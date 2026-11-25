import { newTurnaround, noteTurnaround, turnaroundFloorPassed } from '@shared/lib/batchTurnaround';
import { useCallback, useEffect, useRef, useState } from 'react';

export type ReheatStatus =
    | 'trough'
    | 'unconfirmed'
    | 'belowTarget'
    | 'applied'
    | 'targetReached'
    | 'stopped'
    | 'failed';

type Phase = 'idle' | 'trough' | 'sending' | 'applied' | 'stopped' | 'failed';

/** After this long without a write the panel says so. Nothing is written on a timer. */
export const REHEAT_UNCONFIRMED_AFTER_MS = 180_000;

const noEvidence = () => ({ seen: newTurnaround(), at: Number.NEGATIVE_INFINITY, hits: 0 });

/**
 * Between batches: after Drop, wait for BT to bottom out and rise to the reheat BT, then set one
 * fixed heat. Without a reheat BT the confirmed rise itself is the moment.
 * The hopper opens at its own target; this only reheats. One write per wait, never retried,
 * never repeated after a manual heat change, and never on a timer: without a confirmed rise it
 * does not write. Heat stays as set when the target passes without Charge.
 */
export const useReheatControl = ({
    enabled,
    heater,
    targetBt,
    writable,
    roasting,
    roastFinished,
    liveBt,
    btValid,
    btReceivedAtMs,
    btDeviceTimestamp,
    connectionEpoch,
    fillTargetBt,
    nowMs,
    writeHeater,
    beforeWrite,
    cancelWrite,
}: {
    enabled: boolean;
    /** Operator heat for the reheat, already within the machine bounds. null = unset, never runs. */
    heater: number | null;
    /** BT (°C) on the rise at which that heat is set. null = as soon as the rise is confirmed. */
    targetBt: number | null;
    /** Heater writable now: connected, not reconnecting, no PID, no Replay, entitled. */
    writable: boolean;
    roasting: boolean;
    /** Drop recorded. Its rising edge starts the wait. */
    roastFinished: boolean;
    liveBt: number | null;
    /** Current raw BT is a valid, fresh observation. */
    btValid: boolean;
    /** Receipt time of that observation. Each reading counts once. */
    btReceivedAtMs: number | null | undefined;
    /** Sidecar read clock of that observation, in seconds. The floor must hold on it too: the host clock can be set forward. */
    btDeviceTimestamp: number | null | undefined;
    /** A replaced connection restarts the bottom search. */
    connectionEpoch: number | undefined;
    /** Hopper card target, for the status line only. */
    fillTargetBt: number | null;
    nowMs: number | null | undefined;
    writeHeater: (value: number) => Promise<number | null>;
    /** Runs right before the write, e.g. to cancel a Drop safe-off retry that would overwrite it. */
    beforeWrite?: () => void;
    /** Drops a write still queued when the wait ends or the operator takes the heater. */
    cancelWrite?: () => void;
}) => {
    const [phase, setPhase] = useState<Phase>('idle');
    /** When this wait started. null = no clock, so nothing is judged. */
    const [sinceMs, setSinceMs] = useState<number | null>(null);
    /** Sidecar read clock of the first reading received in this wait. */
    const [sinceDevice, setSinceDevice] = useState<number | null>(null);
    if (
        phase === 'trough' &&
        btValid &&
        sinceMs != null &&
        btReceivedAtMs != null &&
        btReceivedAtMs >= sinceMs &&
        btDeviceTimestamp != null &&
        Number.isFinite(btDeviceTimestamp) &&
        sinceDevice == null
    )
        setSinceDevice(btDeviceTimestamp);
    const evidence = useRef(noEvidence());
    const generation = useRef(0);

    // Drop starts a wait. Drop undo while still roasting cancels it; a save clearing the flag later does not.
    const [prevFinished, setPrevFinished] = useState(roastFinished);
    if (roastFinished !== prevFinished) {
        setPrevFinished(roastFinished);
        if (roastFinished) {
            setPhase('trough');
            setSinceMs(nowMs ?? null);
            setSinceDevice(null);
        } else if (roasting) setPhase('idle');
    }
    // Charge ends the wait.
    const [prevRoasting, setPrevRoasting] = useState(roasting);
    if (roasting !== prevRoasting) {
        setPrevRoasting(roasting);
        if (roasting && !roastFinished) setPhase('idle');
    }
    // Another connection's readings are not this wait's evidence: the search starts over on it.
    const [prevEpoch, setPrevEpoch] = useState(connectionEpoch);
    if (connectionEpoch !== prevEpoch) {
        setPrevEpoch(connectionEpoch);
        if (phase === 'trough') {
            setSinceMs(nowMs ?? null);
            setSinceDevice(null);
        }
    }
    // Changed settings or unavailable control must not reuse an earlier crossing or cached reading.
    // biome-ignore lint/correctness/useExhaustiveDependencies: restart on eligibility changes, not on each reading
    useEffect(() => {
        evidence.current = { ...noEvidence(), at: btReceivedAtMs ?? Number.NEGATIVE_INFINITY };
    }, [phase, sinceMs, connectionEpoch, targetBt, heater, enabled, writable, btValid]);

    // A write still queued must not outlive the switch or the heater's owner.
    if (phase === 'sending' && (!enabled || !writable)) setPhase('stopped');
    const wasSending = useRef(false);
    useEffect(() => {
        if (wasSending.current && phase !== 'sending' && phase !== 'applied' && phase !== 'failed') {
            generation.current += 1;
            cancelWrite?.();
        }
        wasSending.current = phase === 'sending';
    }, [phase, cancelWrite]);

    const due =
        enabled &&
        heater != null &&
        writable &&
        phase === 'trough' &&
        btValid &&
        liveBt != null &&
        Number.isFinite(liveBt) &&
        sinceMs != null &&
        btReceivedAtMs != null &&
        // Only readings received after the first minute count: a probe blip at Drop is not a bottom.
        turnaroundFloorPassed(sinceMs, btReceivedAtMs, sinceDevice, btDeviceTimestamp);
    useEffect(() => {
        if (!due || liveBt == null || btReceivedAtMs == null) return;
        const wait = evidence.current;
        if (btReceivedAtMs <= wait.at) return;
        const previousBt = wait.seen.last;
        wait.seen = noteTurnaround(wait.seen, liveBt);
        wait.at = btReceivedAtMs;
        // Confirm a crossing with a second reading; a crossing before the safe rebound never fires late.
        const hit =
            wait.seen.rises > 0 &&
            (targetBt == null ||
                (wait.seen.min < targetBt &&
                    liveBt >= targetBt &&
                    (wait.hits > 0 || (previousBt != null && previousBt < targetBt))));
        wait.hits = hit ? wait.hits + 1 : 0;
        if (wait.hits < 2) return;
        const gen = ++generation.current;
        setPhase('sending');
        beforeWrite?.();
        void writeHeater(heater).then(
            (applied) => {
                if (gen === generation.current) setPhase(applied == null ? 'failed' : 'applied');
            },
            () => {
                if (gen === generation.current) setPhase('failed');
            },
        );
    }, [due, liveBt, btReceivedAtMs, heater, targetBt, writeHeater, beforeWrite]);

    /** A manual heat change owns the heater for the rest of this wait. */
    const stop = useCallback(() => {
        setPhase((current) => (current === 'trough' || current === 'sending' ? 'stopped' : current));
    }, []);

    const status: ReheatStatus | null = !enabled
        ? null
        : phase === 'trough' || phase === 'sending'
          ? sinceMs != null && nowMs != null && nowMs - sinceMs >= REHEAT_UNCONFIRMED_AFTER_MS
              ? targetBt == null
                  ? 'unconfirmed'
                  : 'belowTarget'
              : 'trough'
          : phase === 'applied'
            ? !roasting && fillTargetBt != null && liveBt != null && liveBt >= fillTargetBt
                ? 'targetReached'
                : 'applied'
            : phase === 'stopped' || phase === 'failed'
              ? phase
              : null;

    return { status, stop };
};
