import { orderApi } from '@entities/order';
import { useActiveWorkspace } from '@entities/organization';
import { productStockKeys } from '@entities/product-stock-event';
import { orderKeys } from '@shared/lib/query-keys';
import { type QueryClient, useMutation, useQueryClient } from '@tanstack/react-query';

type Action = 'cancel' | 'fulfill';

const invalidateAfterStatusChange = (qc: QueryClient, ownerId: string) => {
    void qc.invalidateQueries({ queryKey: orderKeys.all(ownerId) });
    void qc.invalidateQueries({ queryKey: orderKeys.requirements(ownerId) });
    void qc.invalidateQueries({ queryKey: productStockKeys.byUser(ownerId) });
};

const useOrderStatusMutation = (action: Action) => {
    const qc = useQueryClient();
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();

    return useMutation({
        meta: { feature: 'orders', rpc: `${action}_order` },
        mutationFn: async (orderId: string) => {
            if (!isWorkspaceReady || !workspaceOwnerId) throw new Error('Workspace is still loading');
            await orderApi[action](orderId);
            return workspaceOwnerId;
        },
        onSuccess: (ownerId) => invalidateAfterStatusChange(qc, ownerId),
    });
};

/**
 * Runs the same RPC over several orders, one at a time, then refreshes once.
 * One failed order does not stop the rest; the first error is rethrown so the global toast shows it.
 */
const useBulkOrderStatusMutation = (action: Action) => {
    const qc = useQueryClient();
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();

    return useMutation({
        meta: { feature: 'orders', rpc: `${action}_order` },
        mutationFn: async (orderIds: string[]) => {
            if (!isWorkspaceReady || !workspaceOwnerId) throw new Error('Workspace is still loading');
            let firstError: unknown = null;
            for (const id of orderIds) {
                try {
                    await orderApi[action](id);
                } catch (error) {
                    firstError ??= error;
                }
            }
            if (firstError) throw firstError;
        },
        // Settled, not success: orders before a failure did change.
        onSettled: () => {
            if (workspaceOwnerId) invalidateAfterStatusChange(qc, workspaceOwnerId);
        },
    });
};

/** Cancel via atomic `cancel_order` RPC (restore stock if fulfilled + status cancelled). */
export const useCancelOrder = () => useOrderStatusMutation('cancel');

/** Fulfill via atomic `fulfill_order` RPC (deduct stock + stamp fulfilled_at). */
export const useFulfillOrder = () => useOrderStatusMutation('fulfill');

export const useBulkCancelOrders = () => useBulkOrderStatusMutation('cancel');

export const useBulkFulfillOrders = () => useBulkOrderStatusMutation('fulfill');
