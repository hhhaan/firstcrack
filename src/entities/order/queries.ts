import { orderChanged } from '@shared/lib/cache-events';
import { orderKeys } from '@shared/lib/query-keys';
import { shouldPrefetchNextPage } from '@shared/lib/shouldPrefetchNextPage';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { OrderInsert, OrderLineInsert, OrderPageParams } from './api';
import { orderApi } from './api';

export { orderKeys };

/** Keys invalidated after create order (staleTime Infinity → must not omit). */
export const invalidateAfterCreateOrder = (qc: QueryClient, userId: string) => {
    void orderChanged(qc, userId);
};

export const useOrdersPaginated = (params: OrderPageParams) => {
    const enabled = !!params.userId;
    const pageKey = (page: number) =>
        orderKeys.paginated(params.userId, {
            page,
            pageSize: params.pageSize,
            status: params.status,
            platform: params.platform,
            search: params.search,
            fromYM: params.fromYM,
            toYM: params.toYM,
        });
    // eslint-disable-next-line @tanstack/query/exhaustive-deps -- pageKey spreads every params field listPaginated reads
    const query = useQuery({
        queryKey: pageKey(params.page),
        queryFn: () => orderApi.listPaginated(params),
        enabled,
        // Page N stays on screen while page N+1 loads, instead of flashing the skeleton.
        placeholderData: (prev) => prev,
    });
    const nextPage = params.page + 1;
    // Active subscribe (not prefetchQuery) so default invalidateQueries refreshes N+1 too.
    // eslint-disable-next-line @tanstack/query/exhaustive-deps -- pageKey spreads every params field listPaginated reads
    useQuery({
        queryKey: pageKey(nextPage),
        queryFn: () => orderApi.listPaginated({ ...params, page: nextPage }),
        enabled: shouldPrefetchNextPage({
            enabled,
            page: params.page,
            pageSize: params.pageSize,
            total: query.data?.total,
            isSuccess: query.isSuccess,
            isPlaceholderData: query.isPlaceholderData,
        }),
    });
    return query;
};

export const useRoastingRequirements = (userId: string) =>
    useQuery({
        queryKey: orderKeys.requirements(userId),
        queryFn: () => orderApi.getRoastingRequirements(userId),
        enabled: !!userId,
    });

export const useOrderProductionTrace = (orderId: string | null) =>
    useQuery({
        queryKey: orderKeys.productionTrace(orderId ?? ''),
        queryFn: () => orderApi.getProductionTrace(orderId ?? ''),
        enabled: !!orderId,
    });

export const useBatchOrderAllocations = (batchIds: readonly string[]) =>
    useQuery({
        queryKey: orderKeys.batchAllocations(batchIds),
        queryFn: () => orderApi.listBatchAllocations(batchIds),
        enabled: batchIds.length > 0,
    });

export const useSetOrderLineProduct = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ lineId, productId }: { lineId: string; productId: string }) =>
            orderApi.setLineProduct(lineId, productId),
        meta: { silentError: true, feature: 'orders', table: 'order_lines' },
        onSuccess: () => {
            invalidateAfterCreateOrder(qc, userId);
        },
    });
};

export const useCreateOrder = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({
            order,
            lines,
        }: {
            order: OrderInsert;
            lines: Omit<OrderLineInsert, 'order_id' | 'user_id'>[];
        }) => orderApi.create(order, lines),
        meta: { feature: 'orders', rpc: 'create_order' },
        onSuccess: () => {
            invalidateAfterCreateOrder(qc, userId);
        },
    });
};
