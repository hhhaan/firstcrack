import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { format } from 'date-fns';
import { describe, expect, it } from 'vitest';
import { buildNewBatchPayload } from './build-new-batch-payload';
import { initialBatchFormValues, resolveInitialBatchDate } from './initial-values';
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

describe('initialBatchFormValues yield', () => {
    const saved = (yieldPct: number) =>
        ({
            id: 'b-1',
            scheduled_date: '2026-08-20',
            batch_type: 'Single Origin',
            bean_id: 'bean-1',
            blend_id: null,
            target_roasted_kg: 10,
            batch_size_kg: 12,
            yield_pct: yieldPct,
            rrule: null,
            notes: null,
        }) as unknown as PlanBatchWithProgress;

    it.each([
        [0.825, '82.5'],
        [0.82, '82'],
        [1, '100'],
        [0.57, '57'],
    ])('opens a stored yield of %s as "%s"', (stored, text) => {
        expect(initialBatchFormValues(saved(stored), undefined, []).yieldPct).toBe(text);
    });

    it.each([0.825, 0.82, 0.57, 0.8125])('writes an unedited yield of %s back unchanged', (stored) => {
        const values = initialBatchFormValues(saved(stored), undefined, []);
        expect(batchFormSchema.safeParse({ ...values, machineId: 'm1' }).success).toBe(true);
        const payload = buildNewBatchPayload({
            date: new Date(2026, 7, 20),
            machineId: 'm1',
            machineName: 'Roaster',
            batchType: values.batchType,
            profileId: null,
            profileName: '',
            beanId: values.beanId,
            blendId: values.blendId,
            beanName: 'Bean',
            targetRoasted: parseFloat(values.targetRoasted),
            batchSize: parseFloat(values.batchSize),
            yieldPct: parseFloat(values.yieldPct) || 82,
            batchCount: 1,
            greenNeeded: 12,
            greenLot: '',
            notes: values.notes,
        });
        // usePlanDayWrites stores yield_pct as data.yieldPct / 100.
        expect(payload.yieldPct / 100).toBe(stored);
    });

    it('reproduces every yield the form can have written (50.00–100.00 %)', () => {
        const drifted: number[] = [];
        for (let i = 5000; i <= 10000; i++) {
            const stored = i / 100 / 100;
            const text = initialBatchFormValues(saved(stored), undefined, []).yieldPct;
            if (parseFloat(text) / 100 !== stored) drifted.push(stored);
        }
        expect(drifted).toEqual([]);
    });
});
