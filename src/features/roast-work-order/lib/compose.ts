import type { BatchOrderAllocation } from '@entities/order';
import {
    type BatchStatus,
    type BatchWorkState,
    batchStatus,
    type PlanBatchSession,
    type WorkChecklistKey,
} from '@entities/plan';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { isTerminalOrderStatus } from '@shared/lib/order-status';
import { computeRoastWeights } from '@shared/lib/roastWeight';
import type { PlanBatchWithProgress } from '@shared/types/database.types';

export type WorkOrderProfile = {
    id: string;
    name: string;
    /** Duration of the profile's reference roast, when it has one. */
    durationSeconds: number | null;
};

export type WorkOrderOrderRef = {
    label: string;
    /** Roasted grams this batch row covers for the order (a line can span several batches). */
    roastedGrams: number;
    /** Cancelled or refunded after planning: still linked, no longer needed. */
    closed: boolean;
};

/** What the saved roasts of one batch row actually produced. */
export type WorkOrderActual = {
    /** Saved roasts linked to the batch. */
    sessions: number;
    /** Of those, the ones whose output was weighed. */
    measuredSessions: number;
    /** Roasts that failed QC: their output was written off and is not counted below. */
    failedSessions: number;
    inputKg: number;
    /** Weighed output, plus the stock estimate for roasts not weighed yet, minus failed roasts (as in stock). */
    outputKg: number;
    /**
     * Slots closed by completing the batch without a saved roast. Stock holds a batch-level
     * estimate for them (deduct_plan_batch_remaining), which this row cannot see.
     */
    unrecordedSlots: number;
    /** Loss over weighed roasts only; null until one is weighed. */
    lossPct: number | null;
    /**
     * Output minus planned output (target × batches), once every slot is roasted and weighed.
     * Negative is a shortfall; null while the result is still open or partly estimated.
     */
    varianceKg: number | null;
};

export type WorkOrderRow = {
    sequence: number;
    batchId: string;
    /** A recurrence occurrence without its own row yet. */
    isVirtual: boolean;
    status: BatchStatus;
    beanName: string;
    greenLot: string;
    machineName: string | null;
    batchCount: number;
    completedSessions: number;
    batchSizeKg: number;
    /** Roasted output expected from one batch. */
    targetRoastedKg: number;
    /** Weight loss expected from yield, 0–100. */
    expectedLossPct: number;
    profileId: string | null;
    profileName: string | null;
    /** Per batch; null when the profile has no reference duration (never estimated). */
    durationSeconds: number | null;
    orders: WorkOrderOrderRef[];
    notes: string;
    fromOrders: boolean;
    assigneeId: string | null;
    assigneeName: string | null;
    /** Set while the batch is on hold; starting is refused until it is cleared. */
    holdReason: string | null;
    checklist: WorkChecklistKey[];
    actual: WorkOrderActual;
};

export type WorkOrder = {
    number: string;
    date: string;
    rows: WorkOrderRow[];
    totals: {
        batches: number;
        remainingBatches: number;
        greenKg: number;
        targetRoastedKg: number;
        /** Sum over rows with a known duration; null when none has one. */
        durationSeconds: number | null;
    };
};

/** Deterministic per day: one work order per roast day, no sequence to allocate. */
export const workOrderNumber = (date: string) => `WO-${date.replace(/-/g, '')}`;

const round = (value: number, digits: number) => {
    const f = 10 ** digits;
    return Math.round(value * f) / f;
};

const NO_FAILED: ReadonlySet<string> = new Set();

type ComposeInput = {
    date: string;
    batches: readonly PlanBatchWithProgress[];
    profiles: readonly WorkOrderProfile[];
    machineName: (machineId: string) => string | null;
    allocations: readonly BatchOrderAllocation[];
    workStates?: readonly BatchWorkState[];
    assigneeName?: (userId: string) => string | null;
    sessions?: readonly PlanBatchSession[];
    /** Saved roasts whose current QC decision is fail. */
    failedSessionIds?: ReadonlySet<string>;
};

