import { describe, expect, it } from 'vitest';
import { batchGreenNeededGrams, calcPlanBatchCount, parseStockSummaryJson, STOCK_HORIZON_DAYS } from './stock-calc';

describe('calcPlanBatchCount', () => {
    it('uses stored batch_count when provided', () => {
        expect(calcPlanBatchCount(10, 5, 0.82, 3)).toBe(3);
    });

    it('applies yield when deriving count', () => {
        expect(calcPlanBatchCount(10, 5, 0.5)).toBe(4);
        expect(calcPlanBatchCount(10, 5, 1)).toBe(2);
    });

    // The database computes ceil(target / (size * yield)) on exact numeric.
    it('matches the database on exact-fit targets despite float noise', () => {
        expect(calcPlanBatchCount(24.6, 30, 0.82)).toBe(1);
        expect(calcPlanBatchCount(24.6, 10, 0.82)).toBe(3);
        expect(calcPlanBatchCount(12.3, 15, 0.82)).toBe(1);
    });

    it('still rounds a genuinely fractional need up', () => {
        expect(calcPlanBatchCount(24.61, 30, 0.82)).toBe(2);
    });

    it('matches exact integer arithmetic for 1-60 kg sizes, 80-88% yields, 1-10 batches', () => {
        for (let size = 1; size <= 60; size++) {
            for (let yieldPct = 80; yieldPct <= 88; yieldPct++) {
                // grams per batch = size kg * (yieldPct / 100) * 1000, kept in integers
                const gramsPerBatch = size * yieldPct * 10;
                for (let n = 1; n <= 10; n++) {
                    const exactGrams = n * gramsPerBatch;
                    expect(
                        calcPlanBatchCount(exactGrams / 1000, size, yieldPct / 100),
                        `${n}x${size}kg@${yieldPct}`,
                    ).toBe(n);
                    expect(
                        calcPlanBatchCount((exactGrams + 1) / 1000, size, yieldPct / 100),
                        `${n}x${size}kg@${yieldPct} +1g`,
                    ).toBe(n + 1);
                }
            }
        }
    });
});

describe('batchGreenNeededGrams', () => {
    it('scales by blend ratio', () => {
        expect(batchGreenNeededGrams(2, 0, 5, 60)).toBe(6000);
    });
});

describe('parseStockSummaryJson', () => {
    it('maps snake_case rpc payload', () => {
        expect(
            parseStockSummaryJson({
                current_grams: 1000,
                available_grams: 1500,
                reserved_grams: 500,
                effective_grams: 1000,
            }),
        ).toEqual({
            currentGrams: 1000,
            availableGrams: 1500,
            reservedGrams: 500,
            effectiveGrams: 1000,
        });
    });
});

describe('STOCK_HORIZON_DAYS', () => {
    it('defaults to 28', () => {
        expect(STOCK_HORIZON_DAYS).toBe(28);
    });
});
