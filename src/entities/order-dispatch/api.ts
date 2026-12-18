import { supabase } from '@shared/lib/supabase';

export type DispatchStatus = 'pending' | 'sent' | 'confirmed' | 'failed';

export interface OrderDispatch {
    id: string;
    user_id: string;
    order_id: string;
    connection_id: string;
    carrier: string;
    tracking_number: string;
    /** Every box of a split shipment, main box first. */
    tracking_numbers: string[];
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
    listByUser: async (userId: string): Promise<OrderDispatch[]> => {
        const { data, error } = await supabase
            .from('order_dispatches')
            .select(
                'id, user_id, order_id, connection_id, carrier, tracking_number, tracking_numbers, status, attempt_count, last_error, line_results, requested_at, sent_at, confirmed_at, updated_at',
            )
            .eq('user_id', userId);
        if (error) throw error;
        return (data ?? []) as OrderDispatch[];
    },

    /** `trackingNumbers` (main box first) for a split shipment; otherwise `trackingNumber`. */
    dispatch: async (input: {
        orderId: string;
        carrier: string;
        trackingNumber: string;
        trackingNumbers?: string[];
    }): Promise<DispatchResult> => {
        const { data, error } = await supabase.functions.invoke('order-dispatch', {
            body: input,
        });
        if (error) throw error;
        if (data?.error && data?.status !== 'failed') throw new Error(data.error);
        return data as DispatchResult;
    },
};

/** Recipient for a parcel label sheet. Read from the sales channel on demand, never stored. */
export type ShippingRecipientRow = {
    orderId: string;
    platform: string;
    platformOrderId: string;
    name: string;
    phone: string;
    phone2: string;
    zipCode: string;
    address: string;
    message: string;
};

export type ShippingRecipientMiss = { orderId: string; reason: string };

export type ShippingOrderRef = { id: string; platform_order_id: string; platform: string; status: string };

export const shippingSheetApi = {
    /** EF `order-shipping-recipients` — at most 300 order ids per call. */
    fetchRecipients: async (
        orderIds: string[],
    ): Promise<{ rows: ShippingRecipientRow[]; missing: ShippingRecipientMiss[] }> => {
        const { data, error } = await supabase.functions.invoke('order-shipping-recipients', {
            body: { orderIds },
        });
        if (error) throw error;
        if (data?.error) throw new Error(data.error);
        return { rows: data?.rows ?? [], missing: data?.missing ?? [] };
    },

    /** Channel orders whose platform order number appears in a carrier result file. */
    findByPlatformOrderIds: async (userId: string, platformOrderIds: string[]): Promise<ShippingOrderRef[]> => {
        const out: ShippingOrderRef[] = [];
        for (let i = 0; i < platformOrderIds.length; i += 200) {
            const { data, error } = await supabase
                .from('orders')
                .select('id, platform_order_id, platform, status')
                .eq('user_id', userId)
                .neq('platform', 'manual')
                .in('platform_order_id', platformOrderIds.slice(i, i + 200));
            if (error) throw error;
            out.push(...((data ?? []) as ShippingOrderRef[]));
        }
        return out;
    },
};

export type DispatchResult = {
    status: DispatchStatus;
    error?: string;
    alreadyShipped?: boolean;
    /** Boxes the sales channel itself shows. Below the count sent, the rest are kept in the app only. */
    trackingOnPlatform?: number;
    fulfilled?: boolean;
    fulfillError?: string | null;
};
