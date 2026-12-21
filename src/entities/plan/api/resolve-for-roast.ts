import { i18n } from '@shared/i18n';
import { expandRRuleInRange, formatDateLocal } from '@shared/lib/rrule';
import { supabase } from '@shared/lib/supabase';
import { isUuid } from '@shared/lib/uuid';
import type { PlanBatch, PlanBatchHandoff, PlanBatchWithProgress, RecurrenceRule } from '@shared/types/database.types';
import { parseVirtualPlanBatchId } from '../lib/virtual-plan-batch-id';
import { materializePlanBatch } from './materialize';
import { recurrenceRuleApi } from './recurrence-rule';

/** The batch's work order is on hold; starting it is refused until someone clears the hold. */
export class BatchOnHoldError extends Error {
    readonly code = 'batch_on_hold';
    constructor(readonly reason: string | null) {
        super(
            reason
                ? i18n.t('schedule.workOrder.onHoldStartReason', { reason })
                : i18n.t('schedule.workOrder.onHoldStart'),
        );
        this.name = 'BatchOnHoldError';
    }
}

export class UnresolvablePlanBatchIdError extends Error {
    readonly code = 'unresolvable_plan_batch_id';
    constructor(message: string) {
        super(message);
        this.name = 'UnresolvablePlanBatchIdError';
    }
}

type MaterializePatch = Parameters<typeof materializePlanBatch>[4];

export type ResolveForRoastDeps = {
    materialize: typeof materializePlanBatch;
    getRule: (id: string) => Promise<RecurrenceRule | null>;
    getException: (ruleId: string, originalDate: string) => Promise<PlanBatch | null>;
    getBatch: (id: string) => Promise<PlanBatch | null>;
    getDayPlanOwner: (planId: string) => Promise<string | null>;
    countSessions: (batchId: string) => Promise<number>;
};

const isHandoff = (source: PlanBatchWithProgress | PlanBatchHandoff): source is PlanBatchHandoff =>
    'planBatchId' in source && !('completed_sessions' in source);

const patchFromRule = (rule: RecurrenceRule): MaterializePatch => ({
    bean_name: rule.bean_name,
    batch_size_kg: Number(rule.batch_size_kg),
    target_roasted_kg: Number(rule.target_roasted_kg),
    machine_id: rule.machine_id,
    bean_id: rule.bean_id,
    blend_id: rule.blend_id,
    roast_profile_id: rule.roast_profile_id,
    notes: rule.notes,
    green_lot: rule.green_lot,
    batch_type: rule.batch_type,
    yield_pct: rule.yield_pct,
    status: 'pending',
});

const assertRuleDate = (ownerId: string, rule: RecurrenceRule, date: string): void => {
    assertRuleOwner(ownerId, rule);
    if (date < rule.dtstart || (rule.until && date > rule.until)) {
        throw new UnresolvablePlanBatchIdError('plan occurrence outside recurrence dates');
    }
};

const assertRuleOwner = (ownerId: string, rule: RecurrenceRule): void => {
    if (rule.user_id !== ownerId) {
        throw new UnresolvablePlanBatchIdError('plan batch owner mismatch');
    }
    if (rule.status !== 'active') {
        throw new UnresolvablePlanBatchIdError('plan batch cancelled');
    }
};

const assertBatchUsable = (ownerId: string, batch: PlanBatch, planOwner: string | null): void => {
    if (planOwner !== ownerId) {
        throw new UnresolvablePlanBatchIdError('plan batch owner mismatch');
    }
    if (batch.exception_type === 'cancelled' || batch.status === 'cancelled') {
        throw new UnresolvablePlanBatchIdError('plan batch cancelled');
    }
};

export const defaultResolveForRoastDeps = (): ResolveForRoastDeps => ({
    materialize: materializePlanBatch,
    getRule: (id) => recurrenceRuleApi.get(id),
    getException: async (ruleId, originalDate) => {
        const { data, error } = await supabase
            .from('roast_plan_batches')
            .select('*')
            .eq('recurrence_rule_id', ruleId)
            .eq('original_date', originalDate)
            .maybeSingle();
        if (error) throw error;
        return data;
    },
    getBatch: async (id) => {
        const { data, error } = await supabase.from('roast_plan_batches').select('*').eq('id', id).maybeSingle();
        if (error) throw error;
        return data;
    },
    getDayPlanOwner: async (planId) => {
        const { data, error } = await supabase.from('roast_day_plans').select('user_id').eq('id', planId).maybeSingle();
        if (error) throw error;
        return data?.user_id ?? null;
    },
    countSessions: async (batchId) => {
        const { count, error } = await supabase
            .from('roast_sessions')
            .select('id', { count: 'exact', head: true })
            .eq('plan_batch_id', batchId);
        if (error) throw error;
        if (count === null) throw new Error('Linked roast session count unavailable');
        return count;
    },
});

