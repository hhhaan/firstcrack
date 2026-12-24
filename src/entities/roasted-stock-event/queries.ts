import { roastedStockKeys, SHARED_STOCK_FRESHNESS } from '@shared/lib/query-keys';
import { type QueryClient, useQuery } from '@tanstack/react-query';
import { roastedStockEventApi } from './api';

export { roastedStockKeys };

const roastedStockByUserQuery = (userId: string) => ({
    queryKey: roastedStockKeys.byUser(userId),
    queryFn: () => roastedStockEventApi.getUserRoastedStock(userId),
    ...SHARED_STOCK_FRESHNESS,
});

export const ensureRoastedStock = (qc: QueryClient, userId: string) =>
    qc.ensureQueryData(roastedStockByUserQuery(userId));

export const prefetchRoastedStock = (qc: QueryClient, userId: string) =>
    qc.prefetchQuery(roastedStockByUserQuery(userId));

export const useRoastedStock = (userId: string, enabled = true) =>
    useQuery({
        ...roastedStockByUserQuery(userId),
        enabled: !!userId && enabled,
    });

export const useRoastedStockEvents = (userId: string, enabled = true) =>
    useQuery({
        queryKey: roastedStockKeys.events(userId),
        queryFn: () => roastedStockEventApi.listByUser(userId, 200),
        ...SHARED_STOCK_FRESHNESS,
        enabled: !!userId && enabled,
    });
