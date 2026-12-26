import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { deliverCommand } from '../lib/commandDelivery';
import {
    CONTROL_REPLAY_ROLES,
    type ControlReplayPlan,
    type ControlReplayRole,
    type ControlReplayStep,
    controlReplayRoles,
    controlStepTrigger,
    judgeControlReplay,
} from '../lib/controlReplay';
import { lastValidAgeHeld, type ObservationQuality } from '../lib/observation';
import type { ReplayTrigger } from '../lib/replay';

type RoleIndex = Record<ControlReplayRole, number>;

const ZERO_INDEX: RoleIndex = { fan: 0, drum: 0 };
const NO_RETRY: readonly ControlReplayRole[] = [];

export interface ControlReplayInputs {
    /** The heat Replay's own switch. Fan and drum run only while it is on. */
    active: boolean;
    /** The heat Replay cannot run now (disconnected, unwritable, finished). */
    blocked: boolean;
    plan: ControlReplayPlan | null;
    sessionId?: string | null;
    connectionEpoch?: number;
    roasting: boolean;
    reconnecting: boolean;
    liveBt: number | null;
    elapsed: number;
    afterTurningPoint: boolean;
    observationQuality: ObservationQuality | null;
    lastValidReceivedAtMs?: number | null;
    nowMs?: number | null;
    /** A discharge open is on the wire. Steps wait until it settles, like heat steps. */
    dischargeWriting?: boolean;
    dischargeSending?: () => boolean;
    /** Logical value the sidecar acknowledged. A value other than the request is a failure. */
    write: (role: ControlReplayRole, value: number) => Promise<number | null>;
    /** Guarded retry for a role the sidecar confirms after writing. Absent = one attempt. */
    retry?: (role: ControlReplayRole, value: number) => Promise<number | null>;
    /** Roles `retry` may resend. Others get one attempt: the sidecar refuses an unguarded resend. */
    retryRoles?: readonly ControlReplayRole[];
    /** Drops a queued Replay write of the role that was not sent yet. */
    cancelUnsent: (role: ControlReplayRole) => void;
    /** A step could not be delivered. The owner stops Replay; nothing here retries further. */
    onFailed: () => void;
}

/**
 * Fan and drum steps beside the heat Replay. It shares the heat Replay's switch and holds:
 * no write while off, before Charge, reconnecting, on an invalid or stale observation, or while
 * a discharge is being sent. Each role keeps its own order and its own pending write.
 *
 * Turning Replay on (or a new batch, plan or connection) starts each role from its first step,
 * so the first pass applies the last step already due, then follows on.
 */
export const useControlReplay = ({
    active,
    blocked,
    plan,
    sessionId,
    connectionEpoch,
    roasting,
    reconnecting,
    liveBt,
    elapsed,
    afterTurningPoint,
    observationQuality,
    lastValidReceivedAtMs,
    nowMs,
    dischargeWriting = false,
    dischargeSending,
    write,
    retry,
    retryRoles = NO_RETRY,
    cancelUnsent,
    onFailed,
}: ControlReplayInputs) => {
    const [index, setIndex] = useState<RoleIndex>(ZERO_INDEX);
    const genRef = useRef(0);
    /** A role's write on the wire. The step stays pending until its response, so it is never sent twice. */
    const controllers = useRef<Partial<Record<ControlReplayRole, AbortController>>>({});
    const roles = useMemo(() => controlReplayRoles(plan), [plan]);

    const lastValidAgeHold = lastValidAgeHeld(lastValidReceivedAtMs, nowMs);
    const held = reconnecting || observationQuality !== 'valid' || lastValidAgeHold;
    const running = active && !blocked && roasting;

    /** Late responses of an older owner change nothing; queued writes are dropped before they leave. */
    const invalidate = () => {
        genRef.current += 1;
        for (const role of CONTROL_REPLAY_ROLES) {
            controllers.current[role]?.abort();
            cancelUnsent(role);
        }
        controllers.current = {};
    };

    // Render-phase edges, as in the heat Replay: an effect would let a queued write leave first.
    const [prev, setPrev] = useState({ running, held, plan, sessionId, connectionEpoch });
    const restart = running !== prev.running || plan !== prev.plan || sessionId !== prev.sessionId;
    const connectionChanged = connectionEpoch !== prev.connectionEpoch;
    const holdStarted = held && !prev.held;
    if (restart || connectionChanged || held !== prev.held) {
        setPrev({ running, held, plan, sessionId, connectionEpoch });
        if (restart || connectionChanged || holdStarted) {
            // eslint-disable-next-line react-hooks/refs -- monotonic invalidation; an extra StrictMode bump is fail-closed
            invalidate();
        }
        if (restart) setIndex(ZERO_INDEX);
    }

    useEffect(
        () => () => {
            genRef.current += 1;
            for (const role of CONTROL_REPLAY_ROLES) controllers.current[role]?.abort();
        },
        [],
    );

    useEffect(() => {
        if (!running || held || plan == null || liveBt == null) return;
        if (dischargeWriting || dischargeSending?.()) return;
        for (const role of CONTROL_REPLAY_ROLES) {
            const steps = plan.steps[role];
            if (!steps?.length || controllers.current[role]) continue;
            const result = judgeControlReplay(steps, plan.tpTime, index[role], {
                bt: liveBt,
                elapsed,
                afterTurningPoint,
            });
            if (result.nextIndex === index[role] || result.value == null) continue;
            const target = result.value;
            const gen = genRef.current;
            const controller = new AbortController();
            controllers.current[role] = controller;
            void deliverCommand({
                target,
                write: (value) => write(role, value),
                retry: retry && retryRoles.includes(role) ? (value) => retry(role, value) : undefined,
                signal: controller.signal,
            }).then(({ outcome }) => {
                if (gen !== genRef.current) return;
                delete controllers.current[role];
                if (outcome === 'recovered') {
                    setIndex((current) => ({ ...current, [role]: result.nextIndex }));
                    return;
                }
                if (outcome !== 'cancelled') onFailed();
            });
        }
    }, [
        running,
        held,
        plan,
        liveBt,
        elapsed,
        afterTurningPoint,
        index,
        dischargeWriting,
        dischargeSending,
        write,
        retry,
        retryRoles,
        onFailed,
    ]);

    const next = useCallback(
        (role: ControlReplayRole): { step: ControlReplayStep; trigger: ReplayTrigger } | null => {
            if (!plan) return null;
            const step = plan.steps[role]?.[index[role]];
            return step ? { step, trigger: controlStepTrigger(step, plan.tpTime) } : null;
        },
        [plan, index],
    );

    return {
        plan,
        /** Roles this reference replays. Their sliders lock while Replay is on. */
        roles,
        /** The step each role waits for, while Replay runs. */
        nextSteps: running ? roles.flatMap((role) => next(role) ?? []) : [],
    };
};
