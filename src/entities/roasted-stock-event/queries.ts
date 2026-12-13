import { roastedStockKeys, SHARED_STOCK_FRESHNESS } from '@shared/lib/query-keys';
import { type QueryClient, useQuery } from '@tanstack/react-query';
import { roastedStockEventApi } from './api';

export { roastedStockKeys };

const roastedStockByUserQuery = (userId: string) => ({
    queryKey: roastedStockKeys.byUser(userId),
    queryFn: () => roastedStockEventApi.getUserRoastedStock(userId),
    ...SHARED_STOCK_FRESHNESS,
});

/** Cache-first roasted bulk stock; fetches once if missing. */
export const ensureRoastedStock = (qc: QueryClient, userId: string) =>
    qc.ensureQueryData(roastedStockByUserQuery(userId));

/** Warm the roasted-stock cache without subscribing. Same key as `useRoastedStock`. */
export const prefetchRoastedStock = (qc: QueryClient, userId: string) =>
    qc.prefetchQuery(roastedStockByUserQuery(userId));

export const useRoastedStock = (userId: string, enabled = true) =>
    useQuery({
        ...roastedStockByUserQuery(userId),
        enabled: !!userId && enabled,
    });

export const useRoastedStockEvents = (userId: string, kind: 'bean' | 'blend', itemId: string, enabled = true) =>
    useQuery({
        queryKey: roastedStockKeys.itemEvents(userId, kind, itemId),
        queryFn: () => roastedStockEventApi.listByItem(kind, itemId),
        ...SHARED_STOCK_FRESHNESS,
        enabled: !!userId && !!itemId && enabled,
    });
