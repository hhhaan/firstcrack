// @vitest-environment jsdom

import { scheduledBatchInvalidationKeys } from '@shared/lib/cache-events';
import { inventoryAlertsApi } from '@shared/lib/inventory-alerts';
import { inventoryQueryRoots, roastedStockKeys } from '@shared/lib/query-keys';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { roastSessionApi } from './api';
import { useDeleteRoastSession, useSetChargeWeight } from './queries';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

vi.mock('./api', () => ({ roastSessionApi: { delete: vi.fn(), setChargeWeight: vi.fn() } }));

const uid = 'user-1';
const stockKeys = [
    inventoryQueryRoots.beanStockSummaries,
    inventoryQueryRoots.beanStockSummary,
    inventoryQueryRoots.beanStockEvents,
    roastedStockKeys.byUser(uid),
];

const mount = async <T,>(use: () => T) => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
    const spy = vi.spyOn(qc, 'invalidateQueries');
    const ref = {} as { current: T };
    function Probe() {
        ref.current = use();
        return null;
    }
    await act(async () => {
        createRoot(document.createElement('div')).render(
            <QueryClientProvider client={qc}>
                <Probe />
            </QueryClientProvider>,
        );
    });
    const keys = () => spy.mock.calls.map((call) => (call[0] as { queryKey?: readonly unknown[] }).queryKey);
    return { ref, keys };
};

afterEach(() => vi.restoreAllMocks());

describe('roast writes that move stock', () => {
    it('delete refreshes both ledgers, the per-bean summary, the schedule, and recomputes alerts once', async () => {
        vi.mocked(roastSessionApi.delete).mockResolvedValue(undefined as never);
        const compute = vi.spyOn(inventoryAlertsApi, 'compute').mockResolvedValue(undefined);
        const { ref, keys } = await mount(() => useDeleteRoastSession(uid));

        await act(async () => {
            await ref.current.mutateAsync('s1');
        });

        for (const key of [...stockKeys, ...scheduledBatchInvalidationKeys()]) expect(keys()).toContainEqual(key);
        expect(compute).toHaveBeenCalledExactlyOnceWith(uid);
    });

    it('a failed charge correction re-reads stock without the alert RPC', async () => {
        vi.mocked(roastSessionApi.setChargeWeight).mockRejectedValue(new Error('rpc down'));
        const compute = vi.spyOn(inventoryAlertsApi, 'compute').mockResolvedValue(undefined);
        const { ref, keys } = await mount(() => useSetChargeWeight(uid));

        await act(async () => {
            await ref.current.mutateAsync({ sessionId: 's1', weightGrams: 1000 }).catch(() => undefined);
        });

        for (const key of stockKeys) expect(keys()).toContainEqual(key);
        expect(compute).not.toHaveBeenCalled();
    });
});
