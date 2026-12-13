import { buildRRule, expandRRuleInRange, type RecurrenceInterval } from '@shared/lib/rrule';
import {
    batchGreenNeededGrams,
    calcPlanBatchCount,
    STOCK_HORIZON_DAYS,
    type StockSummaryValues,
} from '@shared/lib/stock-calc';
import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { addDays, endOfDay, format, startOfDay } from 'date-fns';

export const batchGreenNeededGramsFromBatch = (batch: PlanBatchWithProgress): number =>
    batchGreenNeededGrams(batch.batch_count, batch.completed_sessions, Number(batch.batch_size_kg));

export { batchGreenNeededGrams };

const SAVED_ROW_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Green (g) that get_stock_summary_rows already subtracted from `beanId`'s effective stock for this
 * saved batch, so an edit can add it back once. Mirrors only the materialized single-origin branch:
 * a real pending/in-progress row, not cancelled, scheduled on or before today + horizon. Virtual
 * occurrences, unsaved rows and blend splits return 0. The server's CURRENT_DATE may be UTC, so the earlier of
 * the local and UTC dates bounds the horizon and an unsure boundary day adds nothing.
 */
export const editedBatchReservedGrams = (
    batch: PlanBatchWithProgress,
    beanId: string | null,
    horizonDays: number | undefined,
    now: Date = new Date(),
): number => {
    if (!beanId || batch.bean_id !== beanId || !horizonDays) return 0;
    // Only a saved row (uuid) is reserved: not a virtual `rule:date` occurrence or an optimistic id.
    if (!SAVED_ROW_ID.test(batch.id) || !batch.plan_id) return 0;
    if (batch.status !== 'pending' && batch.status !== 'in-progress') return 0;
    if (batch.exception_type === 'cancelled') return 0;
    if (batch.scheduled_date) {
        const localToday = format(now, 'yyyy-MM-dd');
        const utcToday = now.toISOString().slice(0, 10);
        const today = localToday < utcToday ? localToday : utcToday;
        const horizonEnd = format(addDays(new Date(`${today}T00:00:00`), horizonDays), 'yyyy-MM-dd');
        if (batch.scheduled_date > horizonEnd) return 0;
    }
    return batchGreenNeededGramsFromBatch(batch);
};

export const isBatchStockShort = (
    batch: PlanBatchWithProgress,
    summary: StockSummaryValues | number | undefined,
): boolean => {
    if (!batch.bean_id && !batch.blend_id) return false;
    const effectiveGrams = typeof summary === 'number' ? summary : summary?.effectiveGrams;
    const needed = batchGreenNeededGramsFromBatch(batch);
    if (needed <= 0) return false;
    return (effectiveGrams ?? 0) < needed;
};

/** Green (g) required for all recurring instances within the reservation horizon. */
export const recurringHorizonGreenNeededGrams = (
    interval: RecurrenceInterval,
    dtstart: Date,
    batchSizeKg: number,
    batchCount: number,
): number => {
    if (batchSizeKg <= 0 || batchCount <= 0) return 0;

    const today = startOfDay(new Date());
    const horizon = endOfDay(addDays(today, STOCK_HORIZON_DAYS));

    const rruleStr = buildRRule(interval);
    const instances = expandRRuleInRange(rruleStr, dtstart, today, horizon);
    return instances.length * batchCount * batchSizeKg * 1000;
};

export const isRecurringHorizonStockShort = (
    effectiveGrams: number | undefined,
    interval: RecurrenceInterval,
    dtstart: Date,
    batchSizeKg: number,
    batchCount: number,
): boolean => {
    const needed = recurringHorizonGreenNeededGrams(interval, dtstart, batchSizeKg, batchCount);
    if (needed <= 0) return false;
    return (effectiveGrams ?? 0) < needed;
};

export { calcPlanBatchCount };
