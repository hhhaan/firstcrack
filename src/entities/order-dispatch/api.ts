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

const DISPATCH_COLUMNS =
    'id, user_id, order_id, connection_id, carrier, tracking_number, status, attempt_count, last_error, line_results, requested_at, sent_at, confirmed_at, updated_at';

export const BULK_DISPATCH_CHUNK = 200;

export interface BulkDispatchInput {
    orderId: string;
    carrier: string;
    trackingNumber: string;
}

export interface BulkDispatchResult {
    orderId: string;
    status: 'sent' | 'already_shipped' | 'failed' | 'skipped' | 'deferred';
    error?: string;
    fulfill?: { ok: boolean; error?: string };
}

export const orderDispatchApi = {
    /**
     * Dispatches for the given orders only. The orders table shows 20 rows at a time; reading every
     * dispatch a busy roastery ever made hits PostgREST's row cap and silently drops badges.
     */
    listByOrders: async (userId: string, orderIds: string[]): Promise<OrderDispatch[]> => {
        if (!orderIds.length) return [];
        const { data, error } = await supabase
            .from('order_dispatches')
            .select(DISPATCH_COLUMNS)
            .eq('user_id', userId)
            .in('order_id', orderIds);
        if (error) throw error;
        return (data ?? []) as OrderDispatch[];
    },

    /**
     * Marks up to 200 orders shipped in one Edge call (one run lock + token refresh per connection).
     * `deferred` results mean "send again" — see `useBulkDispatch`.
     */
    dispatchBulk: async (input: {
        items: BulkDispatchInput[];
        autoFulfill: boolean;
    }): Promise<BulkDispatchResult[]> => {
        const { data, error } = await supabase.functions.invoke('order-dispatch-bulk', { body: input });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);
        return (data?.results ?? []) as BulkDispatchResult[];
    },

    listByUser: async (userId: string): Promise<OrderDispatch[]> => {
        const { data, error } = await supabase.from('order_dispatches').select(DISPATCH_COLUMNS).eq('user_id', userId);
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
