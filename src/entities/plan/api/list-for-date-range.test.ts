import type { RecurrenceRule } from '@shared/types/database.types';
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
    for (const m of ['select', 'eq', 'gte', 'lte', 'not', 'is', 'in', 'order', 'range', 'or']) {
        q[m] = vi.fn(() => q);
    }
    // biome-ignore lint/suspicious/noThenProperty: supabase builder is a thenable by design — mock mirrors it
    q.then = (resolve: (r: Result) => unknown, reject: (e: unknown) => unknown) =>
        Promise.resolve(result).then(resolve, reject);
    return q;
}

const rule = (id: string, until: string | null = null): RecurrenceRule => ({
    id,
    until,
    user_id: 'owner',
    status: 'active',
    rrule: 'FREQ=WEEKLY',
    dtstart: '2026-07-06',
    bean_name: id,
    bean_id: null,
    blend_id: null,
    batch_type: 'Single Origin',
    batch_size_kg: 5,
    target_roasted_kg: 10,
    yield_pct: 0.8,
    machine_id: null,
    roast_profile_id: null,
    green_lot: '',
    notes: '',
    created_at: '2026-07-01',
    updated_at: '2026-07-01',
});

const exception = (ruleId: string, originalDate: string, scheduledDate = originalDate) => ({
    id: `batch-${ruleId}`,
    plan_id: 'plan',
    recurrence_rule_id: ruleId,
    original_date: originalDate,
    scheduled_date: scheduledDate,
    exception_type: 'modified',
    bean_name: `Edited ${ruleId}`,
    order_index: 0,
    roast_sessions: [{ count: 3 }],
    roast_day_plans: { user_id: 'owner' },
});

function mockRange(rules: RecurrenceRule[], rows: unknown[]) {
    vi.mocked(recurrenceRuleApi.listActive).mockResolvedValue(rules);
    const exceptionQuery = thenable({ data: rows, error: null });
    from.mockReturnValueOnce(thenable({ data: [], error: null }))
        .mockReturnValueOnce(exceptionQuery)
        .mockReturnValueOnce(thenable({ data: [], error: null }));
    return exceptionQuery;
}

