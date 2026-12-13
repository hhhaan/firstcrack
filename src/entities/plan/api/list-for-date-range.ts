import { expandRRuleInRange, mergeRecurrenceExceptions } from '@shared/lib/rrule';
import { calcPlanBatchCount } from '@shared/lib/stock-calc';
import { supabase } from '@shared/lib/supabase';
import type { PlanBatch, PlanBatchWithProgress } from '@shared/types/database.types';
import { recurrenceRuleApi } from './recurrence-rule';

/** Row as selected with `roast_sessions(count)` → batch with its linked-session count. */
const withProgress = ({
    roast_sessions,
    ...batch
}: PlanBatch & { roast_sessions: { count: number }[] }): PlanBatchWithProgress => ({
    ...batch,
    completed_sessions: roast_sessions[0]?.count ?? 0,
});

/**
 * List batches for a date range, merging recurrence rules with exception rows.
 * This is the rendering-time entry point — computes instances on the fly.
 */
export async function listForDateRange(
    userId: string,
    startDate: string,
    endDate: string,
): Promise<PlanBatchWithProgress[]> {
    // One round trip: every lookup is independent. Session progress rides each batch row as an
    // embedded count, and one-off batches reach their day through the plan join.
    const [rules, plansResult, exceptionsResult, oneOffResult] = await Promise.all([
        recurrenceRuleApi.listActive(userId),
        supabase
            .from('roast_day_plans')
            .select('id, date')
            .eq('user_id', userId)
            .gte('date', startDate)
            .lte('date', endDate),
        supabase
            .from('roast_plan_batches')
            .select('*, roast_sessions(count)')
            .not('recurrence_rule_id', 'is', null)
            .gte('scheduled_date', startDate)
            .lte('scheduled_date', endDate),
        supabase
            .from('roast_plan_batches')
            .select('*, roast_sessions(count), roast_day_plans!inner(date)')
            .is('recurrence_rule_id', null)
            .eq('roast_day_plans.user_id', userId)
            .gte('roast_day_plans.date', startDate)
            .lte('roast_day_plans.date', endDate),
    ]);
    const { data: plans, error: plansError } = plansResult;
    if (plansError) throw plansError;
    if (exceptionsResult.error) throw exceptionsResult.error;
    if (oneOffResult.error) throw oneOffResult.error;

    const dateToPlanId = new Map((plans ?? []).map((p) => [p.date, p.id]));
    const exceptions: PlanBatchWithProgress[] = (exceptionsResult.data ?? []).map(withProgress);

    // One-off rows never store scheduled_date (recurrence-exception column) —
    // derive it from the owning plan's date so date-keyed consumers see them.
    const result: PlanBatchWithProgress[] = (oneOffResult.data ?? []).map(({ roast_day_plans, ...row }) => {
        const batch = withProgress(row);
        return { ...batch, scheduled_date: batch.scheduled_date ?? roast_day_plans.date };
    });

    const rangeStart = new Date(`${startDate}T00:00:00`);
    const rangeEnd = new Date(`${endDate}T23:59:59`);

    for (const rule of rules) {
        const ruleStart = new Date(`${rule.dtstart}T00:00:00`);
        if (rule.until && new Date(`${rule.until}T23:59:59`) < rangeStart) continue;

        // Expand dates in range
        const expandedDates = expandRRuleInRange(
            rule.rrule,
            ruleStart,
            rangeStart,
            rule.until ? new Date(`${rule.until}T23:59:59`) : rangeEnd,
        );

        // Filter exceptions for this rule. An untouched edited occurrence past a "this and following"
        // cut belongs to the abandoned rule — drop it; done, skipped or started ones stay as history.
        const ruleRows = exceptions.filter(
            (ex) =>
                ex.recurrence_rule_id === rule.id &&
                !(
                    rule.until &&
                    (ex.original_date ?? '') > rule.until &&
                    ex.status === 'pending' &&
                    ex.completed_sessions === 0
                ),
        );
        const ruleExceptions = ruleRows.map((ex) => ({
            original_date: ex.original_date ?? '',
            scheduled_date: ex.scheduled_date ?? '',
            exception_type: ex.exception_type as 'modified' | 'cancelled',
            batch_size_kg: ex.batch_size_kg,
            target_roasted_kg: ex.target_roasted_kg,
            bean_id: ex.bean_id,
            bean_name: ex.bean_name,
            machine_id: ex.machine_id,
            roast_profile_id: ex.roast_profile_id,
            notes: ex.notes,
            status: ex.status,
        }));

        // Merge
        const instances = mergeRecurrenceExceptions(expandedDates, ruleExceptions);

        // For each instance, get or create the day plan and produce a batch-like row
        for (const instance of instances) {
            if (instance.exceptionType === 'cancelled') continue;

            if (instance.exceptionType === 'modified' && instance.exception) {
                // Use exception data
                const exBatch = ruleRows.find((e) => e.original_date === instance.originalDate);
                // Exception rows may not store rrule; use master rule
                if (exBatch) result.push({ ...exBatch, rrule: exBatch.rrule ?? rule.rrule });
            } else if (instance.exceptionType === 'normal') {
                const planId = dateToPlanId.get(instance.date) ?? '';

                const batchSize = Number(rule.batch_size_kg) || 0;
                const targetKg = Number(rule.target_roasted_kg) || 0;
                const batchCount = calcPlanBatchCount(targetKg, batchSize, Number(rule.yield_pct) || 1);

                result.push({
                    id: `${rule.id}:${instance.originalDate}`,
                    plan_id: planId,
                    bean_name: rule.bean_name,
                    bean_id: rule.bean_id,
                    blend_id: rule.blend_id ?? null,
                    batch_type: rule.batch_type,
                    batch_size_kg: rule.batch_size_kg,
                    target_roasted_kg: rule.target_roasted_kg,
                    batch_count: batchCount,
                    yield_pct: rule.yield_pct,
                    order_index: 0,
                    machine_id: rule.machine_id,
                    roast_profile_id: rule.roast_profile_id,
                    rrule: rule.rrule,
                    recurrence_group_id: null,
                    recurrence_rule_id: rule.id,
                    scheduled_date: instance.date,
                    original_date: instance.originalDate,
                    exception_type: null,
                    notes: rule.notes,
                    green_lot: rule.green_lot,
                    status: 'pending',
                    created_at: rule.created_at,
                    updated_at: rule.updated_at,
                    completed_sessions: 0,
                });
            }
        }
    }

    return result.sort((a, b) => a.order_index - b.order_index || a.bean_name.localeCompare(b.bean_name));
}
