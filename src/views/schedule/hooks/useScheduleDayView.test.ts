import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { describe, expect, it } from 'vitest';
import { isRecurringBatchStockShort, isRoastBlockingScheduleStart } from './useScheduleDayView';

// Plan Day write flow tests moved to features/schedule/lib/plan-day-flow.test.ts

describe('isRoastBlockingScheduleStart', () => {
    it('머신 연결(preheating/standby)과 idle은 허용', () => {
        expect(isRoastBlockingScheduleStart('idle')).toBe(false);
        expect(isRoastBlockingScheduleStart('preheating')).toBe(false);
        expect(isRoastBlockingScheduleStart('standby')).toBe(false);
    });

    it('차지 중·미저장 종료만 차단', () => {
        expect(isRoastBlockingScheduleStart('roasting')).toBe(true);
        expect(isRoastBlockingScheduleStart('ended')).toBe(true);
    });
});

describe('isRecurringBatchStockShort', () => {
    // 5 kg recurring batch, 3 kg green available. Complete batch sets status 'done' without linking sessions.
    const batch = (status: string) =>
        ({
            id: 'b1',
            bean_id: 'bean-1',
            blend_id: null,
            recurrence_rule_id: 'rule-1',
            batch_size_kg: 5,
            batch_count: 1,
            completed_sessions: 0,
            status,
        }) as unknown as PlanBatchWithProgress;

    it('pending batch below its size is short', () => {
        expect(isRecurringBatchStockShort(batch('pending'), 3000)).toBe(true);
    });

    it('done or skipped batch is never short', () => {
        expect(isRecurringBatchStockShort(batch('done'), 3000)).toBe(false);
        expect(isRecurringBatchStockShort(batch('skipped'), 3000)).toBe(false);
    });
});
