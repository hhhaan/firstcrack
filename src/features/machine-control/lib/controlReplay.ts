/**
 * Fan and drum steps for Replay Assist. They come from the reference roast's `Control` rows,
 * the commands the app wrote and the sidecar acknowledged. A machine reading never stands in.
 *
 * Every machine writes through the same three roles. What differs is the name and unit:
 * W45A/W60A airflow is pressure (Pa) on the `fan` role, drum speed is Hz or RPM. The role carries
 * the plan; `channelScaleLabel` gives the machine's name for it.
 *
 * Classification and firing follow the heat plan: steps at or before the reference TP run on time
 * since Charge, later steps on BT after this batch's actual TP. Each role keeps its own order, so a
 * fan step waiting on BT never holds a drum step back.
 */

import type { StoredRoastEvent } from '@shared/types/roast';
import type { ControlLimit } from '@shared/types/sidecar';
import { judgeSteps, MAX_EVENTS, type ReplayPoint, type ReplaySample, type ReplayTrigger } from './replay';

export const CONTROL_REPLAY_ROLES = ['fan', 'drum'] as const;
export type ControlReplayRole = (typeof CONTROL_REPLAY_ROLES)[number];

export interface ControlReplayStep {
    role: ControlReplayRole;
    /** Charge-relative seconds of the recorded write. */
    t: number;
    /** Reference BT at `t`, from the stored curve. */
    bt: number;
    value: number;
    trigger?: ReplayTrigger;
}

export type ControlReplaySteps = Partial<Record<ControlReplayRole, ControlReplayStep[]>>;

export interface ControlReplayPlan {
    steps: ControlReplaySteps;
    tpTime: number;
}

/** Reference BT at `t`: linear between the samples around it. null when the curve does not cover `t`. */
export const referenceBtAt = (points: readonly Pick<ReplayPoint, 't' | 'bt'>[], t: number): number | null => {
    let prev: Pick<ReplayPoint, 't' | 'bt'> | null = null;
    for (const point of points) {
        if (!Number.isFinite(point.t) || !Number.isFinite(point.bt)) continue;
        if (point.t === t) return point.bt;
        if (point.t > t) {
            if (!prev) return null;
            const ratio = (t - prev.t) / (point.t - prev.t);
            return prev.bt + ratio * (point.bt - prev.bt);
        }
        prev = point;
    }
    return prev && prev.t <= t ? prev.bt : null;
};

const fitsLimit = (value: number, limit: ControlLimit | undefined): boolean =>
    limit != null &&
    Number.isFinite(value) &&
    (limit.min == null || value >= limit.min) &&
    (limit.max == null || value <= limit.max);

/**
 * One role's steps: each recorded write that differs from the previous write of that role,
 * from Charge up to the reference Drop. The first write is the role's starting step.
 *
 * The role is left out when this machine cannot write it, when any value falls outside its
 * write range (another machine's units), when the curve cannot place a step, or when the
 * record looks like closed-loop control (more than MAX_EVENTS changes).
 */
const extractRole = (
    role: ControlReplayRole,
    events: readonly StoredRoastEvent[],
    points: readonly Pick<ReplayPoint, 't' | 'bt'>[],
    cutoff: number,
    limit: ControlLimit | undefined,
): ControlReplayStep[] | null => {
    if (limit == null) return null;
    const rows = events
        .filter((event) => event.type === 'Control' && event.applied_control?.[role] !== undefined)
        .filter((event) => Number.isFinite(event.time_sec) && event.time_sec >= 0 && event.time_sec < cutoff)
        .sort((a, b) => a.time_sec - b.time_sec);
    const steps: ControlReplayStep[] = [];
    let last: number | null = null;
    for (const row of rows) {
        const value = row.applied_control?.[role];
        if (value == null || !Number.isFinite(value)) continue;
        if (value === last) continue;
        if (!fitsLimit(value, limit)) return null;
        const bt = referenceBtAt(points, row.time_sec);
        if (bt == null) return null;
        steps.push({ role, t: row.time_sec, bt, value });
        last = value;
        if (steps.length > MAX_EVENTS) return null;
    }
    return steps.length > 0 ? steps : null;
};

/**
 * Fan and drum steps of a reference roast. null when no role has a step to replay.
 * `tpTime` is the heat plan's reference TP so both plans classify alike.
 */
export const extractControlReplayPlan = ({
    events,
    points,
    dropTime,
    tpTime,
    limits,
}: {
    events: readonly StoredRoastEvent[] | null | undefined;
    points: readonly Pick<ReplayPoint, 't' | 'bt'>[] | null | undefined;
    dropTime: number | null | undefined;
    tpTime: number;
    limits: Partial<Record<ControlReplayRole, ControlLimit>>;
}): ControlReplayPlan | null => {
    if (!events?.length || !points?.length) return null;
    if (dropTime != null && !Number.isFinite(dropTime)) return null;
    const cutoff = dropTime ?? Number.POSITIVE_INFINITY;
    const sorted = [...points].sort((a, b) => a.t - b.t);
    const steps: ControlReplaySteps = {};
    for (const role of CONTROL_REPLAY_ROLES) {
        const roleSteps = extractRole(role, events, sorted, cutoff, limits[role]);
        if (roleSteps) steps[role] = roleSteps;
    }
    return Object.keys(steps).length > 0 ? { steps, tpTime } : null;
};

export const controlReplayRoles = (plan: ControlReplayPlan | null | undefined): ControlReplayRole[] =>
    plan ? CONTROL_REPLAY_ROLES.filter((role) => (plan.steps[role]?.length ?? 0) > 0) : [];

/** Same rule as the heat plan: a row's own trigger first, else time up to the reference TP. */
export const controlStepTrigger = (step: ControlReplayStep, tpTime: number): ReplayTrigger =>
    step.trigger ?? (step.t <= tpTime ? 'time' : 'bt');

/** The value to write for one role on this sample, and the index after it. */
export const judgeControlReplay = (
    steps: readonly ControlReplayStep[],
    tpTime: number,
    nextIndex: number,
    sample: ReplaySample,
): { nextIndex: number; value: number | null } => {
    const result = judgeSteps(steps, tpTime, nextIndex, sample);
    return { nextIndex: result.nextIndex, value: result.fired?.value ?? null };
};
