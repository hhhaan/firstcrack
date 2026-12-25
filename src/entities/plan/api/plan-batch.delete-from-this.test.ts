import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const { from, update, eq } = vi.hoisted(() => ({ from: vi.fn(), update: vi.fn(), eq: vi.fn() }));
vi.mock('@shared/lib/supabase', () => ({ supabase: { from } }));
vi.mock('./list-for-date-range', () => ({ listForDateRange: vi.fn() }));
vi.mock('./recurrence-rule', () => ({ recurrenceRuleApi: {}, mergeRecurrenceRuleMaster: vi.fn() }));

import { planBatchApi } from './plan-batch';

describe.each(['America/Los_Angeles', 'Asia/Seoul', 'UTC'])('delete recurring batches in %s', (timezone) => {
    beforeEach(() => {
        vi.stubEnv('TZ', timezone);
        vi.clearAllMocks();
        from.mockReturnValue({ update });
        update.mockReturnValue({ eq });
        eq.mockResolvedValue({ error: null });
    });

    afterEach(() => vi.unstubAllEnvs());

    it.each([
        ['2026-07-06', '2026-07-05'],
        ['2026-03-09', '2026-03-08'],
        ['2026-11-02', '2026-11-01'],
        ['2026-04-01', '2026-03-31'],
        ['2024-03-01', '2024-02-29'],
        ['2027-01-01', '2026-12-31'],
    ])('keeps the day before %s through %s', async (fromDate, until) => {
        await planBatchApi.deleteFromThis('rule', fromDate);

        expect(from).toHaveBeenCalledWith('recurrence_rules');
        expect(update).toHaveBeenCalledWith({ until });
        expect(eq).toHaveBeenCalledWith('id', 'rule');
    });

    it('propagates a rejected truncation', async () => {
        const error = { message: 'permission denied' };
        eq.mockResolvedValue({ error });
        await expect(planBatchApi.deleteFromThis('rule', '2026-07-06')).rejects.toBe(error);
    });
});
