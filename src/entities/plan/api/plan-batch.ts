import { supabase } from '@shared/lib/supabase';
import type {
    PlanBatch,
    PlanBatchInsert,
    PlanBatchUpdate,
    RecurrenceRule,
    RecurrenceRuleInsert,
} from '@shared/types/database.types';
import { format, subDays } from 'date-fns';
import { listForDateRange } from './list-for-date-range';
import { materializePlanBatch, persistModifiedException } from './materialize';
import { mergeRecurrenceRuleMaster, type RecurrenceRuleMasterPatch, recurrenceRuleApi } from './recurrence-rule';
import { resolveForRoast, startForRoast, syncRoastProgress, updateRoastStatus } from './resolve-for-roast';
export const planBatchApi = {
    updateRoastStatus,
    startForRoast,
    syncRoastProgress,
    create: async (batch: PlanBatchInsert): Promise<PlanBatch> => {
        const { data, error } = await supabase.from('roast_plan_batches').insert(batch).select().single();
        if (error) throw error;
        return data;
    },

    updateSingle: async (
        id: string,
        patch: PlanBatchUpdate,
        meta?: { recurrenceRuleId?: string; originalDate?: string },
    ): Promise<PlanBatch> => {
        if (meta?.recurrenceRuleId && meta?.originalDate) {
            return persistModifiedException(
                {
                    planId: patch.plan_id ?? '', // Required — caller must provide
                    ruleId: meta.recurrenceRuleId,
                    scheduledDate: patch.scheduled_date ?? meta.originalDate,
                    originalDate: meta.originalDate,
                    orderIndex: patch.order_index ?? 0,
                },
                { kind: 'single-edit', patch },
            );
        }

        const { data, error } = await supabase.from('roast_plan_batches').update(patch).eq('id', id).select().single();
        if (error) throw error;
        return data;
    },

    move: async (id: string, newPlanId: string): Promise<void> => {
        const { error } = await supabase.from('roast_plan_batches').update({ plan_id: newPlanId }).eq('id', id);
        if (error) throw error;
    },

    /**
     * Delete a single batch.
     * - If recurrence_rule_id is present: insert a cancelled exception row
     * - If recurrence_rule_id is null: delete the row directly (one-off batch)
     *
     * (rule, original_date) is unique (partial index uq_plan_batch_rule_original).
     * PostgREST cannot upsert on that arbiter — on 23505 converge by updating the
     * existing exception row to cancelled (same pattern as materializePlanBatch).
     */
    deleteSingle: async (
        id: string,
        meta?: { recurrenceRuleId?: string; originalDate?: string; planId?: string },
    ): Promise<void> => {
        if (meta?.recurrenceRuleId && meta?.originalDate) {
            const { error } = await supabase.from('roast_plan_batches').insert({
                plan_id: meta.planId ?? '',
                recurrence_rule_id: meta.recurrenceRuleId,
                scheduled_date: meta.originalDate,
                original_date: meta.originalDate,
                exception_type: 'cancelled',
                bean_name: '__cancelled__',
                batch_size_kg: 0,
                target_roasted_kg: 0,
            });
            if (!error) return;
            if (error.code !== '23505') throw error;

            const { error: updateError } = await supabase
                .from('roast_plan_batches')
                .update({
                    exception_type: 'cancelled',
                    bean_name: '__cancelled__',
                    ...(meta.planId ? { plan_id: meta.planId } : {}),
                })
                .eq('recurrence_rule_id', meta.recurrenceRuleId)
                .eq('original_date', meta.originalDate);
            if (updateError) throw updateError;
            return;
        }

        const { error } = await supabase.from('roast_plan_batches').delete().eq('id', id);
        if (error) throw error;
    },

    deleteFromThis: async (ruleId: string, fromDate: string): Promise<void> => {
        const untilStr = format(subDays(new Date(fromDate), 1), 'yyyy-MM-dd');

        const { error } = await supabase.from('recurrence_rules').update({ until: untilStr }).eq('id', ruleId);
        if (error) throw error;
    },

    deleteAll: async (ruleId: string): Promise<void> => {
        const { error } = await supabase.from('recurrence_rules').update({ status: 'cancelled' }).eq('id', ruleId);
        if (error) throw error;
    },

    updateFromThis: async (
        ruleId: string,
        fromDate: string,
        patch: RecurrenceRuleMasterPatch & { userId: string },
    ): Promise<RecurrenceRule> => {
        const existing = await recurrenceRuleApi.get(ruleId);
        if (!existing) throw new Error(`Recurrence rule not found: ${ruleId}`);

        const { userId, ...masterPatch } = patch;
        const merged = mergeRecurrenceRuleMaster(existing, {
            ...masterPatch,
            dtstart: masterPatch.dtstart ?? fromDate,
        });

        const newRule: RecurrenceRuleInsert = {
            ...merged,
            user_id: userId,
            status: 'active',
        };

        const { data, error } = await supabase.rpc('split_recurrence_rule', {
            p_rule_id: ruleId,
            p_from_date: fromDate,
            p_rule: newRule,
        });
        if (error) throw error;
        if (!data) throw new Error(`Recurrence rule not found: ${ruleId}`);
        return data;
    },

    updateAll: async (ruleId: string, patch: RecurrenceRuleMasterPatch): Promise<RecurrenceRule> => {
        const { data, error } = await supabase
            .from('recurrence_rules')
            .update(patch)
            .eq('id', ruleId)
            .select()
            .single();
        if (error) throw error;
        return data;
    },

    reorder: async (planId: string, orderedIds: string[]): Promise<void> => {
        if (!orderedIds.length) return;
        const { error } = await supabase.rpc('reorder_plan_batches', {
            p_plan_id: planId,
            p_ordered_ids: orderedIds,
        });
        if (error) throw error;
    },

    createRecurring: async (
        _baseBatch: Omit<PlanBatchInsert, 'plan_id'>,
        rruleStr: string,
        dtstart: Date,
        userId: string,
    ): Promise<RecurrenceRule> => {
        const rule = await recurrenceRuleApi.create({
            rrule: rruleStr,
            dtstart: format(dtstart, 'yyyy-MM-dd'),
            user_id: userId,
            machine_id: _baseBatch.machine_id,
            bean_id: _baseBatch.bean_id,
            blend_id: _baseBatch.blend_id ?? null,
            bean_name: _baseBatch.bean_name,
            green_lot: _baseBatch.green_lot ?? '',
            batch_size_kg: _baseBatch.batch_size_kg,
            yield_pct: _baseBatch.yield_pct,
            target_roasted_kg: _baseBatch.target_roasted_kg,
            notes: _baseBatch.notes ?? '',
            batch_type: _baseBatch.batch_type ?? '',
            roast_profile_id: _baseBatch.roast_profile_id,
        });
        return rule;
    },

    listForDateRange,
    materialize: materializePlanBatch,
    resolveForRoast,
};
