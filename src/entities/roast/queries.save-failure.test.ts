import { describe, expect, it } from 'vitest';
import { roastRecordSaveFailure } from './queries';

describe('roastRecordSaveFailure', () => {
    it('reads every server plan gate as readOnly, including Starter trigger codes and details', () => {
        expect(roastRecordSaveFailure({ message: 'read_only_plan' })).toBe('readOnly');
        expect(roastRecordSaveFailure({ message: 'starter_feature_not_included', code: '23514' })).toBe('readOnly');
        expect(roastRecordSaveFailure({ message: 'new row violates', details: 'monthly_batch_cap used=3 cap=3' })).toBe(
            'readOnly',
        );
    });

    it('keeps conflicts and unknown errors apart', () => {
        expect(roastRecordSaveFailure({ code: 'PT409' })).toBe('conflict');
        expect(roastRecordSaveFailure(new Error('network down'))).toBe('saveFailed');
    });
});
