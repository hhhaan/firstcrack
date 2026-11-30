import { newWaitEvidence, noteWaitReading, type WaitEvidence } from '@shared/lib/batchTurnaround';
import { useEffect, useRef, useState } from 'react';
import { CHARGE_APPROACH_IDLE, type ChargeApproachState, stepChargeApproach } from '../lib/roastAlerts';
import { useRoastingStore } from './status';
import { useEffectivePollIntervalMs } from './useEffectivePollInterval';

/**
 * Charge-temperature alarm between batches: rings before BT reaches the hopper target, so it comes
 * ahead of the automatic hopper. Reads raw BT like the hopper does; the display BT is smoothed and late.
 * The bottom found in this wait survives a target change and a reconnect; the alarm itself starts over.
 * `targetC` null = alarm off.
 */
export const useChargeApproach = (targetC: number | null) => {
    const waiting = useRoastingStore(
        (s) => s.awaitingNextCharge && (s.phase === 'preheating' || s.phase === 'standby'),
    );
    const observation = useRoastingStore((s) => s.observation);
    const raw = useRoastingStore((s) => s.rawTemperature);
    const linked = useRoastingStore((s) => s.sidecarConnected && !s.reconnecting);
    const maxGapMs = useEffectivePollIntervalMs() * 1.5;
    const wait = useRef<WaitEvidence | null>(null);
    const step = useRef<{ targetC: number | null; state: ChargeApproachState }>({
        targetC: null,
        state: CHARGE_APPROACH_IDLE,
    });
    const [shown, setShown] = useState(CHARGE_APPROACH_IDLE);

    useEffect(() => {
        if (!waiting) wait.current = null;
        if (!waiting || step.current.targetC !== targetC) step.current = { targetC, state: CHARGE_APPROACH_IDLE };
        if (waiting) {
            wait.current ??= newWaitEvidence(Date.now());
            const current = wait.current;
            const receivedAt = observation?.lastValidReceivedAtMs;
            const fresh =
                linked &&
                observation?.quality === 'valid' &&
                observation.isNew &&
                receivedAt != null &&
                raw?.receivedAtMs === receivedAt &&
                Date.now() - receivedAt <= maxGapMs;
            if (!fresh) step.current.state = { ...step.current.state, hits: 0 };
            else if (receivedAt > current.lastReceivedAtMs) {
                if (receivedAt - current.lastReceivedAtMs > maxGapMs)
                    step.current.state = { ...step.current.state, hits: 0 };
                const next = noteWaitReading(current, {
                    bt: raw.bt,
                    receivedAtMs: receivedAt,
                    deviceTimestamp: raw.timestamp,
                });
                wait.current = next;
                // Same first minute as the hopper, on both clocks.
                if (next.seen !== current.seen && targetC != null)
                    step.current.state = stepChargeApproach(step.current.state, raw.bt, targetC, next.seen.rises > 0);
            }
        }
        const next = step.current.state;
        setShown((prev) => (prev.active === next.active && prev.rung === next.rung ? prev : next));
    }, [waiting, targetC, observation, raw, linked, maxGapMs]);

    const on = waiting && targetC != null;
    return { waiting, active: on && shown.active, rung: on && shown.rung };
};
