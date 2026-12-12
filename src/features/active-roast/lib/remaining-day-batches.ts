import { batchStatus } from '@entities/plan/lib/batch-status';
import type { PlanBatchWithProgress } from '@shared/types/database.types';

export type RemainingDayBatchesOpts = {
    /** Prefer this batch id at the front when it still has remaining sessions. */
    preferBatchId?: string | null;
};

/** Batches still to roast (not done, not skipped), optional prefer id first. */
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
