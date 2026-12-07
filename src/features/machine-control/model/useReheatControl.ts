import { clearWaitBottom, newWaitEvidence, noteWaitReading, type WaitEvidence } from '@shared/lib/batchTurnaround';
import { useCallback, useEffect, useRef, useState } from 'react';

export type ReheatTrigger = 'rise' | 'fall';

export type ReheatStatus =
    | 'peak'
    | 'preheat'
    | 'preheatNoBt'
    | 'trough'
    | 'unconfirmed'
    | 'belowTarget'
    | 'applied'
    | 'targetReached'
    | 'stopped'
    | 'failed';

type Phase = 'idle' | 'preheat' | 'trough' | 'sending' | 'applied' | 'stopped' | 'failed';

/** After this long without a write the panel says so. Nothing is written on a timer. */
export const REHEAT_UNCONFIRMED_AFTER_MS = 180_000;

/**
 * Fall trigger, on top of the bottom evidence: whether the rise was confirmed, the highest BT two
 * consecutive readings both reached since then, and the reading before the last one.
 */
type FallEvidence = { risen: boolean; peak: number | null; older: number | null };

const noFallEvidence = (): FallEvidence => ({ risen: false, peak: null, older: null });

/** Preheat has no bottom: only the last reading, to see an upward crossing. */
const noPreheatReading = () => ({ bt: null as number | null, at: Number.NEGATIVE_INFINITY });

/**
 * Preheat (before the first Charge): set the fixed heat once when BT crosses the reheat BT upward.
 * Without a reheat BT it does nothing in preheat — a cold machine only rises, so there is no bottom.
 *
 * Between batches: after Drop, wait for BT to bottom out and rise to the reheat BT, then set one
 * fixed heat. Without a reheat BT the confirmed rise itself is the moment.
 * The hopper opens at its own target; this only reheats. One write per wait, never retried,
 * never repeated after a manual heat change, and never on a timer: without a confirmed rise it
 * does not write. Heat stays as set when the target passes without Charge.
 *
 * `trigger: 'fall'` waits past that rise: the write happens when BT, having peaked above the reheat
 * BT, comes back down to it for two readings. Without a reheat BT or a seen peak it never writes.
 * Preheat is the same in both.
 */
