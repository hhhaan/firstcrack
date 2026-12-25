import { catalogChanged, recomputeInventoryAlerts } from '@shared/lib/cache-events';
import { beanQueryRoots, blendQueryRoots, inventoryQueryRoots, orderKeys } from '@shared/lib/query-keys';
import { type QueryClient, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { type BlendComponentInput, type BlendFields, blendApi } from './api';

export const blendKeys = {
    all: (userId: string) => [...blendQueryRoots.all, userId] as const,
    usingBean: (beanId: string) => [...blendQueryRoots.all, 'using-bean', beanId] as const,
};

/**
 * A blend's composition splits product requirements and planned-batch reservations across beans,
 * so changing, deleting or restoring it makes requirements, bean stock summaries and alerts stale.
 */
const compositionChanged = (qc: QueryClient, userId: string) => {
    void qc.invalidateQueries({ queryKey: orderKeys.requirements(userId) });
    void qc.invalidateQueries({ queryKey: inventoryQueryRoots.beanStockSummaries });
    void qc.invalidateQueries({ queryKey: inventoryQueryRoots.beanStockSummary });
    recomputeInventoryAlerts(qc, userId);
};

export const useBlends = (userId: string, options?: { enabled?: boolean }) =>
    useQuery({
        queryKey: blendKeys.all(userId),
        queryFn: () => blendApi.list(userId),
        enabled: !!userId && (options?.enabled ?? true),
    });

/** Read fresh from the server each time it is enabled: it gates a destructive bean delete. */
export const useBlendNamesUsingBean = (beanId: string, options: { enabled: boolean }) =>
    useQuery({
        queryKey: blendKeys.usingBean(beanId),
        queryFn: () => blendApi.listNamesUsingBean(beanId),
        enabled: !!beanId && options.enabled,
        staleTime: 0,
        gcTime: 0,
    });

export const useCreateBlend = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({ fields, components }: { fields: BlendFields; components: BlendComponentInput[] }) =>
            blendApi.create(userId, fields, components),
        meta: { feature: 'blend', rpc: 'save_blend' },
        // Awaited: whoever saved it selects the new blend next, so it has to be in the list by then.
        onSuccess: () => qc.invalidateQueries({ queryKey: blendKeys.all(userId) }),
    });
};

export const useUpdateBlend = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: ({
            id,
            fields,
            components,
        }: {
            id: string;
            fields: BlendFields;
            components: BlendComponentInput[];
        }) => blendApi.update(id, userId, fields, components),
        meta: { feature: 'blend', rpc: 'save_blend' },
        onSuccess: () => {
            void qc.invalidateQueries({ queryKey: blendKeys.all(userId) });
            void catalogChanged(qc, userId);
            compositionChanged(qc, userId);
        },
    });
};

export const useDeleteBlend = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: blendApi.delete,
        meta: { feature: 'blend', rpc: 'remove_blend' },
        onSuccess: () => {
            void qc.invalidateQueries({ queryKey: blendKeys.all(userId) });
            compositionChanged(qc, userId);
        },
    });
};

export const useRestoreBlend = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: blendApi.restore,
        meta: { feature: 'blend', rpc: 'restore_blend' },
        onSuccess: () => {
            void qc.invalidateQueries({ queryKey: blendKeys.all(userId) });
            // restore_blend may have restored component beans too.
            void qc.invalidateQueries({ queryKey: [...beanQueryRoots.all, userId] });
            compositionChanged(qc, userId);
        },
    });
};
