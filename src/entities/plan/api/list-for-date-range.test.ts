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

describe('listForDateRange recurring batches', () => {
    const rule = (patch: object) => ({
        id: 'rule-a',
        rrule: 'FREQ=DAILY',
        dtstart: '2026-08-01',
        until: null,
        bean_name: 'Kenya',
        target_weight_grams: 1000,
        target_sessions: 1,
        ...patch,
    });
    const exception = (patch: object) => ({
        id: 'x',
        plan_id: 'plan-1',
        scheduled_date: '2026-08-02',
        original_date: '2026-08-02',
        recurrence_rule_id: 'rule-a',
        exception_type: 'cancelled',
        bean_name: 'Kenya',
        order_index: 0,
        roast_sessions: [{ count: 0 }],
        roast_day_plans: { user_id: 'user-1' },
        ...patch,
    });
    const load = async (rules: object[], exceptions: object[]) => {
        const exceptionQuery = thenable({ data: exceptions, error: null });
        from.mockReset();
        from.mockReturnValueOnce(thenable({ data: [], error: null }))
            .mockReturnValueOnce(exceptionQuery)
            .mockReturnValueOnce(thenable({ data: [], error: null }));
        vi.mocked(recurrenceRuleApi.listActive).mockResolvedValue(rules as never);
        const rows = await listForDateRange('user-1', '2026-08-01', '2026-08-03');
        return { rows, exceptionQuery };
    };

    it('never expands past the visible range, whatever `until` says', async () => {
        const { rows } = await load([rule({ until: '9999-12-31' }), rule({ id: 'rule-b', until: '2026-08-02' })], []);
        expect(rows.filter((r) => r.recurrence_rule_id === 'rule-a')).toHaveLength(3);
        expect(rows.filter((r) => r.recurrence_rule_id === 'rule-b')).toHaveLength(2);
    });

    it('skips an unusable rule and keeps the others', async () => {
        const { rows } = await load([rule({ rrule: 'FREQ=SECONDLY' }), rule({ id: 'rule-b' })], []);
        expect(new Set(rows.map((r) => r.recurrence_rule_id))).toEqual(new Set(['rule-b']));
    });

    it('applies an exception only to its own rule', async () => {
        const { rows } = await load([rule({}), rule({ id: 'rule-b' })], [exception({})]);
        const dates = (id: string) => rows.filter((r) => r.recurrence_rule_id === id).map((r) => r.scheduled_date);
        expect(dates('rule-a')).toEqual(['2026-08-01', '2026-08-03']);
        expect(dates('rule-b')).toEqual(['2026-08-01', '2026-08-02', '2026-08-03']);
    });

    it('reads exceptions of this workspace only and does not leak the embed', async () => {
        const { rows, exceptionQuery } = await load([rule({})], [exception({ exception_type: 'modified' })]);
        expect(exceptionQuery.eq).toHaveBeenCalledWith('roast_day_plans.user_id', 'user-1');
        for (const row of rows) expect(row).not.toHaveProperty('roast_day_plans');
    });
});
