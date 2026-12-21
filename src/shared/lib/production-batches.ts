/** Batch sizes are rounded up to this many grams so the schedule shows tidy weights. */
const SIZE_STEP_GRAMS = 100;

export type BatchSplitInput = {
    /** Green grams the batches must cover. */
    greenGrams: number;
    /** Preferred green charge per batch (profile batch weight). */
    recommendedKg: number;
    /** Roaster capacity. Never exceeded. */
    maxKg?: number | null;
    /** Smallest charge the roaster handles well. */
    minKg?: number | null;
};

export type BatchSplit = { batchCount: number; batchSizeKg: number };

const roundUpToStep = (grams: number) => Math.ceil(grams / SIZE_STEP_GRAMS) * SIZE_STEP_GRAMS;

/**
 * Splits a green requirement into equal batches instead of full batches plus a small remainder.
 * 18 kg at a 5 kg recommendation → 4 × 4.5 kg. Works in integer grams to avoid float drift.
 * Returns null when there is nothing to roast or the inputs are unusable.
 */
export function splitIntoBatches({ greenGrams, recommendedKg, maxKg, minKg }: BatchSplitInput): BatchSplit | null {
    const green = Math.ceil(greenGrams);
    const recommended = Math.round(recommendedKg * 1000);
    if (!Number.isFinite(green) || green <= 0 || !Number.isFinite(recommended) || recommended <= 0) return null;
    const max = maxKg != null && maxKg > 0 ? Math.round(maxKg * 1000) : null;
    const min = minKg != null && minKg > 0 ? Math.round(minKg * 1000) : null;
    const target = max != null ? Math.min(recommended, max) : recommended;

    let count = Math.max(1, Math.ceil(green / target));
    let size = roundUpToStep(green / count);
    if (max != null && size > max) {
        count = Math.ceil(green / max);
        size = Math.min(max, roundUpToStep(green / count));
    }
    if (min != null && size < min) {
        // Fewer, fuller batches; a single batch may run at the minimum and overshoot slightly.
        count = Math.max(1, Math.floor(green / min));
        size = Math.max(min, roundUpToStep(green / count));
        if (max != null) size = Math.min(size, max);
    }
    return { batchCount: count, batchSizeKg: size / 1000 };
}

/** Roasted grams a split produces at the given green → roasted ratio (0–1]. */
export const splitOutputGrams = (split: BatchSplit, yieldRatio: number) =>
    Math.round(split.batchCount * split.batchSizeKg * 1000 * yieldRatio);

/**
 * Mirrors the server guard in create_order_production_plan: the last batch must be needed,
 * i.e. one batch fewer would leave part of the roasted need uncovered.
 */
export const isSplitNeeded = (split: BatchSplit, yieldRatio: number, roastedNeededGrams: number) =>
    split.batchCount >= 1 && (split.batchCount - 1) * split.batchSizeKg * 1000 * yieldRatio < roastedNeededGrams;
