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
    batchWorkStatesRoot,
    inventoryQueryRoots,
    orderKeys,
    orderProductionTraceRoot,
    planQueryRoots,
    productStockKeys,
    roastedStockKeys,
    roastingRequirementsRoot,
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
        // Requirements subtract the open slots of order batches (create_order_production_plan).
        roastingRequirementsRoot,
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
 * Weighed output or roast level changed a roast's inbound (roasted stock only, green untouched):
 * roasted stock, the roasting requirements it covers and the alerts follow.
 */
export const roastedOutputChanged = async (qc: QueryClient, userId: string): Promise<void> => {
    recomputeInventoryAlerts(qc, userId);
    await Promise.all(
        [roastedStockKeys.byUser(userId), orderKeys.requirements(userId)].map((queryKey) =>
            qc.invalidateQueries({ queryKey }),
        ),
    );
};

/** Goods were packed or failed inspection: both stocks, the need they cover and the alerts follow. */
export const packagingChanged = async (qc: QueryClient, userId: string): Promise<void> => {
    await Promise.all([
        roastedOutputChanged(qc, userId),
        qc.invalidateQueries({ queryKey: productStockKeys.byUser(userId) }),
    ]);
};

/** An order was created, edited or cancelled without moving product stock. */
export const orderChanged = async (qc: QueryClient, userId: string): Promise<void> => {
    await Promise.all([
        qc.invalidateQueries({ queryKey: orderKeys.all(userId) }),
        qc.invalidateQueries({ queryKey: orderKeys.requirements(userId) }),
        // Work orders and traces show each linked order's status.
        qc.invalidateQueries({ queryKey: orderProductionTraceRoot }),
    ]);
};

/**
 * A work order state was saved. Saving on a recurrence occurrence materializes it, which swaps the
 * virtual id for a real row on every schedule read.
 */
export const batchWorkStateChanged = async (qc: QueryClient, materialized: boolean): Promise<void> => {
    await Promise.all([
        qc.invalidateQueries({ queryKey: batchWorkStatesRoot }),
        ...(materialized ? scheduledBatchInvalidationKeys().map((queryKey) => qc.invalidateQueries({ queryKey })) : []),
    ]);
};

/** Order batches were planned: schedule reads, requirements and order traces change together. */
export const productionPlanChanged = async (qc: QueryClient, userId: string): Promise<void> => {
    invalidateScheduledBatchQueries(qc);
    await Promise.all([
        qc.invalidateQueries({ queryKey: [...planQueryRoots.day, userId] }),
        qc.invalidateQueries({ queryKey: orderKeys.requirements(userId) }),
        qc.invalidateQueries({ queryKey: orderProductionTraceRoot }),
    ]);
};

/** An order change that also moved product stock (fulfil, cancel after fulfil, channel sync). */
export const orderStockMoved = async (qc: QueryClient, userId: string): Promise<void> => {
    await Promise.all([orderChanged(qc, userId), qc.invalidateQueries({ queryKey: productStockKeys.byUser(userId) })]);
};

/** A green bean or blend was edited: saved roasts carry its name and origin through a join. */
export const catalogChanged = (qc: QueryClient, userId: string): Promise<void> =>
    qc.invalidateQueries({ queryKey: roastSessionQueryRoot(userId) });
