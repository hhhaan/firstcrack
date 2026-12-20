import { orderApi } from '@entities/order';
import { useActiveWorkspace } from '@entities/organization';
import { orderStockMoved } from '@shared/lib/cache-events';
import { useMutation, useQueryClient } from '@tanstack/react-query';

type Action = 'cancel' | 'fulfill';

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
        onSuccess: (ownerId) => void orderStockMoved(qc, ownerId),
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
            if (action === 'fulfill') {
                // One RPC per 500 orders instead of one per order: each order still commits on its own.
                const failed = (await orderApi.fulfillMany(orderIds)).find((r) => !r.ok);
                if (failed) throw new Error(failed.error ?? 'fulfill_failed');
                return;
            }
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
            if (workspaceOwnerId) void orderStockMoved(qc, workspaceOwnerId);
        },
    });
};

/** Cancel via atomic `cancel_order` RPC (restore stock if fulfilled + status cancelled). */
export const useCancelOrder = () => useOrderStatusMutation('cancel');

/** Fulfill via atomic `fulfill_order` RPC (deduct stock + stamp fulfilled_at). */
export const useFulfillOrder = () => useOrderStatusMutation('fulfill');

export const useBulkCancelOrders = () => useBulkOrderStatusMutation('cancel');

export const useBulkFulfillOrders = () => useBulkOrderStatusMutation('fulfill');
