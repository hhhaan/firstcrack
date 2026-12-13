import type { Machine } from '@entities/machine';
import { parseRruleToInterval } from '@shared/lib/rrule';
import type { PlanBatchWithProgress } from '@shared/types/database.types';
import type { BatchFormValues } from './schema';
import { type BatchType, DEFAULT_BATCH_SIZE, DEFAULT_YIELD } from './types';

export const resolveInitialBatchDate = (editingBatch: PlanBatchWithProgress | null, currentDateKey?: string): Date => {
    if (editingBatch?.scheduled_date) {
        return new Date(`${editingBatch.scheduled_date}T00:00:00`);
    }
    if (currentDateKey) {
        return new Date(`${currentDateKey}T00:00:00`);
    }
    return new Date();
};

/** A fresh draft: the edited batch's saved values, or the defaults for a new one. */
export const initialBatchFormValues = (
    editingBatch: PlanBatchWithProgress | null,
    currentDateKey: string | undefined,
    machines: Machine[],
): BatchFormValues => {
    const date = resolveInitialBatchDate(editingBatch, currentDateKey);
    if (!editingBatch) {
        return {
            date,
            recurringInterval: null,
            machineId: machines[0]?.id ?? '',
            batchType: 'Single Origin',
            profileId: '',
            beanId: '',
            blendId: null,
            targetRoasted: '',
            batchSize: String(DEFAULT_BATCH_SIZE),
            yieldPct: String(DEFAULT_YIELD),
            notes: '',
        };
    }
    return {
        date,
        recurringInterval: editingBatch.rrule ? parseRruleToInterval(editingBatch.rrule) : null,
        machineId: editingBatch.machine_id ?? machines[0]?.id ?? '',
        batchType: (editingBatch.batch_type as BatchType) || 'Single Origin',
        profileId: editingBatch.roast_profile_id ?? '',
        beanId: editingBatch.bean_id ?? '',
        blendId: editingBatch.blend_id ?? null,
        targetRoasted: String(editingBatch.target_roasted_kg),
        batchSize: String(editingBatch.batch_size_kg),
        // Keep a fractional yield (0.825 → "82.5"); toPrecision only drops float noise (0.57 → "57").
        yieldPct: String(Number(((editingBatch.yield_pct ?? 0.82) * 100).toPrecision(12))),
        notes: editingBatch.notes ?? '',
    };
};
