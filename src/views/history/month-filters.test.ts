import { orderApi } from '@entities/order/api';
import { roastSessionApi } from '@entities/roast/api';
import { ymInRange } from '@shared/lib/sessionFilter';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { fromMock } = vi.hoisted(() => ({ fromMock: vi.fn() }));
vi.mock('@shared/lib/supabase', () => ({ supabase: { from: fromMock } }));

const sources = [
    {
        name: 'History',
        column: 'roasted_at',
        read: (fromYM?: string, toYM?: string) =>
            roastSessionApi.listPaginated({
                userId: 'owner',
                status: 'completed',
                page: 1,
                pageSize: 20,
                fromYM,
                toYM,
            }),
    },
    {
        name: 'Orders',
        column: 'ordered_at',
        read: (fromYM?: string, toYM?: string) =>
            orderApi.listPaginated({ userId: 'owner', page: 1, pageSize: 20, fromYM, toYM }),
    },
];

describe.each(sources)('$name local calendar month queries', ({ column, read }) => {
    beforeEach(() => fromMock.mockReset());

    it.each(['2026-03', '2026-11', '2026-12', '2024-02', '2023-10'])(
        'includes the same boundary records as local filtering in %s',
        async (ym) => {
            const [year, month] = ym.split('-').map(Number);
            const start = new Date(year, month - 1, 1);
            const end = new Date(year, month, 1);
            const rows = [start.getTime() - 1, start.getTime(), end.getTime() - 1, end.getTime()].map((time, id) => ({
                id,
                [column]: new Date(time).toISOString(),
            }));
            let filtered = rows;
            const chain = {
                select: vi.fn(() => chain),
                eq: vi.fn(() => chain),
                order: vi.fn(() => chain),
                range: vi.fn(() => chain),
                gte: vi.fn((key: string, iso: string) => {
                    filtered = filtered.filter((row) => Date.parse(String(row[key])) >= Date.parse(iso));
                    return chain;
                }),
                lt: vi.fn((key: string, iso: string) => {
                    filtered = filtered.filter((row) => Date.parse(String(row[key])) < Date.parse(iso));
                    return chain;
                }),
                // biome-ignore lint/suspicious/noThenProperty: Supabase query builder is thenable
                then: (resolve: (result: unknown) => unknown) =>
                    Promise.resolve({ data: filtered, count: filtered.length, error: null }).then(resolve),
            };
            fromMock.mockReturnValue(chain);
            const result = await read(ym, ym);
            expect(chain.gte).toHaveBeenCalledWith(column, start.toISOString());
            expect(chain.lt).toHaveBeenCalledWith(column, end.toISOString());
            const expected = rows.filter((row) => ymInRange(String(row[column]), ym, ym));
            expect(result.data).toEqual(expected);
            expect(result.data.map((row) => row.id)).toEqual([1, 2]);
            expect(result.total).toBe(2);
        },
    );

    it.each([
        [undefined, undefined],
        ['2026-03', undefined],
        [undefined, '2026-03'],
    ])('keeps absent bounds unbounded (%s, %s)', async (fromYM, toYM) => {
        const chain = {
            select: vi.fn(() => chain),
            eq: vi.fn(() => chain),
            order: vi.fn(() => chain),
            range: vi.fn(() => chain),
            gte: vi.fn(() => chain),
            lt: vi.fn(() => chain),
            // biome-ignore lint/suspicious/noThenProperty: Supabase query builder is thenable
            then: Promise.resolve({ data: [], count: 0, error: null }).then.bind(
                Promise.resolve({ data: [], count: 0, error: null }),
            ),
        };
        fromMock.mockReturnValue(chain);
        await read(fromYM, toYM);
        expect(chain.gte).toHaveBeenCalledTimes(fromYM ? 1 : 0);
        expect(chain.lt).toHaveBeenCalledTimes(toYM ? 1 : 0);
    });
});
