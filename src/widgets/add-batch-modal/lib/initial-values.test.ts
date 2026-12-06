import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { format } from 'date-fns';
import { describe, expect, it } from 'vitest';
import { resolveInitialBatchDate } from './initial-values';
import { batchFormSchema } from './schema';

describe('resolveInitialBatchDate (#305-7 overdue batch date preservation)', () => {
    it('지연 배치 수정 시: scheduled_date가 currentDateKey(오늘)보다 우선 적용된다', () => {
        const overdueBatch = { id: 'b-1', scheduled_date: '2026-08-20' } as PlanBatchWithProgress;
        expect(format(resolveInitialBatchDate(overdueBatch, '2026-08-30'), 'yyyy-MM-dd')).toBe('2026-08-20');
    });

    it('배치 수정 시 scheduled_date가 없으면 currentDateKey로 폴백한다', () => {
        const batchNoDate = { id: 'b-2', scheduled_date: null } as unknown as PlanBatchWithProgress;
        expect(format(resolveInitialBatchDate(batchNoDate, '2026-08-30'), 'yyyy-MM-dd')).toBe('2026-08-30');
    });

    it('신규 배치 추가 시: currentDateKey가 지정되어 있으면 해당 날짜를 사용한다', () => {
        expect(format(resolveInitialBatchDate(null, '2026-09-01'), 'yyyy-MM-dd')).toBe('2026-09-01');
    });

    it('신규 배치 추가 시: currentDateKey가 없으면 오늘 날짜를 사용한다', () => {
        expect(format(resolveInitialBatchDate(null, undefined), 'yyyy-MM-dd')).toBe(format(new Date(), 'yyyy-MM-dd'));
    });
});

describe('batchFormSchema', () => {
    const valid = {
        date: new Date(2026, 8, 1),
        machineId: 'machine-1',
        batchType: 'Single Origin' as const,
        profileId: '',
        beanId: '',
        blendId: null,
        recurringInterval: null,
        targetRoasted: '5',
        batchSize: '',
        yieldPct: '',
        notes: '',
    };

    it('accepts a form whose size and yield are left to their defaults', () => {
        expect(batchFormSchema.safeParse(valid).success).toBe(true);
    });

    it.each([
        ['no date', { date: undefined }],
        ['no machine', { machineId: '' }],
        ['no target', { targetRoasted: '' }],
        ['a negative size', { batchSize: '-3' }],
    ])('rejects %s', (_label, patch) => {
        expect(batchFormSchema.safeParse({ ...valid, ...patch }).success).toBe(false);
    });
});
