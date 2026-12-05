import { roastedStockKeys } from '@entities/roasted-stock-event';
import { inventoryQueryRoots } from '@shared/lib/query-keys';
import { DEFAULT_SHRINK_FACTOR, shrinkFactorForLevel } from '@shared/lib/roastWeight';
import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { deductPlanBatchStock } from './useDeductPlanBatchStock';

describe('deductPlanBatchStock', () => {
    let qc: QueryClient;
    const deductRemaining = vi.fn();
    const recomputeAlerts = vi.fn();

    beforeEach(() => {
        deductRemaining.mockReset().mockResolvedValue(5000);
        recomputeAlerts.mockReset();
        qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    });

    it('sends the batch id and the shrink factor; the server picks grams and beans', async () => {
        await deductPlanBatchStock({ userId: 'u1', qc, deductRemaining, recomputeAlerts }, { referenceId: 'pb-1' });
        expect(deductRemaining).toHaveBeenCalledExactlyOnceWith('pb-1', DEFAULT_SHRINK_FACTOR);

        await deductPlanBatchStock(
            { userId: 'u1', qc, deductRemaining, recomputeAlerts },
            { referenceId: 'pb-2', roastLevel: 'Light' },
        );
        expect(deductRemaining).toHaveBeenLastCalledWith('pb-2', shrinkFactorForLevel('Light'));
    });

    it('refreshes green + roasted caches and alerts after commit, nothing when it fails', async () => {
        const invalidate = vi.spyOn(qc, 'invalidateQueries');
        await deductPlanBatchStock({ userId: 'u1', qc, deductRemaining, recomputeAlerts }, { referenceId: 'pb-1' });

        const keys = invalidate.mock.calls.map((c) => (c[0] as { queryKey?: readonly unknown[] }).queryKey);
        expect(keys).toContainEqual(inventoryQueryRoots.beanStockSummaries);
        expect(keys).toContainEqual(roastedStockKeys.byUser('u1'));
        expect(recomputeAlerts).toHaveBeenCalledExactlyOnceWith(qc, 'u1');

        invalidate.mockClear();
        recomputeAlerts.mockClear();
        deductRemaining.mockRejectedValueOnce({ message: 'roast_already_deducted', code: '23505' });
        await expect(
            deductPlanBatchStock({ userId: 'u1', qc, deductRemaining, recomputeAlerts }, { referenceId: 'pb-1' }),
        ).rejects.toMatchObject({ message: 'roast_already_deducted' });
        expect(invalidate).not.toHaveBeenCalled();
        expect(recomputeAlerts).not.toHaveBeenCalled();
    });
});
