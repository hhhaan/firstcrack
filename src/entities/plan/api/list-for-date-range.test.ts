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

import type { RecurrenceRule } from '@shared/types/database.types';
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

describe('listForDateRange recurrence exceptions', () => {
    const RULE_A = 'rule-a';
    const RULE_B = 'rule-b';

    const rule = (id: string, bean: string, dtstart: string, until: string | null) =>
        ({
            id,
            rrule: 'FREQ=DAILY',
            dtstart,
            until,
            bean_name: bean,
            bean_id: `bean-${bean}`,
            blend_id: null,
            batch_type: 'Single Origin',
            batch_size_kg: 5,
            target_roasted_kg: 4,
            yield_pct: 0.8,
            machine_id: null,
            roast_profile_id: null,
            notes: '',
            green_lot: '',
            created_at: '',
            updated_at: '',
        }) as unknown as RecurrenceRule;

    const exception = (
        id: string,
        ruleId: string,
        bean: string,
        date: string,
        extra: { status?: string; sessions?: number; scheduled_date?: string } = {},
    ) => ({
        id,
        plan_id: `plan-${date}`,
        recurrence_rule_id: ruleId,
        original_date: date,
        scheduled_date: extra.scheduled_date ?? date,
        exception_type: 'modified',
        bean_name: bean,
        bean_id: `bean-${bean}`,
        batch_size_kg: 6,
        target_roasted_kg: 4,
        batch_count: 1,
        order_index: 0,
        status: extra.status ?? 'pending',
        roast_sessions: [{ count: extra.sessions ?? 0 }],
    });

    function mockRows(rules: RecurrenceRule[], exceptions: unknown[]) {
        vi.mocked(recurrenceRuleApi.listActive).mockResolvedValue(rules);
        from.mockReset();
        from
            // roast_day_plans
            .mockReturnValueOnce(thenable({ data: [], error: null }))
            // exception rows
            .mockReturnValueOnce(thenable({ data: exceptions, error: null }))
            // one-off batches
            .mockReturnValueOnce(thenable({ data: [], error: null }));
    }

    it('matches each modified occurrence to its own rule when two rules share a date', async () => {
        mockRows(
            [rule(RULE_A, 'Kenya', '2026-12-01', null), rule(RULE_B, 'Brazil', '2026-12-01', null)],
            [
                exception('ex-a', RULE_A, 'Kenya', '2026-12-20', { status: 'in-progress', sessions: 1 }),
                exception('ex-b', RULE_B, 'Brazil', '2026-12-20'),
            ],
        );

        const rows = await listForDateRange('user-1', '2026-12-20', '2026-12-20');

        expect(rows.map((r) => r.id).sort()).toEqual(['ex-a', 'ex-b']);
        expect(rows.find((r) => r.id === 'ex-a')?.completed_sessions).toBe(1);
    });

    // "This and following" ends the old rule the day before (until) and starts a new rule.
    const splitRules = () => [
        rule(RULE_A, 'Kenya', '2026-12-01', '2026-12-19'),
        rule(RULE_B, 'Kenya', '2026-12-20', null),
    ];

    it('drops an untouched edited occurrence of a rule that was cut before its date', async () => {
        mockRows(splitRules(), [exception('ex-old', RULE_A, 'Kenya', '2026-12-23')]);

        const rows = await listForDateRange('user-1', '2026-12-09', '2026-12-23');

        expect(rows.filter((r) => r.scheduled_date === '2026-12-23').map((r) => r.recurrence_rule_id)).toEqual([
            RULE_B,
        ]);
    });

    it.each([
        ['done', { status: 'done' }],
        ['skipped', { status: 'skipped' }],
        ['started', { status: 'in-progress' }],
        ['with a linked session', { status: 'pending', sessions: 1 }],
    ])('keeps a %s occurrence of a cut rule as history', async (_label, extra) => {
        mockRows(splitRules(), [exception('ex-old', RULE_A, 'Kenya', '2026-12-23', extra)]);

        const rows = await listForDateRange('user-1', '2026-12-09', '2026-12-23');

        expect(rows.filter((r) => r.scheduled_date === '2026-12-23').map((r) => r.id)).toEqual([
            'ex-old',
            `${RULE_B}:2026-12-23`,
        ]);
    });

    it('keeps edited and moved occurrences inside the rule range', async () => {
        mockRows(
            [rule(RULE_A, 'Kenya', '2026-12-01', '2026-12-19')],
            [
                exception('ex-edit', RULE_A, 'Kenya', '2026-12-15'),
                exception('ex-moved', RULE_A, 'Kenya', '2026-12-19', { scheduled_date: '2026-12-22' }),
            ],
        );

        const rows = await listForDateRange('user-1', '2026-12-15', '2026-12-22');

        expect(rows.find((r) => r.id === 'ex-edit')?.scheduled_date).toBe('2026-12-15');
        expect(rows.find((r) => r.id === 'ex-moved')?.scheduled_date).toBe('2026-12-22');
        expect(rows.filter((r) => r.recurrence_rule_id === RULE_A)).toHaveLength(5);
    });
});