/**
 * Owner-verified latest plan batch with a real UUID.
 * Materializes a canonical virtual occurrence (conflict:'read').
 * No status transitions, stock changes, or user prompts.
 */
export async function resolveForRoast(
    ownerId: string,
    source: PlanBatchWithProgress | PlanBatchHandoff,
    deps: ResolveForRoastDeps = defaultResolveForRoastDeps(),
): Promise<PlanBatchWithProgress> {
    const sourceId = isHandoff(source) ? source.planBatchId : source.id;
    const virtual = parseVirtualPlanBatchId(sourceId);

    if (virtual) {
        if (
            !isHandoff(source) &&
            (source.recurrence_rule_id !== virtual.ruleId || source.original_date !== virtual.originalDate)
        ) {
            throw new UnresolvablePlanBatchIdError('unresolvable plan batch id');
        }
        const [rule, exception] = await Promise.all([
            deps.getRule(virtual.ruleId),
            deps.getException(virtual.ruleId, virtual.originalDate),
        ]);
        if (!rule) throw new UnresolvablePlanBatchIdError('plan batch not found');
        assertRuleDate(ownerId, rule, virtual.originalDate);
        let batch = exception;
        let materialized = false;
        if (!batch) {
            const date = new Date(`${virtual.originalDate}T00:00:00`);
            if (
                !expandRRuleInRange(rule.rrule, new Date(`${rule.dtstart}T00:00:00`), date, date).some(
                    (occurrence) => formatDateLocal(occurrence) === virtual.originalDate,
                )
            ) {
                throw new UnresolvablePlanBatchIdError('invalid plan occurrence');
            }
            batch = await deps.materialize(
                ownerId,
                virtual.ruleId,
                virtual.originalDate,
                virtual.originalDate,
                patchFromRule(rule),
                { conflict: 'read' },
            );
            materialized = true;
        }
        const [latestRule, owner, completedSessions] = await Promise.all([
            materialized ? deps.getRule(virtual.ruleId) : rule,
            deps.getDayPlanOwner(batch.plan_id),
            deps.countSessions(batch.id),
        ]);
        if (!latestRule || JSON.stringify(latestRule) !== JSON.stringify(rule)) {
            throw new UnresolvablePlanBatchIdError('plan recurrence changed; retry required');
        }
        assertBatchUsable(ownerId, batch, owner);
        return { ...batch, completed_sessions: completedSessions };
    }

    if (!isUuid(sourceId)) {
        throw new UnresolvablePlanBatchIdError('unresolvable plan batch id');
    }

    const batch = await deps.getBatch(sourceId);
    if (!batch) throw new UnresolvablePlanBatchIdError('plan batch not found');
    const [owner, completedSessions, rule] = await Promise.all([
        deps.getDayPlanOwner(batch.plan_id),
        deps.countSessions(batch.id),
        batch.recurrence_rule_id ? deps.getRule(batch.recurrence_rule_id) : null,
    ]);
    assertBatchUsable(ownerId, batch, owner);
    if (batch.recurrence_rule_id) {
        if (!rule || !batch.original_date) throw new UnresolvablePlanBatchIdError('plan recurrence not found');
        assertRuleDate(ownerId, rule, batch.original_date);
    }
    return { ...batch, completed_sessions: completedSessions };
}

