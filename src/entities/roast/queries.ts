import { invalidateRoastStock, invalidateScheduledBatchQueries, roastStockMoved } from '@shared/lib/cache-events';
import { mapServerBatchGateError } from '@shared/lib/features';
import {
    beanQueryRoots,
    blendQueryRoots,
    dashboardKeys,
    roastedStockKeys,
    roastProfileQueryRoots,
    roastSessionStockKeys,
} from '@shared/lib/query-keys';
import { shouldPrefetchNextPage } from '@shared/lib/shouldPrefetchNextPage';
import type { Bean, RoastSession, RoastSessionWithRelations } from '@shared/types/database.types';
import {
    type InvalidateOptions,
    type QueryClient,
    useInfiniteQuery,
    useMutation,
    useQuery,
    useQueryClient,
} from '@tanstack/react-query';
import { useCallback } from 'react';
import { roastSessionApi } from './api';
import {
    beginOptimisticRoastSessionDelete,
    beginOptimisticRoastSessionEdit,
    finishOptimisticRoastSessionEdit,
    patchOptimisticRoastSessionBaseline,
    revertOptimisticRoastSessionEdit,
} from './historyOptimistic';
import { roastSessionKeys } from './keys';

export { roastSessionKeys };

/**
 * Shared after create/update/delete/setOutput and, through record edit, after a saved-record patch.
 * Active Roast save calls this too (`refreshCachesAfterRoastSave`).
 * Nested keys under `all(userId)` mean one prefix invalidation covers lists, pages, counts, filterMeta, detail.
 * Bean history and consistency are profile-id suffixes of shared roots, so one prefix drops every profile
 * (a profile link change must not leave the previous profile stale).
 * Default refetch: observed reads refetch now. Unobserved ones keep the invalidated mark and refetch
 * on their next mount — session cache writes preserve that mark (`historyOptimistic.ts`).
 */
export const invalidateRoastSessionQueries = async (
    qc: QueryClient,
    userId: string,
    options?: Pick<InvalidateOptions, 'throwOnError'>,
) => {
    const roots = [
        roastSessionKeys.all(userId),
        [...roastProfileQueryRoots.profiles, userId],
        dashboardKeys.all(userId),
        roastProfileQueryRoots.beanHistory,
        roastProfileQueryRoots.consistency,
    ];
    if (!options?.throwOnError) {
        await Promise.all(roots.map((queryKey) => qc.invalidateQueries({ queryKey })));
        return;
    }
    // Root-level refetch rejects early; durable save must wait for every observed query.
    const results = await Promise.allSettled(
        roots.flatMap((queryKey) =>
            qc
                .getQueryCache()
                .findAll({ queryKey })
                .map((query) => qc.invalidateQueries({ queryKey: query.queryKey, exact: true }, options)),
        ),
    );
    const failed = results.find((result) => result.status === 'rejected');
    if (failed?.status === 'rejected') throw failed.reason;
};

/** Alias used by Active Roast save — same helper as update/delete/setOutput. */
export const invalidateAfterCreateRoastSession = invalidateRoastSessionQueries;

/** Manual refresh: pulls records saved on another device (no realtime, staleTime Infinity). */
export const useRefreshRoastSessions = (userId: string) => {
    const qc = useQueryClient();
    return useCallback(() => invalidateRoastSessionQueries(qc, userId), [qc, userId]);
};

/** Bean join re-read from the bean cache so a relinked roast shows the new green bean before the refetch. */
const beanRelation = (qc: QueryClient, userId: string, beanId: string | null): RoastSessionWithRelations['beans'] => {
    if (!beanId) return null;
    const found = qc.getQueryData<Bean[]>([...beanQueryRoots.all, userId])?.find((bean) => bean.id === beanId);
    if (!found) return null;
    const { name, origin, region, variety, process, farm } = found;
    return { name, origin, region, variety, process, farm };
};

/** Patch tsv paths into session caches under `all(userId)` — never the raw `['roast_sessions']` prefix. */
export const patchRoastSessionTsvPaths = (
    qc: QueryClient,
    userId: string,
    roastSessionId: string,
    key: string | null,
    bbpKey: string | null,
) => {
    const patch = (row: RoastSessionWithRelations) =>
        row.id === roastSessionId
            ? { ...row, tsv_path: key ?? row.tsv_path, bbp_tsv_path: bbpKey ?? row.bbp_tsv_path }
            : row;

    patchOptimisticRoastSessionBaseline(qc, userId, patch);
    void qc.invalidateQueries({ queryKey: roastSessionKeys.detail(userId, roastSessionId) });
};

