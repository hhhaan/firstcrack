import {
    CONTROL_REPLAY_ROLES,
    type ControlReplayPlan,
    type ControlReplayRole,
    controlStepTrigger,
} from './controlReplay';
import type { ControlRole } from './controlTypes';
import { eventTrigger, type ReplayPlan, type ReplayTrigger } from './replay';

/** One step of any role, as the Replay card lists it. Display only: each role fires through its own judge. */
export interface ReplayQueueStep {
    role: ControlRole;
    t: number;
    bt: number;
    value: number;
    trigger: ReplayTrigger;
    /** Value this role holds before the step. null when Replay has not set one yet. */
    from: number | null;
}

export interface ReplayQueueInput {
    heat: ReplayPlan | null;
    heatIndex: number;
    control: ControlReplayPlan | null;
    controlIndex: Record<ControlReplayRole, number>;
    /** The machine's own TP was seen. Until then no BT step can fire. */
    afterTurningPoint: boolean;
}

type Lane = { steps: Omit<ReplayQueueStep, 'from'>[]; index: number };

const lanesOf = ({ heat, heatIndex, control, controlIndex }: ReplayQueueInput): Lane[] => [
    {
        steps: (heat?.events ?? []).map((event) => ({
            role: 'heater',
            t: event.t,
            bt: event.bt,
            value: event.heater,
            trigger: eventTrigger(event, heat?.tpTime ?? Number.POSITIVE_INFINITY),
        })),
        index: heatIndex,
    },
    ...CONTROL_REPLAY_ROLES.map((role) => ({
        steps: (control?.steps[role] ?? []).map((step) => ({
            role,
            t: step.t,
            bt: step.bt,
            value: step.value,
            trigger: controlStepTrigger(step, control?.tpTime ?? Number.POSITIVE_INFINITY),
        })),
        index: controlIndex[role],
    })),
];

/** An edited BT row copies its time from the row above, so two BT steps compare by BT, never by time. */
const comesFirst = (a: Lane['steps'][number], b: Lane['steps'][number], afterTurningPoint: boolean): boolean => {
    if (a.trigger !== b.trigger && !afterTurningPoint) return a.trigger === 'time';
    return a.trigger === 'bt' && b.trigger === 'bt' ? a.bt < b.bt : a.t < b.t;
};

/** Steps still to fire, soonest first. A role's own order never changes, because it fires in that order. */
export const replayQueue = (input: ReplayQueueInput): ReplayQueueStep[] => {
    const lanes = lanesOf(input);
    const queue: ReplayQueueStep[] = [];
    for (;;) {
        let first: Lane | null = null;
        for (const lane of lanes) {
            const step = lane.steps[lane.index];
            if (step && (!first || comesFirst(step, first.steps[first.index], input.afterTurningPoint))) first = lane;
        }
        if (!first) return queue;
        queue.push({ ...first.steps[first.index], from: first.steps[first.index - 1]?.value ?? null });
        first.index += 1;
    }
};

/**
 * How far this batch is from a step. null when that is unknown: a BT step before the machine's own TP,
 * because BT is still falling and "5° left" would be wrong.
 *
 * `progress` runs from the last step fired on the same axis. Without one it starts at Charge, or at the TP.
 */
export const replayApproach = (
    step: Pick<ReplayQueueStep, 't' | 'bt' | 'trigger'>,
    input: ReplayQueueInput,
    now: { elapsed: number; bt: number | null; turningPointBt: number | null },
): { left: number; progress: number | null } | null => {
    const fired = lanesOf(input)
        .flatMap((lane) => lane.steps.slice(0, lane.index))
        .filter((other) => other.trigger === step.trigger);
    const ratio = (at: number, start: number, end: number) =>
        end > start ? Math.min(1, Math.max(0, (at - start) / (end - start))) : null;
    if (step.trigger === 'time') {
        const start = Math.max(0, ...fired.map((other) => other.t));
        return { left: Math.max(0, step.t - now.elapsed), progress: ratio(now.elapsed, start, step.t) };
    }
    if (!input.afterTurningPoint || now.bt == null) return null;
    const starts = fired.map((other) => other.bt);
    if (starts.length === 0 && now.turningPointBt != null) starts.push(now.turningPointBt);
    return {
        left: Math.max(0, step.bt - now.bt),
        progress: starts.length > 0 ? ratio(now.bt, Math.max(...starts), step.bt) : null,
    };
};
