import type { StockSummary } from '@entities/bean-stock-event';
import type { BlendWithComponents } from '@entities/blend';
import {
    editedBatchReservedGrams,
    isRecurringHorizonStockShort,
    recurringHorizonGreenNeededGrams,
} from '@shared/lib/batch-stock';
import type { RecurrenceInterval } from '@shared/lib/rrule';
import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { BatchType } from '../lib/types';

type Params = {
    batchType: BatchType;
    beanId: string;
    blendId: string | null;
    selectedBlend: BlendWithComponents | undefined;
    selectedBeanId: string | null;
    stockSummary: StockSummary | undefined;
    stockSummaries: Record<string, StockSummary>;
    plannedGrams: number;
    recurringInterval: RecurrenceInterval | null;
    date: Date | undefined;
    batchSizeNum: number;
    batchCount: number;
    editingBatch?: PlanBatchWithProgress | null;
};

export const useBatchStockChecks = ({
    batchType,
    beanId,
    selectedBlend,
    selectedBeanId,
    stockSummary,
    stockSummaries,
    plannedGrams,
    recurringInterval,
    date,
    batchSizeNum,
    batchCount,
    editingBatch,
}: Params) => {
    const { t } = useTranslation();
    const isBlendType = batchType === 'Pre-roast Blend' || batchType === 'Post-roast Blend';

    const blendComponents = useMemo(() => {
        if (!isBlendType || !selectedBlend) return [];
        return selectedBlend.blend_components ?? [];
    }, [isBlendType, selectedBlend]);

    const blendShortages = useMemo(() => {
        if (blendComponents.length === 0 || plannedGrams === 0) return [];
        return blendComponents.map((comp) => {
            const neededGrams = Math.round((Number(comp.ratio_pct) / 100) * plannedGrams);
            const summary = stockSummaries[comp.bean_id];
            return {
                beanName: (comp as { beans?: { name: string } }).beans?.name ?? t('addBatchModal.unknown'),
                ratioPct: comp.ratio_pct,
                neededGrams,
                effectiveGrams: summary?.effectiveGrams ?? 0,
                isShort: summary ? summary.effectiveGrams < neededGrams : false,
            };
        });
    }, [blendComponents, plannedGrams, stockSummaries, t]);

    // The server already reserved the edited batch; count its own reservation as available once.
    const ownReservedGrams =
        editingBatch && stockSummary
            ? editedBatchReservedGrams(editingBatch, selectedBeanId, stockSummary.horizonDays)
            : 0;
    const availableGrams = (stockSummary?.effectiveGrams ?? 0) + ownReservedGrams;
    const effectiveStockKg = availableGrams / 1000;
    const greenNeeded = plannedGrams > 0 ? plannedGrams / 1000 : 0;
    const stockSufficient = !stockSummary || greenNeeded === 0 || effectiveStockKg >= greenNeeded;
    const stockPct = greenNeeded > 0 ? Math.min(100, (effectiveStockKg / greenNeeded) * 100) : 100;
    const isShortage = !!stockSummary && plannedGrams > 0 && availableGrams < plannedGrams;

    const recurringHorizonShort = useMemo(() => {
        if (!stockSummary || !recurringInterval || batchType !== 'Single Origin' || !beanId || !date) return null;
        const neededGrams = recurringHorizonGreenNeededGrams(recurringInterval, date, batchSizeNum, batchCount);
        if (neededGrams <= 0) return null;
        const effectiveGrams = stockSummary.effectiveGrams;
        if (!isRecurringHorizonStockShort(effectiveGrams, recurringInterval, date, batchSizeNum, batchCount)) {
            return null;
        }
        return {
            neededKg: (neededGrams / 1000).toFixed(1),
            availableKg: (effectiveGrams / 1000).toFixed(1),
        };
    }, [recurringInterval, batchType, beanId, date, batchSizeNum, batchCount, stockSummary]);

    return {
        isBlendType,
        blendShortages,
        effectiveStockKg,
        greenNeeded,
        stockSufficient,
        stockPct,
        isShortage,
        availableGrams: stockSummary ? availableGrams : undefined,
        recurringHorizonShort,
        selectedBeanId,
    };
};

export type BatchStockChecks = ReturnType<typeof useBatchStockChecks>;
