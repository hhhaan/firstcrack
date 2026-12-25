import { beforeEach, describe, expect, it, vi } from 'vitest';

const from = vi.fn();

vi.mock('@shared/lib/supabase', () => ({
    supabase: {
        from: (...args: unknown[]) => from(...args),
    },
}));

vi.mock('./recurrence-rule', () => ({
    recurrenceRuleApi: {
        listActive: vi.fn(async () => []),
    },
}));

import { listForDateRange } from './list-for-date-range';
import { recurrenceRuleApi } from './recurrence-rule';

type Result = { data: unknown; error: unknown };

/** Supabase builder: chainable filter methods, awaitable (thenable) result. */
function thenable(result: Result | Promise<Result>) {
    const q: Record<string, unknown> = {};
    for (const m of ['select', 'eq', 'gte', 'lte', 'not', 'is', 'in', 'order', 'range']) {
        q[m] = vi.fn(() => q);
    }
    // biome-ignore lint/suspicious/noThenProperty: supabase builder is a thenable by design — mock mirrors it
    q.then = (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve(result).then(resolve, reject);
    return q;
}

describe('listForDateRange one-off batches', () => {
    beforeEach(() => {
        from.mockReset();
        vi.mocked(recurrenceRuleApi.listActive).mockReset();
        vi.mocked(recurrenceRuleApi.listActive).mockResolvedValue([]);
    });

    it('backfills null scheduled_date from the owning plan date', async () => {
        const oneOff = {
            id: 'b1',
            plan_id: 'plan-1',
            scheduled_date: null,
            recurrence_rule_id: null,
            order_index: 0,
            bean_name: 'Kenya',
            roast_sessions: [{ count: 2 }],
            roast_day_plans: { date: '2026-08-02' },
        };
        from
            // roast_day_plans
            .mockReturnValueOnce(thenable({ data: [{ id: 'plan-1', date: '2026-08-02' }], error: null }))
            // exception rows
            .mockReturnValueOnce(thenable({ data: [], error: null }))
            // one-off batches
            .mockReturnValueOnce(thenable({ data: [oneOff], error: null }));

        const result = await listForDateRange('user-1', '2026-07-19', '2026-08-02');

        expect(result).toHaveLength(1);
        expect(result[0].scheduled_date).toBe('2026-08-02');
        // The embedded count becomes progress; the embeds themselves do not leak into the row.
        expect(result[0].completed_sessions).toBe(2);
        expect(result[0]).not.toHaveProperty('roast_sessions');
        expect(result[0]).not.toHaveProperty('roast_day_plans');
    });

    it('starts every lookup at once — no lookup waits on another', async () => {
        let resolveRules = () => {};
        vi.mocked(recurrenceRuleApi.listActive).mockReturnValueOnce(
            new Promise((resolve) => {
                resolveRules = () => resolve([]);
            }),
        );
        const tables: string[] = [];
        let resolvePlans: (result: Result) => void = () => {};
        from.mockImplementation((table: string) => {
            tables.push(table);
            if (table === 'roast_day_plans') {
                return thenable(
                    new Promise((resolve) => {
                        resolvePlans = resolve;
                    }),
                );
            }
            return thenable({ data: [], error: null });
        });

        const pending = listForDateRange('user-1', '2026-07-19', '2026-08-02');
        // Day plans, recurrence exceptions, one-off batches — all sent before any of them resolves.
        expect(tables).toEqual(['roast_day_plans', 'roast_plan_batches', 'roast_plan_batches']);
        resolveRules();
        resolvePlans({ data: [], error: null });
        await pending;
        expect(tables).toEqual(['roast_day_plans', 'roast_plan_batches', 'roast_plan_batches']);
    });
});

describe('listForDateRange recurrence upper bound', () => {
    const rule = (until: string | null) =>
        ({
            id: 'r1',
            rrule: 'FREQ=WEEKLY',
            dtstart: '2027-01-03',
            until,
            bean_name: 'Kenya',
            bean_id: null,
            blend_id: null,
            batch_type: 'single',
            batch_size_kg: 5,
            target_roasted_kg: 5,
            yield_pct: 0.85,
            machine_id: null,
            roast_profile_id: null,
            notes: null,
            green_lot: null,
            created_at: '2027-01-01T00:00:00Z',
            updated_at: '2027-01-01T00:00:00Z',
        }) as never;

    async function datesFor(until: string | null, start: string, end: string) {
        vi.mocked(recurrenceRuleApi.listActive).mockResolvedValue([rule(until)]);
        from.mockImplementation(() => thenable({ data: [], error: null }));
        const result = await listForDateRange('user-1', start, end);
        return result.map((b) => b.scheduled_date);
    }

    beforeEach(() => {
        from.mockReset();
        vi.mocked(recurrenceRuleApi.listActive).mockReset();
    });

    it('does not expand past the requested end date when until lies beyond it', async () => {
        expect(await datesFor('2027-01-31', '2027-01-10', '2027-01-10')).toEqual(['2027-01-10']);
    });

    it('keeps an until inside the range inclusive', async () => {
        expect(await datesFor('2027-01-17', '2027-01-03', '2027-01-31')).toEqual([
            '2027-01-03',
            '2027-01-10',
            '2027-01-17',
        ]);
    });

    it('is unchanged for a rule without until', async () => {
        expect(await datesFor(null, '2027-01-10', '2027-01-24')).toEqual(['2027-01-10', '2027-01-17', '2027-01-24']);
    });
});
