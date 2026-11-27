import { logger } from '@shared/lib/logger';
import { isOptimisticId } from '@shared/lib/optimistic-id';
import { dashboardKeys, inventoryQueryRoots, orderKeys } from '@shared/lib/query-keys';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BeanStockEventInsert, StockSummary } from './api';
import { beanStockEventApi } from './api';

/** Optimistic stock summary patch (also used by insert mutation onMutate). */
export const applyStockEventDelta = (summary: StockSummary, event: BeanStockEventInsert): StockSummary => {
    const nextCurrent = summary.currentGrams + event.delta_grams;
    const nextAvailable = summary.availableGrams + event.delta_grams;
    return {
        currentGrams: nextCurrent,
        availableGrams: nextAvailable,
        reservedGrams: summary.reservedGrams,
        effectiveGrams: nextAvailable - summary.reservedGrams,
    };
};

// Another PC or teammate can change stock without a local mutation; after a minute, re-read on remount or when the window becomes visible again.
const SHARED_STOCK_FRESHNESS = { staleTime: 60_000, refetchOnWindowFocus: true } as const;

/**
 * Recompute alerts after a stock change without blocking it: the stock write already committed,
 * so an alert RPC failure is reported here (outside the React Query caches) and never surfaces as a failed write.
 */
export const recomputeInventoryAlerts = (qc: QueryClient, workspaceOwnerId: string): void => {
    void beanStockEventApi
        .computeInventoryAlerts(workspaceOwnerId)
        .catch((error: unknown) => {
            logger.capture(error, { feature: 'inventory', rpc: 'compute_inventory_alerts' });
        })
        .finally(() => {
            void qc.invalidateQueries({ queryKey: inventoryQueryRoots.inventoryAlerts });
            void qc.invalidateQueries({ queryKey: orderKeys.requirements(workspaceOwnerId) });
        });
};

export const stockEventKeys = {
    byBean: (beanId: string) => [...inventoryQueryRoots.beanStockEvents, beanId] as const,
    summary: (beanId: string) => [...inventoryQueryRoots.beanStockSummary, beanId] as const,
    summariesRoot: inventoryQueryRoots.beanStockSummaries,
    summariesByUser: (userId: string) => [...inventoryQueryRoots.beanStockSummaries, userId] as const,
    purchaseCostsRoot: inventoryQueryRoots.beanPurchaseCosts,
    purchaseCostsByUser: (userId: string) => [...inventoryQueryRoots.beanPurchaseCosts, userId] as const,
};

export const useBeanStockEvents = (beanId: string) =>
    useQuery({
        queryKey: stockEventKeys.byBean(beanId),
        queryFn: () => beanStockEventApi.listByBean(beanId),
        enabled: !!beanId && !isOptimisticId(beanId),
        meta: { feature: 'inventory', table: 'bean_stock_events' },
    });

export const useBeanStockSummary = (beanId: string) =>
    useQuery({
        queryKey: stockEventKeys.summary(beanId),
        queryFn: () => beanStockEventApi.getStockSummary(beanId),
        enabled: !!beanId && !isOptimisticId(beanId),
        ...SHARED_STOCK_FRESHNESS,
        meta: { feature: 'inventory', rpc: 'get_bean_stock_summary' },
    });

/** Same read as `useBeanStockSummaries`, for a caller that sets its own staleTime on the shared cache. */
export const beanStockSummariesQuery = (userId: string) => ({
    queryKey: stockEventKeys.summariesByUser(userId),
    queryFn: () => beanStockEventApi.getStockSummariesByUser(userId),
    ...SHARED_STOCK_FRESHNESS,
    meta: { feature: 'inventory', rpc: 'get_user_stock_summaries' },
});

export const useBeanStockSummaries = (userId: string) =>
    useQuery({ ...beanStockSummariesQuery(userId), enabled: !!userId });

export const useBeanPurchaseCosts = (userId: string) =>
    useQuery({
        queryKey: stockEventKeys.purchaseCostsByUser(userId),
        queryFn: () => beanStockEventApi.listPurchaseCostsByUser(userId),
        enabled: !!userId,
    });

export const useInsertStockEvent = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: beanStockEventApi.insert,
        onMutate: async (newEvent: BeanStockEventInsert) => {
            const beanId = newEvent.bean_id;
            await qc.cancelQueries({ queryKey: stockEventKeys.summary(beanId) });
            await qc.cancelQueries({ queryKey: stockEventKeys.summariesRoot });

            const prevSummary = qc.getQueryData<StockSummary>(stockEventKeys.summary(beanId));
            const prevSummaries = qc.getQueriesData<Record<string, StockSummary>>({
                queryKey: stockEventKeys.summariesRoot,
            });

            if (prevSummary) {
                qc.setQueryData<StockSummary>(
                    stockEventKeys.summary(beanId),
                    applyStockEventDelta(prevSummary, newEvent),
                );
            }

            qc.setQueriesData<Record<string, StockSummary>>({ queryKey: stockEventKeys.summariesRoot }, (prev) => {
                if (!prev?.[beanId]) return prev;
                return { ...prev, [beanId]: applyStockEventDelta(prev[beanId], newEvent) };
            });

            return { prevSummary, prevSummaries };
        },
        onError: (_err, newEvent, ctx) => {
            const beanId = newEvent.bean_id;
            if (ctx?.prevSummary) qc.setQueryData(stockEventKeys.summary(beanId), ctx.prevSummary);
            if (ctx?.prevSummaries) {
                for (const [queryKey, data] of ctx.prevSummaries) qc.setQueryData(queryKey, data);
            }
        },
        onSettled: (_data, _err, newEvent: BeanStockEventInsert) => {
            const beanId = newEvent.bean_id;
            void qc.invalidateQueries({ queryKey: stockEventKeys.byBean(beanId) });
            void qc.invalidateQueries({ queryKey: stockEventKeys.summary(beanId) });
            void qc.invalidateQueries({ queryKey: stockEventKeys.summariesRoot });
            void qc.invalidateQueries({ queryKey: stockEventKeys.purchaseCostsRoot });
            if (newEvent.user_id) {
                void qc.invalidateQueries({ queryKey: dashboardKeys.all(newEvent.user_id) });
                recomputeInventoryAlerts(qc, newEvent.user_id);
            }
        },
    });
};
