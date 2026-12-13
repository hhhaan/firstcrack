// @vitest-environment jsdom
import { inventoryAlertsApi } from '@shared/lib/inventory-alerts';
import { logger } from '@shared/lib/logger';
import { inventoryQueryRoots } from '@shared/lib/query-keys';
import { MutationCache, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { beanStockEventApi, type StockSummary } from './api';
import { stockEventKeys, useInsertStockEvent } from './queries';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const BEAN = '11111111-1111-4111-8111-111111111111';
const summary: StockSummary = { currentGrams: 1000, availableGrams: 1000, reservedGrams: 0, effectiveGrams: 1000 };

describe('useInsertStockEvent', () => {
    afterEach(() => vi.restoreAllMocks());

    it('resolves a committed insert when the alert recompute fails, keeping the optimistic stock', async () => {
        vi.spyOn(beanStockEventApi, 'insert').mockResolvedValue({} as never);
        vi.spyOn(beanStockEventApi, 'getStockSummary').mockImplementation(() => new Promise(() => {}));
        vi.spyOn(inventoryAlertsApi, 'compute').mockRejectedValue(new Error('alerts rpc down'));
        const capture = vi.spyOn(logger, 'capture').mockImplementation(() => {});
        const mutationError = vi.fn();
        const qc = new QueryClient({
            mutationCache: new MutationCache({ onError: mutationError }),
            defaultOptions: { queries: { retry: false } },
        });
        qc.setQueryData(stockEventKeys.summary(BEAN), summary);
        const invalidate = vi.spyOn(qc, 'invalidateQueries');

        let mutation: ReturnType<typeof useInsertStockEvent> | null = null;
        function Probe() {
            mutation = useInsertStockEvent();
            return null;
        }
        const root = createRoot(document.createElement('div'));
        await act(async () => {
            root.render(
                <QueryClientProvider client={qc}>
                    <Probe />
                </QueryClientProvider>,
            );
        });

        await act(async () => {
            await expect(
                mutation?.mutateAsync({
                    user_id: 'owner',
                    bean_id: BEAN,
                    delta_grams: 500,
                    event_type: 'purchase',
                    reference_id: 'ref-1',
                }),
            ).resolves.toBeDefined();
        });

        await vi.waitFor(() =>
            expect(invalidate).toHaveBeenCalledWith({ queryKey: inventoryQueryRoots.inventoryAlerts }),
        );
        expect(mutationError).not.toHaveBeenCalled();
        expect(qc.getQueryData<StockSummary>(stockEventKeys.summary(BEAN))?.currentGrams).toBe(1500);
        expect(capture).toHaveBeenCalledExactlyOnceWith(expect.any(Error), {
            feature: 'inventory',
            rpc: 'compute_inventory_alerts',
        });
        act(() => root.unmount());
    });
});
