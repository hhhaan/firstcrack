import { QueryClient } from '@tanstack/react-query';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    catalogChanged,
    invalidateRoastStock,
    orderChanged,
    orderStockMoved,
    recomputeInventoryAlerts,
    roastedOutputChanged,
    roastStockMoved,
} from './cache-events';
import { inventoryAlertsApi } from './inventory-alerts';
import {
    inventoryQueryRoots,
    orderKeys,
    orderProductionTraceRoot,
    productStockKeys,
    roastedStockKeys,
} from './query-keys';

const uid = 'user-1';

const spied = () => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    const spy = vi.spyOn(qc, 'invalidateQueries');
    const keys = () => spy.mock.calls.map((call) => (call[0] as { queryKey?: readonly unknown[] }).queryKey);
    return { qc, spy, keys };
};

afterEach(() => vi.restoreAllMocks());

describe('cache events', () => {
    it('roast stock covers the per-bean summary root, which is not nested under the list root', async () => {
        const { qc, spy, keys } = spied();

        await invalidateRoastStock(qc, uid, { refetchType: 'all' });

        expect(keys()).toEqual([
            inventoryQueryRoots.beanStockSummaries,
            inventoryQueryRoots.beanStockSummary,
            inventoryQueryRoots.beanStockEvents,
            roastedStockKeys.byUser(uid),
        ]);
        expect(spy.mock.calls.every((call) => (call[0] as { refetchType?: string }).refetchType === 'all')).toBe(true);
    });

    it('roastStockMoved also recomputes alerts, then marks alerts and requirements stale', async () => {
        const { qc, keys } = spied();
        const compute = vi.spyOn(inventoryAlertsApi, 'compute').mockResolvedValue(undefined);

        await roastStockMoved(qc, uid);

        expect(compute).toHaveBeenCalledExactlyOnceWith(uid);
        await vi.waitFor(() => expect(keys()).toContainEqual(orderKeys.requirements(uid)));
        expect(keys()).toContainEqual(inventoryQueryRoots.inventoryAlerts);
    });

    it('weighed output refreshes roasted stock and the requirements it covers, never green stock', async () => {
        const { qc, keys } = spied();
        const compute = vi.spyOn(inventoryAlertsApi, 'compute').mockResolvedValue(undefined);

        await roastedOutputChanged(qc, uid);

        expect(compute).toHaveBeenCalledExactlyOnceWith(uid);
        expect(keys()).toContainEqual(roastedStockKeys.byUser(uid));
        expect(keys()).toContainEqual(orderKeys.requirements(uid));
        expect(keys()).not.toContainEqual(inventoryQueryRoots.beanStockSummaries);
    });

    it('stock changes during a recompute share one follow-up run', async () => {
        const { qc } = spied();
        let finish: () => void = () => undefined;
        const compute = vi
            .spyOn(inventoryAlertsApi, 'compute')
            .mockImplementationOnce(() => new Promise<void>((resolve) => (finish = resolve)))
            .mockResolvedValue(undefined);

        for (let i = 0; i < 5; i++) recomputeInventoryAlerts(qc, uid);
        expect(compute).toHaveBeenCalledTimes(1);

        finish();
        await vi.waitFor(() => expect(compute).toHaveBeenCalledTimes(2));
        await Promise.resolve();
        expect(compute).toHaveBeenCalledTimes(2);
    });

    it('order events: a plain change skips product stock, a stock move adds it', async () => {
        const plain = spied();
        await orderChanged(plain.qc, uid);
        expect(plain.keys()).toEqual([orderKeys.all(uid), orderKeys.requirements(uid), orderProductionTraceRoot]);

        const moved = spied();
        await orderStockMoved(moved.qc, uid);
        expect(moved.keys()).toEqual([
            orderKeys.all(uid),
            orderKeys.requirements(uid),
            orderProductionTraceRoot,
            productStockKeys.byUser(uid),
        ]);
    });

    it('a catalog edit marks every roast-session read of that owner', async () => {
        const { qc, keys } = spied();
        await catalogChanged(qc, uid);
        expect(keys()).toEqual([['roast_sessions', uid]]);
    });
});
