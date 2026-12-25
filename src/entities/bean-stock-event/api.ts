import { inventoryStore } from '@shared/lib/inventoryStore';
import { isOptimisticId, OptimisticIdRefusedError, refuseOptimisticBeanId } from '@shared/lib/optimistic-id';
import { fetchAllRows } from '@shared/lib/postgrest';
import { parseStockSummaryJson, type StockSummaryValues } from '@shared/lib/stock-calc';
import { supabase } from '@shared/lib/supabase';
import type { Database } from '@shared/types/database.types';

export type BeanStockEvent = Database['public']['Tables']['bean_stock_events']['Row'];
export type BeanStockEventInsert = Database['public']['Tables']['bean_stock_events']['Insert'];

/** Batch roasted inbound — structural (entities↔entities import forbidden). */
export type RoastedInboundEvent = {
    user_id: string;
    bean_id?: string | null;
    blend_id?: string | null;
    delta_grams: number;
    event_type: string;
    reference_id?: string | null;
    note?: string | null;
    is_estimate?: boolean;
};

export type StockSummary = StockSummaryValues;

const mapSummariesRecord = (raw: Record<string, unknown> | null, horizonDays: number): Record<string, StockSummary> => {
    if (!raw) return {};
    const out: Record<string, StockSummary> = {};
    for (const [beanId, value] of Object.entries(raw)) {
        out[beanId] = { ...parseStockSummaryJson(value ?? {}), horizonDays };
    }
    return out;
};

export const beanStockEventApi = {
    listByBean: async (beanId: string): Promise<BeanStockEvent[]> => {
        if (isOptimisticId(beanId)) return [];
        const { data, error } = await supabase
            .from('bean_stock_events')
            .select('*')
            .eq('bean_id', beanId)
            .order('created_at', { ascending: false });
        if (error) throw error;
        return data ?? [];
    },

    /** 해당 reference_id로 이미 roast 차감이 기록됐는지 — 스케줄 완료/세션 저장 이중 차감 가드용. */
    hasRoastDeductionForReference: async (referenceId: string): Promise<boolean> => {
        const { data, error } = await supabase
            .from('bean_stock_events')
            .select('id')
            .eq('reference_id', referenceId)
            .eq('event_type', 'roast')
            .limit(1);
        if (error) throw error;
        return (data ?? []).length > 0;
    },

    insert: async (event: BeanStockEventInsert): Promise<BeanStockEvent> => {
        refuseOptimisticBeanId(event.bean_id, 'Refusing stock write for an unsaved bean id');
        const { data, error } = await supabase.from('bean_stock_events').insert(event).select().single();
        if (!error) return data;
        // A retried action reuses its reference_id; the partial unique index (reference_id, bean_id)
        // rejects the repeat. PostgREST cannot upsert on a partial index, so converge on the committed row.
        if (error.code !== '23505' || !event.reference_id) throw error;
        const existing = await supabase
            .from('bean_stock_events')
            .select('*')
            .eq('reference_id', event.reference_id)
            .eq('bean_id', event.bean_id)
            .single();
        if (existing.error) throw existing.error;
        return existing.data;
    },

    /**
     * Undo of a manual entry made seconds ago. A reversing row would leave the wrong purchase price
     * in the weighted average cost, so the row itself goes. Roast deductions are never removed here.
     */
    removeManual: async (id: string): Promise<void> => {
        const { error } = await supabase
            .from('bean_stock_events')
            .delete()
            .eq('id', id)
            .in('event_type', ['purchase', 'adjustment', 'write_off'])
            .select('id')
            // RLS hides a refused delete as zero rows; `single` turns that into an error.
            .single();
        if (error) throw error;
    },

    /** Green grams roasted per bean since `since`. */
    getUsageByUser: async (userId: string, since: Date): Promise<Record<string, number>> => {
        const rows = await fetchAllRows((from, to) =>
            supabase
                .from('bean_stock_events')
                .select('bean_id, delta_grams')
                .eq('user_id', userId)
                .eq('event_type', 'roast')
                .gte('created_at', since.toISOString())
                .order('id')
                .range(from, to),
        );
        const used: Record<string, number> = {};
        for (const row of rows) used[row.bean_id] = (used[row.bean_id] ?? 0) - row.delta_grams;
        return used;
    },

    /**
     * Atomic batch insert via RPC — bean events + optional roasted events in one TX.
     * Idempotent: duplicate (reference_id, bean_id) / roast_inbound pairs are silently skipped.
     * roastedEvents is a structural type (entities↔entities import forbidden).
     */
    insertMany: async (events: BeanStockEventInsert[], roastedEvents: RoastedInboundEvent[] = []): Promise<void> => {
        if (
            events.some((event) => isOptimisticId(event.bean_id)) ||
            roastedEvents.some((event) => isOptimisticId(event.bean_id))
        ) {
            throw new OptimisticIdRefusedError('Refusing stock write for an unsaved bean id');
        }
        if (!events.length && !roastedEvents.length) return;

        const { error } = await supabase.rpc('insert_stock_events_batch', {
            p_events: events,
            p_roasted_events: roastedEvents,
        });
        if (error) throw error;
    },

    /**
     * Complete-batch stock (#891): the server locks the plan batch, counts its linked sessions and
     * deducts green for the remaining ones only, plus one estimated roasted inbound — one TX.
     * Returns the green grams deducted (0 when every session is already saved).
     * Raises `roast_already_deducted` when this batch was already deducted.
     */
    deductPlanBatchRemaining: async (batchId: string, shrinkFactor: number): Promise<number> => {
        const { data, error } = await supabase.rpc('deduct_plan_batch_remaining', {
            p_batch_id: batchId,
            p_shrink_factor: shrinkFactor,
        });
        if (error) throw error;
        return data;
    },

    getStockSummary: async (beanId: string, horizonDays?: number): Promise<StockSummary> => {
        if (isOptimisticId(beanId)) return parseStockSummaryJson({});
        const horizon = horizonDays ?? (await inventoryStore.getHorizonDays());

        const { data, error } = await supabase.rpc('get_bean_stock_summary', {
            p_bean_id: beanId,
            p_horizon_days: horizon,
        });
        if (error) throw error;
        return parseStockSummaryJson((data ?? {}) as Record<string, number>);
    },

    getStockSummariesByUser: async (userId: string, horizonDays?: number): Promise<Record<string, StockSummary>> => {
        const horizon = horizonDays ?? (await inventoryStore.getHorizonDays());

        const { data, error } = await supabase.rpc('get_user_stock_summaries', {
            p_user_id: userId,
            p_horizon_days: horizon,
        });
        if (error) throw error;
        return mapSummariesRecord((data ?? {}) as Record<string, unknown>, horizon);
    },

    /** Purchase events with cost — client WAC input (minimal columns). */
    listPurchaseCostsByUser: async (
        userId: string,
    ): Promise<{ bean_id: string; delta_grams: number; cost_per_kg: number }[]> => {
        const { data, error } = await supabase
            .from('bean_stock_events')
            .select('bean_id, delta_grams, cost_per_kg')
            .eq('user_id', userId)
            .eq('event_type', 'purchase')
            .not('cost_per_kg', 'is', null)
            .gt('delta_grams', 0);
        if (error) throw error;
        return (data ?? []).map((row) => ({
            bean_id: row.bean_id,
            delta_grams: row.delta_grams,
            cost_per_kg: row.cost_per_kg as number,
        }));
    },
};
