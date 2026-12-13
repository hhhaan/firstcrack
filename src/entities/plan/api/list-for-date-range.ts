import { expandRRuleInRange, formatDateLocal } from '@shared/lib/rrule';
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
            .select('*, roast_sessions(count), roast_day_plans!inner(user_id)')
            .eq('roast_day_plans.user_id', userId)
            .not('recurrence_rule_id', 'is', null)
            .or(
                `and(original_date.gte.${startDate},original_date.lte.${endDate}),and(scheduled_date.gte.${startDate},scheduled_date.lte.${endDate})`,
            ),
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
    const exceptions: PlanBatchWithProgress[] = (exceptionsResult.data ?? []).map(({ roast_day_plans, ...row }) =>
        withProgress(row),
    );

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

        // Expand dates in range
        const expandedDates = expandRRuleInRange(
            rule.rrule,
            ruleStart,
            rangeStart,
            rule.until ? new Date(`${rule.until}T23:59:59`) : rangeEnd,
        );

        const overriddenDates = new Set<string | null>();
        for (const batch of exceptions.filter((row) => row.recurrence_rule_id === rule.id)) {
            // Truncation removes future plans, while recorded or completed batches remain history.
            if (
                rule.until &&
                batch.original_date &&
                batch.original_date > rule.until &&
                batch.status === 'pending' &&
                batch.completed_sessions === 0
            )
                continue;
            if (batch.exception_type === 'modified' || batch.exception_type === 'cancelled') {
                overriddenDates.add(batch.original_date);
            }
            if (
                batch.exception_type === 'modified' &&
                batch.scheduled_date &&
                batch.scheduled_date >= startDate &&
                batch.scheduled_date <= endDate
            ) {
                result.push({ ...batch, rrule: batch.rrule ?? rule.rrule });
            }
        }

        for (const expandedDate of expandedDates) {
            const date = formatDateLocal(expandedDate);
            if (overriddenDates.has(date)) continue;
            const planId = dateToPlanId.get(date) ?? '';
            const batchSize = Number(rule.batch_size_kg) || 0;
            const targetKg = Number(rule.target_roasted_kg) || 0;
            const batchCount = calcPlanBatchCount(targetKg, batchSize, Number(rule.yield_pct) || 1);

            result.push({
                id: `${rule.id}:${date}`,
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
                scheduled_date: date,
                original_date: date,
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

    return result.sort((a, b) => a.order_index - b.order_index || a.bean_name.localeCompare(b.bean_name));
}
