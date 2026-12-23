import { recomputeInventoryAlerts } from '@shared/lib/cache-events';
import { isOptimisticId } from '@shared/lib/optimistic-id';
import { dashboardKeys, inventoryQueryRoots, SHARED_STOCK_FRESHNESS } from '@shared/lib/query-keys';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { BeanStockEvent, BeanStockEventInsert, StockSummary } from './api';
import { beanStockEventApi } from './api';
import { USAGE_WINDOW_DAYS } from './lib/outlook';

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

export { recomputeInventoryAlerts };

export const stockEventKeys = {
    byBean: (beanId: string) => [...inventoryQueryRoots.beanStockEvents, beanId] as const,
    summary: (beanId: string) => [...inventoryQueryRoots.beanStockSummary, beanId] as const,
    summariesRoot: inventoryQueryRoots.beanStockSummaries,
    summariesByUser: (userId: string) => [...inventoryQueryRoots.beanStockSummaries, userId] as const,
    usageRoot: inventoryQueryRoots.beanGreenUsage,
    usageByUser: (userId: string) => [...inventoryQueryRoots.beanGreenUsage, userId] as const,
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

/** Green grams roasted per bean over the last 28 days. */
export const useBeanUsage = (userId: string) =>
    useQuery({
        queryKey: stockEventKeys.usageByUser(userId),
        queryFn: () =>
            beanStockEventApi.getUsageByUser(userId, new Date(Date.now() - USAGE_WINDOW_DAYS * 24 * 60 * 60 * 1000)),
        enabled: !!userId,
        ...SHARED_STOCK_FRESHNESS,
        meta: { feature: 'inventory', table: 'bean_stock_events' },
    });

const manualStockMoved = (qc: QueryClient, beanId: string, userId: string | undefined) => {
    void qc.invalidateQueries({ queryKey: stockEventKeys.byBean(beanId) });
    void qc.invalidateQueries({ queryKey: stockEventKeys.summary(beanId) });
    void qc.invalidateQueries({ queryKey: stockEventKeys.summariesRoot });
    void qc.invalidateQueries({ queryKey: stockEventKeys.purchaseCostsRoot });
    if (userId) {
        void qc.invalidateQueries({ queryKey: dashboardKeys.all(userId) });
        recomputeInventoryAlerts(qc, userId);
    }
};

/** Undo of a purchase, adjustment or write-off entered by hand. */
export const useUndoStockEvent = () => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: (event: Pick<BeanStockEvent, 'id' | 'bean_id' | 'user_id'>) =>
            beanStockEventApi.removeManual(event.id),
        meta: { feature: 'inventory', table: 'bean_stock_events' },
        onSettled: (_data, _err, event) => manualStockMoved(qc, event.bean_id, event.user_id),
    });
};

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
        onSettled: (_data, _err, newEvent: BeanStockEventInsert) =>
            manualStockMoved(qc, newEvent.bean_id, newEvent.user_id),
    });
};
