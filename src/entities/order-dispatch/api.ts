import { supabase } from '@shared/lib/supabase';

export type DispatchStatus = 'pending' | 'sent' | 'confirmed' | 'failed';

export interface OrderDispatch {
    id: string;
    user_id: string;
    order_id: string;
    connection_id: string;
    carrier: string;
    tracking_number: string;
    status: DispatchStatus;
    attempt_count: number;
    last_error: string | null;
    line_results: unknown;
    requested_at: string;
    sent_at: string | null;
    confirmed_at: string | null;
    updated_at: string;
}

export const orderDispatchApi = {
    /**
     * One dispatch row per dispatched order. Scoped to the orders on screen: an unbounded list is cut
     * at PostgREST `max_rows`, which would hide the dispatched/failed state of older orders.
     */
    listByOrders: async (userId: string, orderIds: readonly string[]): Promise<OrderDispatch[]> => {
        if (orderIds.length === 0) return [];
        const { data, error } = await supabase
            .from('order_dispatches')
            .select(
                'id, user_id, order_id, connection_id, carrier, tracking_number, status, attempt_count, last_error, line_results, requested_at, sent_at, confirmed_at, updated_at',
            )
            .eq('user_id', userId)
            .in('order_id', [...orderIds]);
        if (error) throw error;
        return (data ?? []) as OrderDispatch[];
    },

    dispatch: async (input: { orderId: string; carrier: string; trackingNumber: string }): Promise<DispatchResult> => {
        const { data, error } = await supabase.functions.invoke('order-dispatch', {
            body: input,
        });
        if (error) throw error;
        if (data?.error && data?.status !== 'failed') throw new Error(data.error);
        return data as DispatchResult;
    },
};

export type DispatchResult = {
    status: DispatchStatus;
    error?: string;
    alreadyShipped?: boolean;
    fulfilled?: boolean;
    fulfillError?: string | null;
};
