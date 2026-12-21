import { supabase } from '@shared/lib/supabase';
import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { parseVirtualPlanBatchId } from '../lib/virtual-plan-batch-id';
import { resolveForRoast } from './resolve-for-roast';

/** Stable checklist keys; labels are translated at render time and never stored. */
export const WORK_CHECKLIST_KEYS = ['preheat', 'lot', 'profile', 'weigh', 'clean'] as const;
export type WorkChecklistKey = (typeof WORK_CHECKLIST_KEYS)[number];

export type BatchWorkState = {
    plan_batch_id: string;
    assignee_id: string | null;
    hold_reason: string | null;
    held_at: string | null;
    held_by: string | null;
    checklist: WorkChecklistKey[];
};

export type BatchWorkStatePatch = Partial<Pick<BatchWorkState, 'assignee_id' | 'hold_reason' | 'checklist'>>;

const COLUMNS = 'plan_batch_id, assignee_id, hold_reason, held_at, held_by, checklist';

const toState = (row: Omit<BatchWorkState, 'checklist'> & { checklist: string[] }): BatchWorkState => ({
    ...row,
    checklist: row.checklist.filter((k): k is WorkChecklistKey =>
        (WORK_CHECKLIST_KEYS as readonly string[]).includes(k),
    ),
});

export const batchWorkStateApi = {
    /** One read for the day. Virtual recurrence ids have no state until they are materialized. */
    list: async (batchIds: readonly string[]): Promise<BatchWorkState[]> => {
        const ids = batchIds.filter((id) => !parseVirtualPlanBatchId(id));
        if (ids.length === 0) return [];
        const { data, error } = await supabase.from('roast_batch_work_states').select(COLUMNS).in('plan_batch_id', ids);
        if (error) throw error;
        return data.map(toState);
    },

    /**
     * Upserts only the given fields. A virtual occurrence is materialized first (no status change),
     * so the state attaches to the real row the schedule will show from now on.
     * The server derives the owner from the batch (user_id is not client-writable); `ownerId` only
     * scopes materialization.
     */
    save: async (
        ownerId: string,
        batch: PlanBatchWithProgress,
        patch: BatchWorkStatePatch,
    ): Promise<{ state: BatchWorkState; materialized: boolean }> => {
        const virtual = parseVirtualPlanBatchId(batch.id) != null;
        const batchId = virtual ? (await resolveForRoast(ownerId, batch)).id : batch.id;
        const { data, error } = await supabase
            .from('roast_batch_work_states')
            .upsert({ plan_batch_id: batchId, ...patch }, { onConflict: 'plan_batch_id' })
            .select(COLUMNS)
            .single();
        if (error) throw error;
        return { state: toState(data), materialized: virtual };
    },
};
