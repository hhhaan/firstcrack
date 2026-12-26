import { batchStatus } from '@entities/plan/lib/batch-status';
import type { PlanBatchWithProgress } from '@shared/types/database.types';

export type RemainingDayBatchesOpts = {
    preferBatchId?: string | null;
};

export function getRemainingDayBatches(
    batches: PlanBatchWithProgress[],
    opts?: RemainingDayBatchesOpts,
): PlanBatchWithProgress[] {
    const remaining = batches.filter((b) => {
        const status = batchStatus(b);
        return status !== 'done' && status !== 'skipped';
    });
    const preferId = opts?.preferBatchId;
    if (!preferId) return remaining;

    const preferred = remaining.find((b) => b.id === preferId);
    if (!preferred) return remaining;
    return [preferred, ...remaining.filter((b) => b.id !== preferId)];
}
