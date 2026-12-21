import { orderStockMoved } from '@shared/lib/cache-events';
import { orderKeys } from '@shared/lib/query-keys';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { orderDispatchApi, shippingSheetApi } from './api';

export const orderDispatchKeys = {
    all: (userId: string) => ['order-dispatches', userId] as const,
};

export const useOrderDispatches = (userId: string) =>
    useQuery({
        queryKey: orderDispatchKeys.all(userId),
        queryFn: () => orderDispatchApi.listByUser(userId),
        enabled: !!userId,
    });

export const useDispatchOrder = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (input: { orderId: string; carrier: string; trackingNumber: string }) =>
            orderDispatchApi.dispatch(input),
        // DispatchModal keeps itself open and renders the failure inline.
        meta: { silentError: true },
        onSuccess: (res) => {
            void qc.invalidateQueries({ queryKey: orderDispatchKeys.all(userId) });
            // C3: dispatch may call fulfill_order, which moves product stock.
            if (res.fulfilled) void orderStockMoved(qc, userId);
            else void qc.invalidateQueries({ queryKey: orderKeys.all(userId) });
        },
    });
};

/** Recipients for a label sheet. A mutation, not a query: the data must not sit in the cache. */
export const useFetchShippingRecipients = () =>
    useMutation({
        mutationFn: (orderIds: string[]) => shippingSheetApi.fetchRecipients(orderIds),
        gcTime: 0,
        meta: { silentError: true },
    });

export const useFindOrdersByPlatformIds = (userId: string) =>
    useMutation({
        mutationFn: (platformOrderIds: string[]) => shippingSheetApi.findByPlatformOrderIds(userId, platformOrderIds),
        meta: { silentError: true },
    });

/** `trackingNumbers` lists every box of a split shipment, main box first. */
export type BulkDispatchItem = { orderId: string; trackingNumber: string; trackingNumbers?: string[] };
export type BulkDispatchOutcome = { orderId: string; ok: boolean; error?: string; fulfillError?: string | null };

/**
 * Dispatch one order after another through `order-dispatch`. Sequential on purpose: each call
 * takes the connection's run lock, so parallel calls would refuse each other.
 */
export const useBulkDispatchOrders = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: async (input: {
            carrier: string;
            items: BulkDispatchItem[];
            onProgress?: (done: number) => void;
        }): Promise<BulkDispatchOutcome[]> => {
            const outcomes: BulkDispatchOutcome[] = [];
            for (const item of input.items) {
                try {
                    const res = await orderDispatchApi.dispatch({
                        orderId: item.orderId,
                        carrier: input.carrier,
                        trackingNumber: item.trackingNumber,
                        ...(item.trackingNumbers && item.trackingNumbers.length > 1
                            ? { trackingNumbers: item.trackingNumbers }
                            : {}),
                    });
                    outcomes.push(
                        res.status === 'failed'
                            ? { orderId: item.orderId, ok: false, error: res.error }
                            : { orderId: item.orderId, ok: true, fulfillError: res.fulfillError ?? null },
                    );
                } catch (e) {
                    outcomes.push({
                        orderId: item.orderId,
                        ok: false,
                        error: e instanceof Error ? e.message : String(e),
                    });
                }
                input.onProgress?.(outcomes.length);
            }
            return outcomes;
        },
        meta: { silentError: true },
        onSettled: (outcomes) => {
            void qc.invalidateQueries({ queryKey: orderDispatchKeys.all(userId) });
            // A dispatch may auto-fulfill, which moves product stock.
            if (outcomes?.some((o) => o.ok)) void orderStockMoved(qc, userId);
        },
    });
};