export const useReheatControl = ({
    enabled,
    heater,
    targetBt,
    trigger = 'rise',
    writable,
    roasting,
    preheating,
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
    /** Which side of the between-batch BT curve the reheat BT is on. */
    trigger?: ReheatTrigger;
    /** Heater writable now: connected, not reconnecting, no PID, no Replay, entitled. */
    writable: boolean;
    roasting: boolean;
    /** Machine is preheating before any Charge of this session. Starts a preheat wait when nothing else is waiting. */
    preheating: boolean;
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
    /** Between batches: this wait's bottom evidence, and the connection it came from. */
    const evidence = useRef<{ wait: WaitEvidence; epoch: number | undefined; fall: FallEvidence } | null>(null);
    const preheatReading = useRef(noPreheatReading());
    const generation = useRef(0);

    // Drop starts a wait. Drop undo while still roasting cancels it; a save clearing the flag later does not.
    const [prevFinished, setPrevFinished] = useState(roastFinished);
    if (roastFinished !== prevFinished) {
        setPrevFinished(roastFinished);
        if (roastFinished) {
            setPhase('trough');
            setSinceMs(nowMs ?? null);
        } else if (roasting) setPhase('idle');
    }
    // Preheat starts its own wait only when no other wait (or its result) holds the heater.
    if (phase === 'idle' && preheating && !roasting && !roastFinished) {
        setPhase('preheat');
        setSinceMs(nowMs ?? null);
    } else if (phase === 'preheat' && !preheating) setPhase('idle');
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
        if (phase === 'trough') setSinceMs(nowMs ?? null);
    }
    // Changed settings or unavailable control must not reuse an earlier crossing or cached reading.
    // A new wait or connection also starts the first minute over; other changes keep the minute served.
    // biome-ignore lint/correctness/useExhaustiveDependencies: restart on eligibility changes, not on each reading
    useEffect(() => {
        preheatReading.current = { ...noPreheatReading(), at: btReceivedAtMs ?? Number.NEGATIVE_INFINITY };
        if (sinceMs == null) {
            evidence.current = null;
            return;
        }
        const known = evidence.current;
        const sameWait = known != null && known.wait.sinceMs === sinceMs && known.epoch === connectionEpoch;
        const base = sameWait ? known.wait : newWaitEvidence(sinceMs);
        // The reading on hand may start the read clock. It never counts toward the bottom.
        const noted =
            phase === 'trough' && btValid && liveBt != null && btReceivedAtMs != null
                ? noteWaitReading(base, {
                      bt: liveBt,
                      receivedAtMs: btReceivedAtMs,
                      deviceTimestamp: btDeviceTimestamp,
                  })
                : base;
        evidence.current = {
            wait: sameWait ? clearWaitBottom(noted, btReceivedAtMs) : noted,
            epoch: connectionEpoch,
            fall: noFallEvidence(),
        };
    }, [phase, sinceMs, connectionEpoch, targetBt, trigger, heater, enabled, writable, btValid]);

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

    const reading = btValid && liveBt != null && Number.isFinite(liveBt) && sinceMs != null && btReceivedAtMs != null;
    const eligible = enabled && heater != null && writable;
    const duePreheat = eligible && phase === 'preheat' && targetBt != null && reading && btReceivedAtMs >= sinceMs;
    useEffect(() => {
        if (liveBt == null || btReceivedAtMs == null) return;
        let triggered = false;
        if (duePreheat) {
            // Preheat: the first upward crossing seen in this wait.
            const previous = preheatReading.current;
            if (btReceivedAtMs <= previous.at) return;
            preheatReading.current = { bt: liveBt, at: btReceivedAtMs };
            triggered = previous.bt != null && previous.bt < targetBt && liveBt >= targetBt;
        } else if (phase === 'trough' && reading && evidence.current) {
            // Noted while not eligible too, so the first minute runs from the wait's first reading.
            const before = evidence.current.wait;
            const wait = noteWaitReading(before, {
                bt: liveBt,
                receivedAtMs: btReceivedAtMs,
                deviceTimestamp: btDeviceTimestamp,
            });
            if (wait.seen === before.seen) {
                evidence.current = { ...evidence.current, wait };
                return;
            }
            const previousBt = before.seen.last;
            const { older, ...fall } = evidence.current.fall;
            const risen = fall.risen || wait.seen.rises >= 2;
            // Two readings must both reach a height for it to be the peak, so one spike is not one.
            const peak =
                risen && previousBt != null
                    ? Math.max(fall.peak ?? Number.NEGATIVE_INFINITY, Math.min(previousBt, liveBt))
                    : fall.peak;
            evidence.current = { ...evidence.current, wait, fall: { risen, peak, older: previousBt } };
            if (!eligible) return;
            // A crossing before the safe rebound never fires late; empty BT keeps the confirmed-rise rule.
            if (trigger === 'fall') {
                triggered =
                    targetBt != null &&
                    peak != null &&
                    peak > targetBt &&
                    older != null &&
                    older > targetBt &&
                    previousBt != null &&
                    previousBt <= targetBt &&
                    liveBt <= targetBt;
            } else {
                triggered =
                    targetBt == null
                        ? wait.seen.rises >= 2
                        : wait.seen.rises > 0 &&
                          wait.seen.min < targetBt &&
                          previousBt != null &&
                          previousBt < targetBt &&
                          liveBt >= targetBt;
            }
        }
        if (!triggered || heater == null) return;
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
    }, [
        duePreheat,
        phase,
        reading,
        eligible,
        liveBt,
        btReceivedAtMs,
        btDeviceTimestamp,
        heater,
        targetBt,
        trigger,
        writeHeater,
        beforeWrite,
    ]);

    /** A manual heat change owns the heater for the rest of this wait. */
    const stop = useCallback(() => {
        setPhase((current) =>
            current === 'preheat' || current === 'trough' || current === 'sending' ? 'stopped' : current,
        );
    }, []);

    const status: ReheatStatus | null = !enabled
        ? null
        : phase === 'preheat'
          ? targetBt == null
              ? 'preheatNoBt'
              : 'preheat'
          : (phase === 'trough' || phase === 'sending') && !(trigger === 'fall' && targetBt == null)
            ? // The fall wait routinely outlasts the rise's limit and can still write, so it never reads as given up.
              trigger === 'fall'
                ? 'peak'
                : sinceMs != null && nowMs != null && nowMs - sinceMs >= REHEAT_UNCONFIRMED_AFTER_MS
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
