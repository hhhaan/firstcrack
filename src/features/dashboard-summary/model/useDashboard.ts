import { beansQuery } from '@entities/bean';
import { beanStockSummariesQuery } from '@entities/bean-stock-event';
import { type InventoryAlert, inventoryAlertsQuery } from '@entities/inventory-alert';
import { batchStatus, planBatchApi } from '@entities/plan';
import { roastSessionApi } from '@entities/roast';
import { isBatchStockShort } from '@shared/lib/batch-stock';
import { dashboardKeys } from '@shared/lib/query-keys';
import { sessionRoastMetrics } from '@shared/lib/roast-delta';
import { formatDateLocal } from '@shared/lib/rrule';
import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { useQuery } from '@tanstack/react-query';
import { addDays, format } from 'date-fns';
import { useMemo } from 'react';
import { type DailyRoastMetric, dashboardMonthStats } from '../lib/dashboard-roast-stats';

/** Recent-row view model. `roastDurationSec` is History 시간 (Charge→Drop), not record End. */
export type DashboardRecentSession = {
    id: string;
    roasted_at: string | null;
    weight_grams: number;
    roastDurationSec: number | null;
    drop_temp_celsius: number | null;
    roast_level: string | null;
    bean_label: string | null;
    beans: { name: string; origin: string | null } | null;
    roast_profiles: { name: string; target_level: string | null } | null;
};

export interface MonthlyBatch {
    date: Date;
    batches: number;
}

export interface UpcomingBatch {
    id: string;
    bean_name: string;
    batch_count: number;
    target_roasted_kg: number;
    status: string;
    date: string;
    isRecurring: boolean;
    stockShort: boolean;
}

export interface DashboardInventoryAlert {
    id: string;
    name: string;
    effectiveGrams: number;
    currentGrams: number;
    availableGrams: number;
    capacityGrams: number;
    lowStockThresholdGrams: number;
    reason: InventoryAlert['reason'];
}

export interface DashboardData {
    batchesThisMonth: number;
    batchesLastMonth: number;
    kgRoastedThisMonth: number;
    kgRoastedLastMonth: number;
    recentSessions: DashboardRecentSession[];
    upcomingBatches: UpcomingBatch[];
    inventoryAlerts: DashboardInventoryAlert[];
    inventoryAlertsState: {
        loading: boolean;
        error: boolean;
        refreshing: boolean;
        retry: () => void;
    };
    monthlyBatches: MonthlyBatch[];
    dailyMetrics: DailyRoastMetric[];
    loading: boolean;
    error: string | null;
}

const mapDbAlert = (row: InventoryAlert, beanMeta?: { capacity_grams: number; low_stock_threshold_grams: number }) => ({
    id: row.id,
    name: row.beans?.name ?? '',
    effectiveGrams: row.effective_grams,
    currentGrams: row.current_grams,
    availableGrams: row.available_grams,
    capacityGrams: beanMeta?.capacity_grams ?? 0,
    lowStockThresholdGrams: beanMeta?.low_stock_threshold_grams ?? 0,
    reason: row.reason,
});

const isUpcomingBatch = (batch: PlanBatchWithProgress, today: string): boolean => {
    if (!batch.scheduled_date || batch.scheduled_date < today) return false;
    const status = batchStatus(batch);
    return status !== 'done' && status !== 'skipped';
};

