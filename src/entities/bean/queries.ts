import { catalogChanged } from '@shared/lib/cache-events';
import { beanQueryRoots, inventoryQueryRoots } from '@shared/lib/query-keys';
import type { Bean } from '@shared/types/database.types';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { beanApi } from './api';

/** Swap the optimistic row for the server row, keeping its place in the list. */
export const replaceOptimisticBean = (list: Bean[], real: Bean, tempId?: string): Bean[] => {
    const drop = (bean: Bean) => bean.id === tempId;
    const out: Bean[] = [];
    let placed = false;
    for (const bean of list) {
        if (bean.id === real.id) continue;
        if (drop(bean)) {
            if (!placed) {
                out.push(real);
                placed = true;
            }
            continue;
        }
        out.push(bean);
    }
    return placed ? out : [real, ...out];
};

/**
 * Undo one row from its snapshot; other rows may hold changes that committed meanwhile.
 * A row gone from the list was hard-deleted by a request that succeeded, so it stays gone.
 */
const restoreBean = (list: Bean[], prev: Bean[] | undefined, id: string): Bean[] => {
    const before = prev?.find((b) => b.id === id);
    return before ? list.map((b) => (b.id === id ? before : b)) : list;
};

export const beanKeys = {
    all: (userId: string) => [...beanQueryRoots.all, userId] as const,
};

/** Same read as `useBeans`, for a caller that sets its own staleTime on the shared cache. */
export const beansQuery = (userId: string) => ({
    queryKey: beanKeys.all(userId),
    queryFn: () => beanApi.list(userId),
});

export const useBeans = (userId: string, options?: { enabled?: boolean }) =>
    useQuery({
        ...beansQuery(userId),
        enabled: !!userId && (options?.enabled ?? true),
    });

export const useCreateBean = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: beanApi.create,
        meta: { feature: 'beans', table: 'beans' },
        onMutate: async (newBean) => {
            await qc.cancelQueries({ queryKey: beanKeys.all(userId) });
            const tempId = `opt_${crypto.randomUUID()}`;
            // tempId goes last: a client-chosen `newBean.id` is not saved yet and must stay optimistic.
            const optimistic = {
                created_at: new Date().toISOString(),
                updated_at: new Date().toISOString(),
                ...newBean,
                id: tempId,
            } as Bean;
            qc.setQueryData<Bean[]>(beanKeys.all(userId), (old = []) => [optimistic, ...old]);
            return { tempId };
        },
        onError: (_err, _vars, ctx) => {
            qc.setQueryData<Bean[]>(beanKeys.all(userId), (old) => old?.filter((b) => b.id !== ctx?.tempId));
        },
        onSuccess: (realBean, _vars, ctx) => {
            const tempId = ctx?.tempId;
            qc.setQueryData<Bean[]>(beanKeys.all(userId), (old = []) => replaceOptimisticBean(old, realBean, tempId));
        },
    });
};

export const useUpdateBean = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: beanApi.update,
        meta: { feature: 'beans', table: 'beans' },
        onMutate: async ({ id, ...patch }) => {
            await qc.cancelQueries({ queryKey: beanKeys.all(userId) });
            const prevList = qc.getQueryData<Bean[]>(beanKeys.all(userId));
            qc.setQueryData<Bean[]>(beanKeys.all(userId), (old = []) =>
                old.map((b) => (b.id === id ? { ...b, ...patch } : b)),
            );
            return { prevList };
        },
        onError: (_err, { id }, ctx) => {
            qc.setQueryData<Bean[]>(beanKeys.all(userId), (old) => old && restoreBean(old, ctx?.prevList, id));
        },
        onSuccess: (updated) => {
            qc.setQueryData<Bean[]>(beanKeys.all(userId), (old = []) =>
                old.map((b) => (b.id === updated.id ? updated : b)),
            );
            void catalogChanged(qc, userId);
        },
    });
};

export const useDeleteBean = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: beanApi.delete,
        meta: { feature: 'beans', rpc: 'remove_bean' },
        // The outcome is unknown until the server answers, so hide the bean as archived first.
        // An archived row stays cached: past roasts and ledgers still look its name up.
        onMutate: async (id) => {
            await qc.cancelQueries({ queryKey: beanKeys.all(userId) });
            const prev = qc.getQueryData<Bean[]>(beanKeys.all(userId));
            const archivedAt = new Date().toISOString();
            qc.setQueryData<Bean[]>(beanKeys.all(userId), (old = []) =>
                old.map((b) => (b.id === id ? { ...b, archived_at: archivedAt } : b)),
            );
            return { prev };
        },
        onError: (_err, id, ctx) => {
            qc.setQueryData<Bean[]>(beanKeys.all(userId), (old) => old && restoreBean(old, ctx?.prev, id));
        },
        onSuccess: (outcome, id) => {
            if (outcome === 'archived') return;
            qc.setQueryData<Bean[]>(beanKeys.all(userId), (old = []) => old.filter((b) => b.id !== id));
            qc.removeQueries({ queryKey: [...inventoryQueryRoots.beanStockEvents, id] });
            qc.removeQueries({ queryKey: [...inventoryQueryRoots.beanStockSummary, id] });
        },
    });
};