export const useRoastSessions = (userId: string, status?: RoastSession['status'], options?: { enabled?: boolean }) =>
    useQuery({
        queryKey: status ? roastSessionKeys.byStatus(userId, status) : roastSessionKeys.all(userId),
        queryFn: () => roastSessionApi.list(userId, status),
        enabled: !!userId && (options?.enabled ?? true),
    });

export const useRoastSessionFilterMeta = (userId: string) =>
    useQuery({
        queryKey: roastSessionKeys.filterMeta(userId),
        queryFn: () => roastSessionApi.listFilterMeta(userId),
        enabled: !!userId,
    });

/** Webviews can report no zone, or `Etc/Unknown`, which Postgres rejects. */
const localTimeZone = () => {
    const { timeZone } = Intl.DateTimeFormat().resolvedOptions();
    return timeZone && timeZone !== 'Etc/Unknown' ? timeZone : 'UTC';
};

/** Lifetime totals per local day. Asked again on every opening, so teammates' roasts count too. */
export const useRoastTimeDays = (userId: string) => {
    const timeZone = localTimeZone();
    return useQuery({
        queryKey: roastSessionKeys.timeDays(userId, timeZone),
        queryFn: () => roastSessionApi.timeDays(userId, timeZone),
        enabled: !!userId,
        refetchOnMount: 'always',
        meta: { feature: 'roast-time-stats', rpc: 'get_roast_time_days' },
    });
};

export const useRoastSessionOptions = (userId: string) =>
    useQuery({
        queryKey: roastSessionKeys.options(userId),
        queryFn: () => roastSessionApi.listOptions(userId),
        enabled: !!userId,
    });

/** Refetches with the roast-session root, so a save moves it to the batch just saved. */
export const useLatestCompletedRoast = (userId: string, machineId: string | null) =>
    useQuery({
        queryKey: roastSessionKeys.latestCompleted(userId, machineId),
        queryFn: () => roastSessionApi.latestCompleted(userId, machineId),
        enabled: !!userId,
    });

export const useRoastSession = (userId: string, id: string) =>
    useQuery({
        queryKey: roastSessionKeys.detail(userId, id),
        queryFn: () => roastSessionApi.get(userId, id),
        enabled: !!userId && !!id,
    });

export const useUpdateRoastSession = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: roastSessionApi.update,
        meta: { feature: 'history-qc', table: 'roast_sessions' },
        onMutate: async ({ id, ...patch }) => {
            return beginOptimisticRoastSessionEdit(qc, userId, (row) => {
                if (row.id !== id) return row;
                const next: RoastSessionWithRelations = { ...row, ...patch };
                if ('bean_id' in patch) next.beans = beanRelation(qc, userId, patch.bean_id ?? null);
                if ('blend_id' in patch) {
                    const blend = qc
                        .getQueryData<Array<{ id: string; name: string }>>([...blendQueryRoots.all, userId])
                        ?.find((item) => item.id === patch.blend_id);
                    next.blends = blend ? { name: blend.name } : null;
                }
                return next;
            });
        },
        onError: (_err, _vars, context) => {
            revertOptimisticRoastSessionEdit(qc, userId, context);
        },
        onSettled: (_data, _error, _vars, context) => {
            return finishOptimisticRoastSessionEdit(qc, userId, context, () =>
                invalidateRoastSessionQueries(qc, userId),
            );
        },
    });
};

