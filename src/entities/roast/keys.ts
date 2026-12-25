import { roastSessionQueryRoot as roastSessionRoot } from '@shared/lib/query-keys';

/** Every roast-session read lives under `all(userId)`; optimistic edits and invalidation match on that prefix. */

export const roastSessionKeys = {
    all: roastSessionRoot,
    byStatus: (userId: string, status: string) => [...roastSessionRoot(userId), status] as const,
    detail: (userId: string, id: string) => [...roastSessionRoot(userId), 'detail', id] as const,
    paginated: (userId: string, ...params: unknown[]) => [...roastSessionRoot(userId), 'paginated', ...params] as const,
    infinite: (userId: string, ...params: unknown[]) => [...roastSessionRoot(userId), 'infinite', ...params] as const,
    completedCount: (userId: string) => [...roastSessionRoot(userId), 'completed_count'] as const,
    completedMonthCount: (userId: string) => [...roastSessionRoot(userId), 'completed_month_count'] as const,
    filterMeta: (userId: string) => [...roastSessionRoot(userId), 'filter_meta'] as const,
    timeDays: (userId: string, timeZone: string) => [...roastSessionRoot(userId), 'time_days', timeZone] as const,
    options: (userId: string) => [...roastSessionRoot(userId), 'options'] as const,
    latestCompleted: (userId: string, machineId: string | null) =>
        [...roastSessionRoot(userId), 'latest_completed', machineId] as const,
};
