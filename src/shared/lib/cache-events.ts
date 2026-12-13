/**
 * One function per domain event that makes cached reads stale.
 * staleTime is Infinity, so a write names the event here and never spells its own key list:
 * a new screen that reads the data is added in one place.
 * Lives in shared because entities cannot import each other.
 */
import type { InvalidateQueryFilters, QueryClient } from '@tanstack/react-query';
import { inventoryAlertsApi } from './inventory-alerts';
import { logger } from './logger';
import {
    inventoryQueryRoots,
    orderKeys,
    planQueryRoots,
    productStockKeys,
    roastedStockKeys,
    roastSessionQueryRoot,
} from './query-keys';

type Refetch = Pick<InvalidateQueryFilters, 'refetchType'>;

/** Owners with a recompute in flight → whether another change arrived meanwhile. */
const alertRecomputes = new Map<string, boolean>();

/**
 * Recompute alerts after a stock change without blocking it: the stock write already committed,
 * so an alert RPC failure is reported here (outside the React Query caches) and never surfaces as a failed write.
 * Changes that arrive during a run (a batch delete) share one follow-up run.
 */
export const recomputeInventoryAlerts = (qc: QueryClient, workspaceOwnerId: string): void => {
    if (alertRecomputes.has(workspaceOwnerId)) {
        alertRecomputes.set(workspaceOwnerId, true);
        return;
    }
    alertRecomputes.set(workspaceOwnerId, false);
    void inventoryAlertsApi
        .compute(workspaceOwnerId)
        .catch((error: unknown) => {
            logger.capture(error, { feature: 'inventory', rpc: 'compute_inventory_alerts' });
        })
        .finally(() => {
            const again = alertRecomputes.get(workspaceOwnerId);
            alertRecomputes.delete(workspaceOwnerId);
            void qc.invalidateQueries({ queryKey: inventoryQueryRoots.inventoryAlerts });
            void qc.invalidateQueries({ queryKey: orderKeys.requirements(workspaceOwnerId) });
            if (again) recomputeInventoryAlerts(qc, workspaceOwnerId);
        });
};

/** Keys invalidated after plan batch mutations (staleTime Infinity → must not omit). */
export const scheduledBatchInvalidationKeys = () =>
    [
        planQueryRoots.dayBatches,
        planQueryRoots.rangeBatches,
        planQueryRoots.weekSummary,
        planQueryRoots.monthSummary,
        inventoryQueryRoots.beanStockSummaries,
        inventoryQueryRoots.beanStockSummary,
    ] as const;

/** A plan batch or its progress changed. */
export const invalidateScheduledBatchQueries = (qc: QueryClient) => {
    for (const queryKey of scheduledBatchInvalidationKeys()) {
        void qc.invalidateQueries({ queryKey });
    }
};

/** Both stock ledgers a roast writes: green summaries (list and per bean), green events, roasted stock. */
export const invalidateRoastStock = async (qc: QueryClient, userId: string, refetch?: Refetch): Promise<void> => {
    await Promise.all(
        [
            inventoryQueryRoots.beanStockSummaries,
            inventoryQueryRoots.beanStockSummary,
            inventoryQueryRoots.beanStockEvents,
            roastedStockKeys.byUser(userId),
        ].map((queryKey) => qc.invalidateQueries({ queryKey, ...refetch })),
    );
};

/** A roast was saved, deleted or had its charge corrected: stock moved, so alerts are recomputed too. */
export const roastStockMoved = (qc: QueryClient, userId: string, refetch?: Refetch): Promise<void> => {
    const invalidated = invalidateRoastStock(qc, userId, refetch);
    recomputeInventoryAlerts(qc, userId);
    return invalidated;
};

/**
 * Roasted stock moved without touching green stock (output correction, level change, blending,
 * manual adjustment). Roasting requirements net demand against it, so they go stale too.
 */
export const roastedStockMoved = async (qc: QueryClient, userId: string): Promise<void> => {
    await Promise.all([
        // Prefix match: also drops the roasted event list nested under it.
        qc.invalidateQueries({ queryKey: roastedStockKeys.byUser(userId) }),
        qc.invalidateQueries({ queryKey: orderKeys.requirements(userId) }),
    ]);
};

/** Product stock moved outside an order (manual adjustment). */
export const productStockMoved = async (qc: QueryClient, userId: string): Promise<void> => {
    await Promise.all([
        // Prefix match: also drops the per-product event lists nested under it.
        qc.invalidateQueries({ queryKey: productStockKeys.byUser(userId) }),
        qc.invalidateQueries({ queryKey: orderKeys.requirements(userId) }),
    ]);
};

/** Roasted stock was packaged into product units: both ledgers moved. */
export const productPackaged = async (qc: QueryClient, userId: string): Promise<void> => {
    await Promise.all([roastedStockMoved(qc, userId), productStockMoved(qc, userId)]);
};

/** An order was created, edited or cancelled without moving product stock. */
export const orderChanged = async (qc: QueryClient, userId: string): Promise<void> => {
    await Promise.all([
        qc.invalidateQueries({ queryKey: orderKeys.all(userId) }),
        qc.invalidateQueries({ queryKey: orderKeys.requirements(userId) }),
    ]);
};

/** An order change that also moved product stock (fulfil, cancel after fulfil, channel sync). */
export const orderStockMoved = async (qc: QueryClient, userId: string): Promise<void> => {
    await Promise.all([orderChanged(qc, userId), qc.invalidateQueries({ queryKey: productStockKeys.byUser(userId) })]);
};

/** A green bean or blend was edited: saved roasts carry its name and origin through a join. */
export const catalogChanged = (qc: QueryClient, userId: string): Promise<void> =>
    qc.invalidateQueries({ queryKey: roastSessionQueryRoot(userId) });