/** The roast work order for one day, in schedule order. Skipped batches are left out. */
export function composeWorkOrder({
    date,
    batches,
    profiles,
    machineName,
    allocations,
    workStates = EMPTY_ARRAY,
    assigneeName = () => null,
    sessions = EMPTY_ARRAY,
    failedSessionIds = NO_FAILED,
}: ComposeInput): WorkOrder {
    const sessionsByBatch = new Map<string, PlanBatchSession[]>();
    for (const s of sessions) {
        const list = sessionsByBatch.get(s.plan_batch_id) ?? [];
        list.push(s);
        sessionsByBatch.set(s.plan_batch_id, list);
    }
    const profileById = new Map(profiles.map((p) => [p.id, p]));
    const stateByBatch = new Map(workStates.map((w) => [w.plan_batch_id, w]));
    const ordersByBatch = new Map<string, Map<string, WorkOrderOrderRef>>();
    for (const a of allocations) {
        const label = a.platform_order_id || a.order_line_id.slice(0, 8);
        const refs = ordersByBatch.get(a.plan_batch_id) ?? new Map<string, WorkOrderOrderRef>();
        const ref = refs.get(label);
        if (ref) ref.roastedGrams += a.roasted_grams;
        else refs.set(label, { label, roastedGrams: a.roasted_grams, closed: isTerminalOrderStatus(a.order_status) });
        ordersByBatch.set(a.plan_batch_id, refs);
    }

    const rows = [...batches]
        .filter((b) => b.exception_type !== 'cancelled')
        .map((b) => ({ batch: b, status: batchStatus(b) }))
        .filter(({ status }) => status !== 'skipped')
        .sort((a, b) => a.batch.order_index - b.batch.order_index)
        .map(({ batch: b, status }, idx): WorkOrderRow => {
            const yieldRatio = b.yield_pct > 0 && b.yield_pct <= 1 ? b.yield_pct : 1;
            const profile = b.roast_profile_id ? profileById.get(b.roast_profile_id) : undefined;
            const state = stateByBatch.get(b.id);
            const assigneeId = state?.assignee_id ?? null;
            const targetRoastedKg = round(Number(b.batch_size_kg) * yieldRatio, 3);
            return {
                sequence: idx + 1,
                batchId: b.id,
                isVirtual: b.id.includes(':'),
                status,
                beanName: b.bean_name,
                greenLot: b.green_lot,
                machineName: b.machine_id ? machineName(b.machine_id) : null,
                batchCount: b.batch_count,
                completedSessions: b.completed_sessions,
                batchSizeKg: Number(b.batch_size_kg),
                targetRoastedKg,
                expectedLossPct: round((1 - yieldRatio) * 100, 1),
                profileId: b.roast_profile_id,
                profileName: profile?.name ?? null,
                durationSeconds: profile?.durationSeconds ?? null,
                orders: [...(ordersByBatch.get(b.id)?.values() ?? [])],
                notes: b.notes,
                fromOrders: b.source === 'orders',
                assigneeId,
                assigneeName: assigneeId ? assigneeName(assigneeId) : null,
                holdReason: state?.hold_reason ?? null,
                checklist: state?.checklist ?? [],
                actual: composeActual(
                    sessionsByBatch.get(b.id) ?? [],
                    targetRoastedKg * b.batch_count,
                    b.batch_count,
                    status === 'done',
                    failedSessionIds,
                ),
            };
        });

    const timed = rows.filter((r) => r.durationSeconds != null);
    return {
        number: workOrderNumber(date),
        date,
        rows,
        totals: {
            batches: rows.reduce((n, r) => n + r.batchCount, 0),
            remainingBatches: rows.reduce((n, r) => n + Math.max(0, r.batchCount - r.completedSessions), 0),
            greenKg: round(
                rows.reduce((n, r) => n + r.batchSizeKg * r.batchCount, 0),
                3,
            ),
            targetRoastedKg: round(
                rows.reduce((n, r) => n + r.targetRoastedKg * r.batchCount, 0),
                3,
            ),
            durationSeconds: timed.length
                ? timed.reduce((n, r) => n + (r.durationSeconds ?? 0) * r.batchCount, 0)
                : null,
        },
    };
}

/** Plan vs actual for one batch row. Reads only; output is entered on the saved roast. */
export function composeActual(
    sessions: readonly PlanBatchSession[],
    plannedOutputKg: number,
    batchCount: number,
    batchDone = false,
    failedSessionIds: ReadonlySet<string> = NO_FAILED,
): WorkOrderActual {
    let failedSessions = 0;
    let inputKg = 0;
    let outputKg = 0;
    let measuredIn = 0;
    let measuredOut = 0;
    let measuredSessions = 0;
    for (const s of sessions) {
        const w = computeRoastWeights(s.weight_grams, s.output_weight_grams, s.roast_level);
        inputKg += w.inputKg;
        if (failedSessionIds.has(s.id)) {
            failedSessions += 1;
            continue;
        }
        outputKg += w.outputKg;
        if (w.measured) {
            measuredSessions += 1;
            measuredIn += w.inputKg;
            measuredOut += w.outputKg;
        }
    }
    const settled =
        sessions.length > 0 && sessions.length >= batchCount && measuredSessions === sessions.length - failedSessions;
    return {
        sessions: sessions.length,
        measuredSessions,
        failedSessions,
        unrecordedSlots: batchDone ? Math.max(0, batchCount - sessions.length) : 0,
        inputKg: round(inputKg, 3),
        outputKg: round(outputKg, 3),
        lossPct: measuredIn > 0 ? round(((measuredIn - measuredOut) / measuredIn) * 100, 1) : null,
        varianceKg: settled ? round(outputKg - plannedOutputKg, 3) : null,
    };
}

type SourceSession = { duration_seconds?: number | null } | null;

/** Reads the reference duration off a profile list row (source_session may be an array join). */
export const toWorkOrderProfile = (p: {
    id: string;
    name: string;
    duration_sec?: number | null;
    source_session?: SourceSession | SourceSession[];
}): WorkOrderProfile => {
    const session = Array.isArray(p.source_session) ? p.source_session[0] : p.source_session;
    const seconds = session?.duration_seconds ?? p.duration_sec ?? null;
    return { id: p.id, name: p.name, durationSeconds: seconds && seconds > 0 ? seconds : null };
};

export const formatDuration = (seconds: number | null) => {
    if (seconds == null) return '—';
    const m = Math.floor(seconds / 60);
    const s = Math.round(seconds % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
};

/** One linked order as printed: number, roasted kg this row covers, and a mark once it closed. */
export const formatOrderRef = (ref: WorkOrderOrderRef, closedLabel: string) =>
    `${ref.label} · ${(ref.roastedGrams / 1000).toFixed(2)} kg${ref.closed ? ` (${closedLabel})` : ''}`;
