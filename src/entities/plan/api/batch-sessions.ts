import { supabase } from '@shared/lib/supabase';
import { parseVirtualPlanBatchId } from '../lib/virtual-plan-batch-id';

/** One saved roast linked to a plan batch: the fields that make up the batch's actual result. */
export type PlanBatchSession = {
    id: string;
    plan_batch_id: string;
    /** Green input (drives the green deduction). */
    weight_grams: number;
    /** Measured roasted output; null until weighed (stock then carries an estimate). */
    output_weight_grams: number | null;
    roast_level: string | null;
    duration_seconds: number | null;
    roasted_at: string | null;
};

const COLUMNS = 'id, plan_batch_id, weight_grams, output_weight_grams, roast_level, duration_seconds, roasted_at';

export const batchSessionApi = {
    /** Saved roasts of the given batches. Read-only: output is entered through the session record. */
    list: async (batchIds: readonly string[]): Promise<PlanBatchSession[]> => {
        const ids = batchIds.filter((id) => !parseVirtualPlanBatchId(id));
        if (ids.length === 0) return [];
        const { data, error } = await supabase
            .from('roast_sessions')
            .select(COLUMNS)
            .in('plan_batch_id', ids)
            .order('roasted_at', { ascending: true });
        if (error) throw error;
        return data.filter((row): row is PlanBatchSession => row.plan_batch_id != null);
    },
};