/** Session and schedule reads. Beans, stock and alerts come from their own shared caches. */
const fetchDashboard = async (userId: string) => {
    const now = new Date();
    const today = formatDateLocal(now);
    const lastMonthStart = new Date(now.getFullYear(), now.getMonth() - 1, 1).toISOString();
    const sixMonthsAgo = new Date(now.getFullYear(), now.getMonth() - 5, 1).toISOString();
    const horizonEnd14 = format(addDays(now, 14), 'yyyy-MM-dd');

    const [completedRows, monthlyRows, rangeBatches14] = await Promise.all([
        roastSessionApi.listCompletedDashboard(userId, lastMonthStart),
        roastSessionApi.listCompletedWeightsSince(userId, sixMonthsAgo),
        planBatchApi.listForDateRange(userId, today, horizonEnd14),
    ]);

    const upcoming = rangeBatches14
        .filter((b) => isUpcomingBatch(b, today))
        .sort(
            (a, b) =>
                (a.scheduled_date ?? today).localeCompare(b.scheduled_date ?? today) || a.order_index - b.order_index,
        )
        .slice(0, 5);

    const completed = completedRows.filter(
        (s): s is (typeof completedRows)[number] & { roasted_at: string } => !!s.roasted_at,
    );
    const monthStats = dashboardMonthStats(completed, now);
    const toRecent = (s: (typeof completed)[number]): DashboardRecentSession => ({
        id: s.id,
        roasted_at: s.roasted_at,
        weight_grams: s.weight_grams,
        roastDurationSec: sessionRoastMetrics(s).roastDurationSec,
        drop_temp_celsius: s.drop_temp_celsius,
        roast_level: s.roast_level,
        bean_label: s.bean_label,
        beans: s.beans,
        roast_profiles: s.roast_profiles,
    });

    const monthlyMap = new Map<string, number>();
    for (let i = 5; i >= 0; i--) {
        const d = new Date(now.getFullYear(), now.getMonth() - i, 1);
        monthlyMap.set(`${d.getFullYear()}-${d.getMonth()}`, 0);
    }
    for (const s of monthlyRows) {
        if (!s.roasted_at) continue;
        const d = new Date(s.roasted_at);
        const key = `${d.getFullYear()}-${d.getMonth()}`;
        if (monthlyMap.has(key)) {
            monthlyMap.set(key, (monthlyMap.get(key) ?? 0) + 1);
        }
    }
    const monthlyBatches: MonthlyBatch[] = Array.from(monthlyMap, ([key, batches]) => {
        const [year, month] = key.split('-').map(Number);
        return { date: new Date(year, month, 1), batches };
    });

    return {
        ...monthStats,
        recentSessions: completed.slice(0, 5).map(toRecent),
        upcoming,
        today,
        monthlyBatches,
    };
};

const EMPTY: Omit<DashboardData, 'loading' | 'error' | 'inventoryAlertsState'> = {
    batchesThisMonth: 0,
    batchesLastMonth: 0,
    kgRoastedThisMonth: 0,
    kgRoastedLastMonth: 0,
    recentSessions: [],
    upcomingBatches: [],
    inventoryAlerts: [],
    monthlyBatches: [],
    dailyMetrics: [],
};

const DASHBOARD_STALE_MS = 5 * 60 * 1000;
const ALERT_RANK: Record<DashboardInventoryAlert['reason'], number> = { out: 0, schedule: 1, low: 2 };

export const useDashboard = (userId: string): DashboardData => {
    const shared = { enabled: !!userId, staleTime: DASHBOARD_STALE_MS };
    const sessions = useQuery({
        queryKey: dashboardKeys.all(userId),
        queryFn: () => fetchDashboard(userId),
        ...shared,
    });
    // Same caches as the alert banner, Beans and Schedule — one request serves all of them.
    const beans = useQuery({ ...beansQuery(userId), ...shared });
    const stockSummaries = useQuery({ ...beanStockSummariesQuery(userId), ...shared });
    const alerts = useQuery({ ...inventoryAlertsQuery(userId), ...shared });

    const { upcoming, today, ...sessionStats } = sessions.data ?? {};
    const upcomingBatches = useMemo(
        (): UpcomingBatch[] =>
            (upcoming ?? []).map((b) => {
                const recurring = !!b.recurrence_rule_id;
                return {
                    id: b.id,
                    bean_name: b.bean_name,
                    batch_count: b.batch_count,
                    target_roasted_kg: b.target_roasted_kg,
                    status: b.status,
                    date: b.scheduled_date ?? today ?? '',
                    isRecurring: recurring,
                    // Blend batches carry no bean_id; component stock isn't summarised here (Schedule skips them too).
                    stockShort: recurring && !!b.bean_id && isBatchStockShort(b, stockSummaries.data?.[b.bean_id]),
                };
            }),
        [upcoming, today, stockSummaries.data],
    );
    const inventoryAlerts = useMemo(() => {
        const beanMeta = new Map((beans.data ?? []).map((b) => [b.id, b]));
        return (alerts.data ?? [])
            .map((row) => mapDbAlert(row, beanMeta.get(row.bean_id)))
            .sort((a, b) => ALERT_RANK[a.reason] - ALERT_RANK[b.reason] || a.effectiveGrams - b.effectiveGrams);
    }, [alerts.data, beans.data]);

    const error = sessions.error ?? beans.error ?? stockSummaries.error;
    return {
        ...EMPTY,
        ...sessionStats,
        upcomingBatches,
        inventoryAlerts,
        inventoryAlertsState: {
            loading: alerts.isPending,
            error: alerts.isError,
            refreshing: alerts.isFetching,
            retry: () => {
                void alerts.refetch();
            },
        },
        loading: sessions.isLoading || beans.isLoading || stockSummaries.isLoading,
        error: error instanceof Error ? error.message : null,
    };
};