export const useRoastSessionsPaginated = (params: {
    userId: string;
    status?: RoastSession['status'];
    page: number;
    pageSize: number;
    sortKey?: string;
    sortAsc?: boolean;
    level?: string | null;
    fromYM?: string | null;
    toYM?: string | null;
    enabled?: boolean;
}) => {
    const enabled = !!params.userId && (params.enabled ?? true);
    const pageKey = (page: number) =>
        roastSessionKeys.paginated(
            params.userId,
            params.status ?? null,
            page,
            params.pageSize,
            params.sortKey,
            params.sortAsc,
            params.level,
            params.fromYM,
            params.toYM,
        );
    // eslint-disable-next-line @tanstack/query/exhaustive-deps -- pageKey spreads every params field listPaginated reads
    const query = useQuery({
        queryKey: pageKey(params.page),
        queryFn: () => roastSessionApi.listPaginated(params),
        // Same as Orders: keep previous rows on page/filter key changes instead of a skeleton.
        placeholderData: (prev) => prev,
        enabled,
    });
    const nextPage = params.page + 1;
    // Active subscribe (not prefetchQuery) so default invalidateQueries refreshes N+1 too.
    // eslint-disable-next-line @tanstack/query/exhaustive-deps -- pageKey spreads every params field listPaginated reads
    useQuery({
        queryKey: pageKey(nextPage),
        queryFn: () => roastSessionApi.listPaginated({ ...params, page: nextPage }),
        enabled: shouldPrefetchNextPage({
            enabled,
            page: params.page,
            pageSize: params.pageSize,
            total: query.data?.total,
            isSuccess: query.isSuccess,
            isPlaceholderData: query.isPlaceholderData,
        }),
    });
    return query;
};

const INFINITE_PAGE_SIZE = 10;

/** Completed roasts, 10 per page. The background picker scrolls to the next page. */
export const useRoastSessionsInfinite = (userId: string, status?: RoastSession['status'], enabled = true) =>
    useInfiniteQuery({
        queryKey: roastSessionKeys.infinite(userId, status ?? null, INFINITE_PAGE_SIZE),
        queryFn: ({ pageParam }) =>
            roastSessionApi.listPaginated({
                userId,
                status,
                page: pageParam,
                pageSize: INFINITE_PAGE_SIZE,
                sortKey: 'date',
                sortAsc: false,
            }),
        initialPageParam: 1,
        getNextPageParam: (lastPage, _pages, pageParam) =>
            pageParam * INFINITE_PAGE_SIZE >= lastPage.total ? undefined : pageParam + 1,
        enabled: !!userId && enabled,
    });

/** A failed write re-reads stock without the alert RPC: nothing moved, and the failure is already reported once. */
const refreshRoastStock = (qc: QueryClient, userId: string, error: unknown) =>
    error ? invalidateRoastStock(qc, userId) : roastStockMoved(qc, userId);

export const useDeleteRoastSession = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: roastSessionApi.delete,
        // History toasts one message per batch delete, with the profile-block reason when it applies.
        meta: { silentError: true, feature: 'history-qc', rpc: 'delete_roast_session' },
        onMutate: (id) => beginOptimisticRoastSessionDelete(qc, userId, id),
        onError: (_err, _id, context) => {
            revertOptimisticRoastSessionEdit(qc, userId, context);
        },
        onSettled: (_data, error, id, context) => {
            return finishOptimisticRoastSessionEdit(qc, userId, context, async () => {
                // A deleted roast also frees its plan batch slot.
                invalidateScheduledBatchQueries(qc);
                await Promise.all([invalidateRoastSessionQueries(qc, userId), refreshRoastStock(qc, userId, error)]);
                qc.removeQueries({ queryKey: roastSessionKeys.detail(userId, id) });
            });
        },
    });
};

export const isRoastRecordConflict = (error: unknown): boolean => {
    const e = error as { code?: unknown; message?: unknown } | null;
    return e?.code === 'PT409' || (typeof e?.message === 'string' && e.message.includes('roast_record_conflict'));
};

/** Why a record edit failed, as every editor reports it: `history.edit.<reason>`. Any plan gate (trial, read-only, Starter trigger on UPDATE) is `readOnly`. */
export const roastRecordSaveFailure = (error: unknown): 'conflict' | 'readOnly' | 'saveFailed' => {
    if (isRoastRecordConflict(error)) return 'conflict';
    return mapServerBatchGateError(error) ? 'readOnly' : 'saveFailed';
};

/**
 * Event/Heat set edit of a saved record. Refreshes every roast-session read (list, pages,
 * detail, dashboard) and profiles derived from the record. Inventory caches are untouched on purpose.
 */
