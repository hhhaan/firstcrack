import { i18n } from '@shared/i18n';
import { BatchLimitError } from '@shared/lib/features';
import { describe, expect, it, vi } from 'vitest';
import {
    formatRoastSaveError,
    isExpectedSaveRefusal,
    isFixablePlanBatchIdError,
    isPermanentSaveError,
    pgErrorCode,
} from './saveErrorClassification';

describe('pgErrorCode', () => {
    it('reads a string code off a PostgREST error', () => {
        expect(pgErrorCode({ code: '23514', message: 'violates check constraint' })).toBe('23514');
    });

    it('returns null for errors without a usable code', () => {
        expect(pgErrorCode(new Error('boom'))).toBeNull();
        expect(pgErrorCode({ code: 23514 })).toBeNull();
        expect(pgErrorCode(null)).toBeNull();
        expect(pgErrorCode('23514')).toBeNull();
    });
});

describe('isPermanentSaveError', () => {
    it('treats integrity violations as permanent', () => {
        // output_weight_grams <= weight_grams — the case that used to loop forever (#181)
        expect(isPermanentSaveError({ code: '23514' })).toBe(true);
        expect(isPermanentSaveError({ code: '23503' })).toBe(true);
        expect(isPermanentSaveError({ code: '23505' })).toBe(true);
        expect(isPermanentSaveError({ code: '23502' })).toBe(true);
    });

    it('keeps transient and recoverable failures retryable', () => {
        expect(isPermanentSaveError(new Error('Failed to fetch'))).toBe(false);
        expect(isPermanentSaveError({ code: '57014' })).toBe(false);
        expect(isPermanentSaveError({ code: 'PGRST301' })).toBe(false);
        expect(isPermanentSaveError(undefined)).toBe(false);
    });

    it('keeps plan-gate refusals retryable — they clear on upgrade or next month', () => {
        expect(isPermanentSaveError(new BatchLimitError(0, 0, 'read_only_plan'))).toBe(false);
        expect(isPermanentSaveError(new BatchLimitError(50, 50, 'trial_batch_cap'))).toBe(false);
    });

    it('does not treat 22P02 as permanent — snapshot must stay for a later resolve', () => {
        expect(isPermanentSaveError({ code: '22P02', message: 'invalid input syntax for type uuid' })).toBe(false);
        expect(isFixablePlanBatchIdError({ code: '22P02', message: 'invalid input syntax for type uuid' })).toBe(true);
        expect(isFixablePlanBatchIdError({ message: 'invalid plan_batch_id' })).toBe(true);
        expect(isFixablePlanBatchIdError({ code: 'unresolvable_plan_batch_id' })).toBe(true);
    });
});

describe('formatRoastSaveError', () => {
    it('uses errorMessage so PostgREST objects are not [object Object]', () => {
        expect(formatRoastSaveError({ code: '22P02', message: 'invalid input syntax for type uuid' })).toBe(
            'invalid input syntax for type uuid',
        );
        expect(formatRoastSaveError({ code: '22P02', message: 'invalid input syntax for type uuid' })).not.toBe(
            '[object Object]',
        );
        expect(String({ code: '22P02', message: 'invalid input syntax for type uuid' })).toBe('[object Object]');
    });
});

describe('timed-out save', () => {
    const timeout = { message: 'TimeoutError: Request deadline exceeded', details: '', hint: '', code: '' };

    it('stays retryable: the pending checkpoint is kept, not discarded', () => {
        expect(isPermanentSaveError(timeout)).toBe(false);
        expect(isFixablePlanBatchIdError(timeout)).toBe(false);
    });

    it('tells the user the save may already be stored', () => {
        const t = vi.spyOn(i18n, 't').mockReturnValue('timed out' as never);
        expect(formatRoastSaveError(timeout)).toBe('timed out');
        expect(t).toHaveBeenCalledWith('errors.requestTimedOut');
    });
});

describe('isExpectedSaveRefusal', () => {
    it.each(['22P02', '22003', '23503', '23514', '42703'])(
        'keeps %s reportable independently of retry policy',
        (code) => {
            expect(isExpectedSaveRefusal({ code, message: 'database failure' })).toBe(false);
        },
    );
    it('filters only known plan and schedule refusals', () => {
        expect(isExpectedSaveRefusal(new BatchLimitError(100, 100, 'starter_batch_cap'))).toBe(true);
        expect(isExpectedSaveRefusal({ code: 'unresolvable_plan_batch_id' })).toBe(true);
        expect(isExpectedSaveRefusal({ message: 'invalid plan_batch_id' })).toBe(true);
        expect(isExpectedSaveRefusal({ code: '23503', message: 'foreign key failure: invalid plan_batch_id' })).toBe(
            false,
        );
    });
});
