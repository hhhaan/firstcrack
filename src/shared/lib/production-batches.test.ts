import { describe, expect, it } from 'vitest';
import { isSplitNeeded, splitIntoBatches, splitOutputGrams } from './production-batches';

describe('splitIntoBatches', () => {
    it('splits evenly instead of leaving a small last batch', () => {
        expect(splitIntoBatches({ greenGrams: 18000, recommendedKg: 5 })).toEqual({ batchCount: 4, batchSizeKg: 4.5 });
    });

    it('rounds the batch size up to 100 g', () => {
        expect(splitIntoBatches({ greenGrams: 15294, recommendedKg: 5 })).toEqual({ batchCount: 4, batchSizeKg: 3.9 });
    });

    it('uses one batch when the need fits', () => {
        expect(splitIntoBatches({ greenGrams: 3200, recommendedKg: 5 })).toEqual({ batchCount: 1, batchSizeKg: 3.2 });
    });

    it('never exceeds the roaster capacity', () => {
        const split = splitIntoBatches({ greenGrams: 20000, recommendedKg: 12, maxKg: 6 });
        expect(split).toEqual({ batchCount: 4, batchSizeKg: 5 });
    });

    it('lifts a tiny need to the minimum charge', () => {
        expect(splitIntoBatches({ greenGrams: 400, recommendedKg: 5, minKg: 1 })).toEqual({
            batchCount: 1,
            batchSizeKg: 1,
        });
    });

    it('merges batches that would fall under the minimum', () => {
        expect(splitIntoBatches({ greenGrams: 5000, recommendedKg: 1.5, minKg: 2 })).toEqual({
            batchCount: 2,
            batchSizeKg: 2.5,
        });
    });

    it('returns null when there is nothing to roast', () => {
        expect(splitIntoBatches({ greenGrams: 0, recommendedKg: 5 })).toBeNull();
        expect(splitIntoBatches({ greenGrams: 1000, recommendedKg: 0 })).toBeNull();
    });
});

describe('split guards', () => {
    it('matches the server rule that the last batch must be needed', () => {
        const split = { batchCount: 4, batchSizeKg: 3.9 };
        expect(splitOutputGrams(split, 0.85)).toBe(13260);
        expect(isSplitNeeded(split, 0.85, 13000)).toBe(true);
        expect(isSplitNeeded({ batchCount: 5, batchSizeKg: 3.9 }, 0.85, 13000)).toBe(false);
    });
});
