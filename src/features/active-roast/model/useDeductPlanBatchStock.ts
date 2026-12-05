import { beanStockEventApi, recomputeInventoryAlerts } from '@entities/bean-stock-event';
import { useActiveWorkspace } from '@entities/organization';
import { roastedStockKeys } from '@entities/roasted-stock-event';
import { inventoryQueryRoots } from '@shared/lib/query-keys';
import { shrinkFactorForLevel } from '@shared/lib/roastWeight';
import { type QueryClient, useQueryClient } from '@tanstack/react-query';
import { useCallback } from 'react';

export interface DeductPlanBatchStockParams {
    /** plan_batch.id — the server counts the batch's linked sessions under its lock (#891). */
    referenceId: string;
    /** Optional roast level for the roasted estimate; null → DEFAULT_SHRINK_FACTOR */
    roastLevel?: string | null;
}

export type DeductPlanBatchStockDeps = {
    userId: string;
    qc: QueryClient;
    deductRemaining?: typeof beanStockEventApi.deductPlanBatchRemaining;
    recomputeAlerts?: typeof recomputeInventoryAlerts;
};

/**
 * Complete-batch green − and roasted estimate + in one server TX. The remaining-session count is
 * read under the batch lock, so a session saved meanwhile is never deducted twice.
 */
export async function deductPlanBatchStock(
    {
        userId,
        qc,
        deductRemaining = beanStockEventApi.deductPlanBatchRemaining,
        recomputeAlerts = recomputeInventoryAlerts,
    }: DeductPlanBatchStockDeps,
    { referenceId, roastLevel }: DeductPlanBatchStockParams,
): Promise<void> {
    await deductRemaining(referenceId, shrinkFactorForLevel(roastLevel ?? null));

    // The server picks the beans (blend split included), so refresh every green key.
    void qc.invalidateQueries({ queryKey: inventoryQueryRoots.beanStockSummaries });
    void qc.invalidateQueries({ queryKey: inventoryQueryRoots.beanStockSummary });
    void qc.invalidateQueries({ queryKey: inventoryQueryRoots.beanStockEvents });
    void qc.invalidateQueries({ queryKey: roastedStockKeys.byUser(userId) });
    recomputeAlerts(qc, userId);
}

export const useDeductPlanBatchStock = () => {
    const qc = useQueryClient();
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();

    return useCallback(
        async (params: DeductPlanBatchStockParams) => {
            // Never skip silently — a caller may treat the resolved promise as "stock deducted".
            if (!isWorkspaceReady || !workspaceOwnerId) {
                throw new Error('Workspace is still loading');
            }
            await deductPlanBatchStock({ userId: workspaceOwnerId, qc }, params);
        },
        [workspaceOwnerId, isWorkspaceReady, qc],
    );
};