/** Only change status if the row still has the revision we validated. */
export async function updateRoastStatus(
    batch: PlanBatchWithProgress,
    status: 'in-progress' | 'done',
): Promise<PlanBatchWithProgress> {
    const { data, error } = await supabase
        .from('roast_plan_batches')
        .update({ status })
        .eq('id', batch.id)
        .eq('plan_id', batch.plan_id)
        .or('exception_type.is.null,exception_type.neq.cancelled')
        .eq('updated_at', batch.updated_at)
        .eq('status', batch.status)
        .select()
        .maybeSingle();
    if (error) throw error;
    if (data) return { ...data, completed_sessions: batch.completed_sessions };

    // Overlapping start: the other request already committed this status, so the
    // revision filter matched nothing. .single() turned that into PGRST116.
    const { data: latest, error: readError } = await supabase
        .from('roast_plan_batches')
        .select('*')
        .eq('id', batch.id)
        .maybeSingle();
    if (readError) throw readError;
    if (
        latest &&
        latest.plan_id === batch.plan_id &&
        latest.exception_type !== 'cancelled' &&
        latest.status === status
    ) {
        return { ...latest, completed_sessions: batch.completed_sessions };
    }
    throw new UnresolvablePlanBatchIdError('plan batch changed; retry required');
}

const inFlightStarts = new Map<string, Promise<PlanBatchWithProgress>>();

export function startForRoast(
    ownerId: string,
    source: PlanBatchWithProgress | PlanBatchHandoff,
): Promise<PlanBatchWithProgress> {
    const sourceId = isHandoff(source) ? source.planBatchId : source.id;
    const key = `${ownerId}\0${sourceId}`;
    const existing = inFlightStarts.get(key);
    if (existing) return existing;
    const pending = runStartForRoast(ownerId, source).finally(() => {
        if (inFlightStarts.get(key) === pending) inFlightStarts.delete(key);
    });
    inFlightStarts.set(key, pending);
    return pending;
}

async function readHoldReason(batchId: string): Promise<string | null> {
    const { data, error } = await supabase
        .from('roast_batch_work_states')
        .select('hold_reason')
        .eq('plan_batch_id', batchId)
        .maybeSingle();
    if (error) throw error;
    return data?.hold_reason ?? null;
}

async function runStartForRoast(
    ownerId: string,
    source: PlanBatchWithProgress | PlanBatchHandoff,
): Promise<PlanBatchWithProgress> {
    const batch = await resolveForRoast(ownerId, source);
    if (!batch.bean_id && !batch.blend_id) {
        throw new UnresolvablePlanBatchIdError(i18n.t('schedule.error.sourceRequired'));
    }
    if (batch.status === 'done' || batch.completed_sessions >= batch.batch_count) {
        throw new UnresolvablePlanBatchIdError('plan batch already completed');
    }
    // A held work order is released by hand only; the status trigger refuses it server-side too.
    const holdReason = await readHoldReason(batch.id);
    if (holdReason) throw new BatchOnHoldError(holdReason);
    try {
        return await updateRoastStatus(batch, 'in-progress');
    } catch (err) {
        // PostgREST errors are plain objects in some client versions.
        if ((err as { message?: unknown } | null)?.message === 'batch_on_hold') throw new BatchOnHoldError(null);
        throw err;
    }
}

/** A committed roast can sync after a series cancellation without resurrecting it. */
export async function syncRoastProgress(ownerId: string, batchId: string): Promise<PlanBatchWithProgress> {
    if (!isUuid(batchId)) throw new UnresolvablePlanBatchIdError('unresolvable plan batch id');
    const deps = defaultResolveForRoastDeps();
    const batch = await deps.getBatch(batchId);
    if (!batch) throw new UnresolvablePlanBatchIdError('plan batch owner mismatch');
    const [owner, completedSessions] = await Promise.all([
        deps.getDayPlanOwner(batch.plan_id),
        deps.countSessions(batch.id),
    ]);
    if (owner !== ownerId) {
        throw new UnresolvablePlanBatchIdError('plan batch owner mismatch');
    }
    const latest = { ...batch, completed_sessions: completedSessions };
    if (
        batch.status !== 'cancelled' &&
        batch.exception_type !== 'cancelled' &&
        batch.status !== 'done' &&
        latest.completed_sessions >= batch.batch_count
    ) {
        if (batch.recurrence_rule_id) {
            const rule = await deps.getRule(batch.recurrence_rule_id);
            if (
                rule &&
                (rule.status !== 'active' || (rule.until && batch.original_date && batch.original_date > rule.until))
            )
                return latest;
        }
        return updateRoastStatus(latest, 'done');
    }
    return latest;
}
