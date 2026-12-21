import { supabase } from '@shared/lib/supabase';

/** One (bean, profile) group of equal batches. Sizes in kg green, yield as a 0–1 ratio. */
export type OrderProductionBatchInput = {
    bean_id: string;
    roast_profile_id: string | null;
    batch_count: number;
    batch_size_kg: number;
    yield_pct: number;
    machine_id?: string | null;
    green_lot?: string;
    notes?: string;
};

export type OrderProductionPlanResult = {
    plan_id: string;
    plan_date: string;
    batches: {
        id: string;
        bean_id: string;
        roast_profile_id: string | null;
        batch_count: number;
        batch_size_kg: number;
    }[];
    allocations: number;
    /** Set when the same request id was already written; nothing new was created. */
    replayed?: boolean;
};

/** Server error codes create_order_production_plan raises (message text). */
export const ORDER_PRODUCTION_PLAN_ERRORS = [
    'production_already_planned',
    'production_plan_exceeds_need',
    'duplicate_plan_group',
    'feature_not_available',
    'access_denied',
] as const;

export type OrderProductionPlanError = (typeof ORDER_PRODUCTION_PLAN_ERRORS)[number];

export const orderProductionPlanErrorCode = (error: unknown): OrderProductionPlanError | null => {
    const message = (error as { message?: unknown } | null)?.message;
    return typeof message === 'string' && (ORDER_PRODUCTION_PLAN_ERRORS as readonly string[]).includes(message)
        ? (message as OrderProductionPlanError)
        : null;
};

export const orderProductionPlanApi = {
    /**
     * Writes one-off order batches (+ day plan + line allocations) in one transaction.
     * The request id makes a retry return the first result instead of planning twice.
     */
    create: async (params: {
        userId: string;
        date: string;
        batches: OrderProductionBatchInput[];
        requestId: string;
    }): Promise<OrderProductionPlanResult> => {
        const { data, error } = await supabase.rpc('create_order_production_plan', {
            p_user_id: params.userId,
            p_date: params.date,
            p_batches: params.batches,
            p_request_id: params.requestId,
        });
        if (error) throw error;
        return data as unknown as OrderProductionPlanResult;
    },
};
