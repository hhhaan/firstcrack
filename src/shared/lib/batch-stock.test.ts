import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { describe, expect, it } from 'vitest';
import {
    batchGreenNeededGramsFromBatch,
    editedBatchReservedGrams,
    isBatchStockShort,
    isRecurringHorizonStockShort,
    recurringHorizonGreenNeededGrams,
} from './batch-stock';

const batch = (over: Partial<PlanBatchWithProgress> = {}): PlanBatchWithProgress =>
    ({
        id: 'pb-1',
        plan_id: 'p-1',
        bean_id: 'bean-1',
        blend_id: null,
        batch_size_kg: 5,
        batch_count: 2,
        completed_sessions: 0,
        sort_order: 0,
        ...over,
    }) as PlanBatchWithProgress;

describe('batchGreenNeededGramsFromBatch', () => {
    it('uses remaining sessions × size', () => {
        // 2 batches, 0 done, 5kg → 10000g
        expect(batchGreenNeededGramsFromBatch(batch())).toBe(10000);
        expect(batchGreenNeededGramsFromBatch(batch({ completed_sessions: 1 }))).toBe(5000);
    });
});

describe('isBatchStockShort', () => {
    it('false when no bean and no blend', () => {
        expect(isBatchStockShort(batch({ bean_id: null, blend_id: null }), 0)).toBe(false);
    });

    it('true when effective < needed', () => {
        expect(
            isBatchStockShort(batch(), { effectiveGrams: 9999, currentGrams: 0, availableGrams: 0, reservedGrams: 0 }),
        ).toBe(true);
        expect(isBatchStockShort(batch(), 10000)).toBe(false);
        expect(isBatchStockShort(batch(), 9999)).toBe(true);
    });

    it('false when needed is 0 (all sessions done)', () => {
        expect(isBatchStockShort(batch({ completed_sessions: 2 }), 0)).toBe(false);
    });
});

describe('recurringHorizonGreenNeededGrams', () => {
    it('returns 0 for invalid size/count', () => {
        expect(recurringHorizonGreenNeededGrams('weekly', new Date('2026-07-01'), 0, 1)).toBe(0);
        expect(recurringHorizonGreenNeededGrams('weekly', new Date('2026-07-01'), 5, 0)).toBe(0);
    });

    it('scales by instances in horizon × batchCount × size', () => {
        // Use a fixed "today" relative: if dtstart is far past weekly, still counts from today.
        // Weekly from a recent Monday — just assert positive multiple of 5000g for batchCount=1 size=5.
        const dtstart = new Date();
        dtstart.setHours(0, 0, 0, 0);
        const grams = recurringHorizonGreenNeededGrams('weekly', dtstart, 5, 1);
        expect(grams).toBeGreaterThan(0);
        expect(grams % 5000).toBe(0);
    });
});

describe('isRecurringHorizonStockShort', () => {
    it('false when needed is 0', () => {
        expect(isRecurringHorizonStockShort(0, 'weekly', new Date(), 0, 1)).toBe(false);
    });

    it('true when stock below horizon need', () => {
        const dtstart = new Date();
        dtstart.setHours(0, 0, 0, 0);
        const needed = recurringHorizonGreenNeededGrams('weekly', dtstart, 5, 1);
        expect(isRecurringHorizonStockShort(needed - 1, 'weekly', dtstart, 5, 1)).toBe(true);
        expect(isRecurringHorizonStockShort(needed, 'weekly', dtstart, 5, 1)).toBe(false);
    });
});

describe('editedBatchReservedGrams', () => {
    const now = new Date('2026-12-14T12:00:00Z');
    const pending = (over: Partial<PlanBatchWithProgress> = {}) =>
        batch({
            id: '0b6f2f5e-8a51-4c1b-9d43-2a7c5e1f3d90',
            status: 'pending',
            exception_type: null,
            scheduled_date: '2026-12-20',
            ...over,
        });

    it('returns what the server reserved for a pending batch inside the horizon', () => {
        expect(editedBatchReservedGrams(pending(), 'bean-1', 28, now)).toBe(10000);
        expect(editedBatchReservedGrams(pending({ status: 'in-progress' }), 'bean-1', 28, now)).toBe(10000);
        expect(editedBatchReservedGrams(pending({ scheduled_date: null }), 'bean-1', 28, now)).toBe(10000);
        expect(editedBatchReservedGrams(pending({ scheduled_date: '2026-12-01' }), 'bean-1', 28, now)).toBe(10000);
    });

    it('returns only the remaining sessions of a partly completed batch', () => {
        expect(editedBatchReservedGrams(pending({ completed_sessions: 1 }), 'bean-1', 28, now)).toBe(5000);
    });

    it('returns 0 for a batch scheduled beyond the horizon', () => {
        expect(editedBatchReservedGrams(pending({ scheduled_date: '2027-01-11' }), 'bean-1', 28, now)).toBe(10000);
        expect(editedBatchReservedGrams(pending({ scheduled_date: '2027-01-12' }), 'bean-1', 28, now)).toBe(0);
        expect(editedBatchReservedGrams(pending({ scheduled_date: '2026-12-21' }), 'bean-1', 7, now)).toBe(10000);
        expect(editedBatchReservedGrams(pending({ scheduled_date: '2026-12-22' }), 'bean-1', 7, now)).toBe(0);
    });

    it('returns 0 when the horizon the stock was read with is unknown', () => {
        expect(editedBatchReservedGrams(pending(), 'bean-1', undefined, now)).toBe(0);
    });

    it('returns 0 for another bean, so a switched bean gets no add-back', () => {
        expect(editedBatchReservedGrams(pending(), 'bean-2', 28, now)).toBe(0);
    });

    it('returns 0 for batches the server does not reserve as rows', () => {
        expect(editedBatchReservedGrams(pending({ status: 'completed' }), 'bean-1', 28, now)).toBe(0);
        expect(editedBatchReservedGrams(pending({ exception_type: 'cancelled' }), 'bean-1', 28, now)).toBe(0);
        expect(editedBatchReservedGrams(pending({ id: 'rule-1:2026-12-20' }), 'bean-1', 28, now)).toBe(0);
        expect(editedBatchReservedGrams(pending({ id: '__optimistic__1765700000000' }), 'bean-1', 28, now)).toBe(0);
        expect(editedBatchReservedGrams(pending({ plan_id: '' }), 'bean-1', 28, now)).toBe(0);
        expect(editedBatchReservedGrams(pending({ bean_id: null, blend_id: 'blend-1' }), 'bean-1', 28, now)).toBe(0);
    });
});
