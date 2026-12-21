import { orderStockMoved } from '@shared/lib/cache-events';
import { orderKeys } from '@shared/lib/query-keys';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { orderDispatchApi } from './api';

export const orderDispatchKeys = {
    all: (userId: string) => ['order-dispatches', userId] as const,
    /** Nested under `all`, so invalidate(all) also refreshes the visible page. */
    byOrders: (userId: string, orderIds: readonly string[]) =>
        ['order-dispatches', userId, 'orders', [...orderIds].sort((a, b) => a.localeCompare(b))] as const,
};

/** Dispatches of the orders on screen only (see `listByOrders`). */
export const useOrderDispatches = (userId: string, orderIds: readonly string[]) =>
    useQuery({
        queryKey: orderDispatchKeys.byOrders(userId, orderIds),
        queryFn: () => orderDispatchApi.listByOrders(userId, [...orderIds]),
        enabled: !!userId && orderIds.length > 0,
    });

/**
 * Bulk mark-shipped. Not a query hook concern beyond invalidation: the caller (`useBulkDispatch`)
 * drives chunking and deferred retries, then calls `invalidate` once at the end.
 */
export const useInvalidateAfterBulkDispatch = (userId: string) => {
    const qc = useQueryClient();
    return async (anyFulfilled: boolean) => {
        await qc.invalidateQueries({ queryKey: orderDispatchKeys.all(userId) });
        if (anyFulfilled) await orderStockMoved(qc, userId);
        else await qc.invalidateQueries({ queryKey: orderKeys.all(userId) });
    };
};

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
