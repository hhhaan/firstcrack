// @vitest-environment jsdom

import { inventoryAlertApi } from '@entities/inventory-alert/api';
import { inventoryAlertKeys } from '@entities/inventory-alert/queries';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useDashboard } from './useDashboard';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
vi.mock('@entities/inventory-alert/api', () => ({ inventoryAlertApi: { listActive: vi.fn() } }));
vi.mock('@entities/bean', () => ({ beansQuery: () => ({ queryKey: ['beans'], queryFn: async () => [] }) }));
const planMocks = vi.hoisted(() => ({ batches: [] as unknown[], stock: {} as Record<string, unknown> }));
vi.mock('@entities/bean-stock-event', () => ({
    beanStockSummariesQuery: () => ({ queryKey: ['stock'], queryFn: async () => planMocks.stock }),
}));
vi.mock('@entities/plan', () => ({
    batchStatus: vi.fn(),
    planBatchApi: { listForDateRange: async () => planMocks.batches },
}));
vi.mock('@entities/roast', () => ({
    roastSessionApi: { listCompletedDashboard: async () => [], listCompletedWeightsSince: async () => [] },
}));

describe('dashboard inventory query state', () => {
    let qc: QueryClient;
    let root: Root;
    let result: ReturnType<typeof useDashboard>;
    let userId: string;
    function Harness() {
        result = useDashboard(userId);
        return null;
    }
    beforeEach(() => {
        vi.resetAllMocks();
        userId = 'owner';
        planMocks.batches = [];
        planMocks.stock = {};
        qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
        root = createRoot(document.createElement('div'));
    });
    afterEach(() => {
        act(() => root.unmount());
        qc.clear();
    });
    const mount = async () => {
        await act(async () =>
            root.render(
                <QueryClientProvider client={qc}>
                    <Harness />
                </QueryClientProvider>,
            ),
        );
    };
    const settle = async () => {
        await act(async () => {
            await new Promise((resolve) => setTimeout(resolve, 10));
        });
    };

    it('does not report a successful empty inventory before an owner is ready', async () => {
        userId = '';
        await mount();
        expect(result.inventoryAlertsState.loading).toBe(true);
        expect(result.inventoryAlertsState.error).toBe(false);
        expect(inventoryAlertApi.listActive).not.toHaveBeenCalled();
    });

    it('reports inventory failure independently and retries the shared alert query', async () => {
        vi.mocked(inventoryAlertApi.listActive).mockRejectedValueOnce(new Error('Offline')).mockResolvedValue([]);
        await mount();
        await settle();
        expect(result.inventoryAlertsState.error).toBe(true);
        expect(result.loading).toBe(false);
        expect(result.error).toBeNull();
        await act(async () => result.inventoryAlertsState.retry());
        await settle();
        expect(inventoryAlertApi.listActive).toHaveBeenCalledTimes(2);
        expect(inventoryAlertApi.listActive).toHaveBeenLastCalledWith('owner');
        expect(result.inventoryAlertsState.error).toBe(false);
        expect(qc.getQueryData(inventoryAlertKeys.list('owner'))).toEqual([]);
    });

    it('keeps successful cached alerts when a refresh fails', async () => {
        const rows = [
            {
                id: 'alert',
                bean_id: 'bean',
                beans: { name: 'Guji' },
                reason: 'low',
                effective_grams: 2300,
                current_grams: 2300,
                available_grams: 2300,
            },
        ];
        qc.setQueryData(inventoryAlertKeys.list('owner'), rows);
        vi.mocked(inventoryAlertApi.listActive).mockRejectedValue(new Error('Offline'));
        await mount();
        await act(async () => result.inventoryAlertsState.retry());
        await settle();
        expect(result.inventoryAlertsState.error).toBe(true);
        expect(result.inventoryAlerts).toMatchObject([{ name: 'Guji', effectiveGrams: 2300 }]);
        expect(result.inventoryAlertsState.loading).toBe(false);
    });

    describe('recurring stock shortage flag', () => {
        const today = new Date().toLocaleDateString('sv');
        const recurring = {
            recurrence_rule_id: 'r',
            batch_count: 2,
            completed_sessions: 0,
            batch_size_kg: 5,
            scheduled_date: today,
            order_index: 0,
        };

        it('does not flag a recurring blend batch (no bean_id) as short', async () => {
            planMocks.batches = [{ ...recurring, id: 'blend', bean_id: null, blend_id: 'b' }];
            await mount();
            await settle();
            expect(result.upcomingBatches[0].stockShort).toBe(false);
        });

        it('still flags a recurring single-bean batch with insufficient stock', async () => {
            planMocks.batches = [{ ...recurring, id: 'single', bean_id: 'bean', blend_id: null }];
            planMocks.stock = { bean: { effectiveGrams: 1000 } };
            await mount();
            await settle();
            expect(result.upcomingBatches[0].stockShort).toBe(true);
        });
    });
});