describe('recurring batches in a requested workspace/date range', () => {
    beforeEach(() => {
        from.mockReset();
        vi.mocked(recurrenceRuleApi.listActive).mockReset();
    });

    it('keeps same-day exceptions attached to their own rule, preserving IDs and progress', async () => {
        mockRange([rule('a'), rule('b')], [exception('b', '2026-07-06'), exception('a', '2026-07-06')]);
        const rows = await listForDateRange('owner', '2026-07-06', '2026-07-06');
        expect(rows.map((row) => row.id).sort()).toEqual(['batch-a', 'batch-b']);
        expect(rows.every((row) => row.completed_sessions === 3)).toBe(true);
        expect(rows.every((row) => !('roast_day_plans' in row))).toBe(true);
    });

    it('honors a rule ending inside the requested range', async () => {
        mockRange([rule('a', '2026-07-13')], []);
        const rows = await listForDateRange('owner', '2026-07-06', '2026-07-27');
        expect(rows.map((row) => row.scheduled_date)).toEqual(['2026-07-06', '2026-07-13']);
    });

    it('reads original OR scheduled dates inside the selected workspace so moves suppress the old occurrence', async () => {
        const q = mockRange([rule('a')], [exception('a', '2026-07-06', '2026-07-20')]);
        const rows = await listForDateRange('owner', '2026-07-06', '2026-07-06');
        expect(q.select).toHaveBeenCalledWith('*, roast_sessions(count), roast_day_plans!inner(user_id)');
        expect(q.eq).toHaveBeenCalledWith('roast_day_plans.user_id', 'owner');
        expect(q.or).toHaveBeenCalledWith(
            'and(original_date.gte.2026-07-06,original_date.lte.2026-07-06),and(scheduled_date.gte.2026-07-06,scheduled_date.lte.2026-07-06)',
        );
        expect(rows).toEqual([]);
    });

    it('includes a moved-in concrete batch after the rule has ended', async () => {
        mockRange([rule('a', '2026-07-13')], [exception('a', '2026-07-13', '2026-07-20')]);
        const rows = await listForDateRange('owner', '2026-07-20', '2026-07-20');
        expect(rows).toMatchObject([
            {
                id: 'batch-a',
                scheduled_date: '2026-07-20',
                original_date: '2026-07-13',
                completed_sessions: 3,
                rrule: 'FREQ=WEEKLY',
            },
        ]);
    });

    it('keeps moved-in rows once and hides cancelled exceptions', async () => {
        mockRange(
            [{ ...rule('a'), dtstart: '2026-06-22' }, rule('b')],
            [
                exception('a', '2026-06-29', '2026-07-06'),
                { ...exception('a', '2026-07-06'), id: 'cancelled-a', exception_type: 'cancelled' },
                { ...exception('b', '2026-07-06'), exception_type: 'cancelled' },
            ],
        );
        const rows = await listForDateRange('owner', '2026-07-06', '2026-07-06');
        expect(rows.map((row) => row.id)).toEqual(['batch-a']);
    });

    it.each([
        { status: 'pending', count: 0, visible: false },
        { status: 'pending', count: 1, visible: true },
        { status: 'in-progress', count: 0, visible: true },
        { status: 'done', count: 0, visible: true },
        { status: 'skipped', count: 0, visible: true },
    ])('applies a series cutoff without hiding saved progress: $status/$count', async ({ status, count, visible }) => {
        mockRange(
            [rule('a', '2026-07-13')],
            [
                {
                    ...exception('a', '2026-07-20'),
                    status,
                    roast_sessions: [{ count }],
                },
            ],
        );
        const rows = await listForDateRange('owner', '2026-07-20', '2026-07-20');
        expect(rows.map((row) => row.id)).toEqual(visible ? ['batch-a'] : []);
    });

    it('keeps an untouched earlier occurrence moved past the cutoff', async () => {
        mockRange(
            [rule('a', '2026-07-13')],
            [
                {
                    ...exception('a', '2026-07-13', '2026-07-20'),
                    status: 'pending',
                    roast_sessions: [{ count: 0 }],
                },
            ],
        );
        const rows = await listForDateRange('owner', '2026-07-20', '2026-07-20');
        expect(rows.map((row) => row.id)).toEqual(['batch-a']);
    });

    it('suppresses an untouched later original even when moved before the cutoff', async () => {
        mockRange(
            [rule('a', '2026-07-13')],
            [
                {
                    ...exception('a', '2026-07-20', '2026-07-06'),
                    status: 'pending',
                    roast_sessions: [{ count: 0 }],
                },
            ],
        );
        const rows = await listForDateRange('owner', '2026-07-06', '2026-07-13');
        expect(rows.map((row) => row.id)).toEqual(['a:2026-07-06', 'a:2026-07-13']);
    });

    it('omits a cancelled occurrence without hiding normal sibling dates', async () => {
        mockRange([rule('a')], [{ ...exception('a', '2026-07-13'), exception_type: 'cancelled' }]);
        const rows = await listForDateRange('owner', '2026-07-06', '2026-07-20');
        expect(rows.map((row) => row.scheduled_date)).toEqual(['2026-07-06', '2026-07-20']);
        expect(rows.every((row) => row.recurrence_rule_id === 'a' && row.completed_sessions === 0)).toBe(true);
    });

    it('propagates an exception read error instead of rendering virtual duplicates', async () => {
        vi.mocked(recurrenceRuleApi.listActive).mockResolvedValue([rule('a')]);
        const error = new Error('offline');
        from.mockReturnValueOnce(thenable({ data: [], error: null }))
            .mockReturnValueOnce(thenable({ data: null, error }))
            .mockReturnValueOnce(thenable({ data: [], error: null }));
        await expect(listForDateRange('owner', '2026-07-06', '2026-07-06')).rejects.toBe(error);
    });
});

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