export const useUpdateRoastRecord = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: roastSessionApi.updateRecord,
        // Editors keep the draft open and show the failure inline.
        meta: { silentError: true, feature: 'history-record', rpc: 'update_roast_session_record' },
        onMutate: async (payload) => {
            return beginOptimisticRoastSessionEdit(qc, userId, (row) =>
                row.id === payload.sessionId
                    ? {
                          ...row,
                          events: payload.events,
                          heater_events: payload.heaterEvents,
                          drop_temp_celsius: payload.dropTempCelsius,
                          duration_seconds: payload.durationSeconds,
                      }
                    : row,
            );
        },
        onError: (_err, _vars, context) => {
            revertOptimisticRoastSessionEdit(qc, userId, context);
        },
        onSettled: (_data, _error, _vars, context) => {
            return finishOptimisticRoastSessionEdit(qc, userId, context, () =>
                invalidateAfterRoastRecordEdit(qc, userId),
            );
        },
    });
};

/** Session reads + profile rows cut from the record. Stats ride `invalidateRoastSessionQueries`. */
export const invalidateAfterRoastRecordEdit = async (qc: QueryClient, userId: string) => {
    await Promise.all([
        invalidateRoastSessionQueries(qc, userId),
        qc.invalidateQueries({ queryKey: roastProfileQueryRoots.profiles }),
    ]);
};

/** Atomic output weight + roasted inbound upsert. */
export const useSetOutputWeight = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: roastSessionApi.setOutputWeight,
        meta: { feature: 'history-qc', rpc: 'correct_session_output_weight' },
        onMutate: async ({ sessionId, outputGrams }) => {
            return beginOptimisticRoastSessionEdit(qc, userId, (row) =>
                row.id === sessionId ? { ...row, output_weight_grams: outputGrams } : row,
            );
        },
        onError: (_err, _vars, context) => {
            revertOptimisticRoastSessionEdit(qc, userId, context);
        },
        onSettled: (_data, _error, _vars, context) => {
            return finishOptimisticRoastSessionEdit(qc, userId, context, async () => {
                await Promise.all([
                    invalidateRoastSessionQueries(qc, userId),
                    qc.invalidateQueries({ queryKey: roastedStockKeys.byUser(userId) }),
                ]);
            });
        },
    });
};

/** Charge correction: session weight, session-owned green deduct, roasted inbound. */
export const useSetChargeWeight = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: roastSessionApi.setChargeWeight,
        meta: { feature: 'history-qc', rpc: 'set_session_charge_weight' },
        onMutate: async ({ sessionId, weightGrams }) => {
            return beginOptimisticRoastSessionEdit(qc, userId, (row) =>
                row.id === sessionId ? { ...row, weight_grams: weightGrams } : row,
            );
        },
        onError: (_err, _vars, context) => {
            revertOptimisticRoastSessionEdit(qc, userId, context);
        },
        onSettled: (_data, error, _vars, context) => {
            return finishOptimisticRoastSessionEdit(qc, userId, context, async () => {
                await Promise.all([invalidateRoastSessionQueries(qc, userId), refreshRoastStock(qc, userId, error)]);
            });
        },
    });
};

/**
 * A roast that already moved stock must not be relinked: the ledger rows keep their original
 * bean, so rewriting `roast_sessions.bean_id` alone would leave History and inventory disagreeing.
 * Plan-linked roasts deduct against the batch, so that reference counts too.
 */
export const useRoastStockRecorded = (sessionId: string, planBatchId: string | null | undefined) =>
    useQuery({
        queryKey: [...roastSessionStockKeys.bySession(sessionId), planBatchId ?? null],
        queryFn: () => roastSessionApi.stockRecordedForSession(sessionId, planBatchId),
        enabled: !!sessionId,
        meta: { feature: 'history-qc', table: 'bean_stock_events' },
    });

export const useSetRoastLevel = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: roastSessionApi.setRoastLevel,
        meta: { feature: 'history-qc', table: 'roast_sessions' },
        onMutate: ({ sessionId, roastLevel }) =>
            beginOptimisticRoastSessionEdit(qc, userId, (row) =>
                row.id === sessionId ? { ...row, roast_level: roastLevel } : row,
            ),
        onError: (_error, _variables, context) => revertOptimisticRoastSessionEdit(qc, userId, context),
        onSettled: (_data, _error, _variables, context) =>
            finishOptimisticRoastSessionEdit(qc, userId, context, async () => {
                await Promise.all([
                    invalidateRoastSessionQueries(qc, userId),
                    qc.invalidateQueries({ queryKey: roastedStockKeys.byUser(userId) }),
                ]);
            }),
    });
};
