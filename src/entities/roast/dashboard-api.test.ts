/**
 * Drives shipped roastSessionApi dashboard methods (CQ-R6 path).
 * Asserts API surface used by features/dashboard-summary — no raw supabase in the feature.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

const fromMock = vi.fn();

vi.mock('@shared/lib/supabase', () => ({
    supabase: {
        from: (...args: unknown[]) => fromMock(...args),
    },
}));

// Import after mock
const { roastSessionApi } = await import('./api');

function mockSelectChain(data: unknown[] = []) {
    const terminal = Promise.resolve({ data, error: null });
    const chain: Record<string, unknown> = {};
    const self = () => chain;
    for (const k of ['select', 'eq', 'gte', 'order', 'lt', 'lte', 'range', 'single']) {
        chain[k] = vi.fn(self);
    }
    // Return a real Promise so await works without a custom thenable property name
    Object.assign(chain, {
        // biome-ignore lint/suspicious/noThenProperty: intentional thenable mock for supabase builder
        then: terminal.then.bind(terminal),
        catch: terminal.catch.bind(terminal),
    });
    fromMock.mockReturnValue(chain);
}

describe('roastSessionApi dashboard reads', () => {
    beforeEach(() => {
        fromMock.mockReset();
        mockSelectChain([]);
    });

    it('exposes listCompletedDashboard used by dashboard widget compose', async () => {
        expect(typeof roastSessionApi.listCompletedDashboard).toBe('function');
        const rows = await roastSessionApi.listCompletedDashboard('user-1', '2026-01-01T00:00:00.000Z');
        expect(Array.isArray(rows)).toBe(true);
        expect(fromMock).toHaveBeenCalledWith('roast_sessions');
        const chain = fromMock.mock.results[0]?.value as { select: { mock: { calls: unknown[][] } } };
        expect(String(chain.select.mock.calls[0]?.[0])).toContain('events');
    });

    it('exposes listCompletedWeightsSince for monthly chart series', async () => {
        expect(typeof roastSessionApi.listCompletedWeightsSince).toBe('function');
        const rows = await roastSessionApi.listCompletedWeightsSince('user-1', '2025-07-01T00:00:00.000Z');
        expect(Array.isArray(rows)).toBe(true);
        expect(fromMock).toHaveBeenCalledWith('roast_sessions');
    });

    it('stops listCompletedWeightsSince before untilIso', async () => {
        await roastSessionApi.listCompletedWeightsSince(
            'user-1',
            '2025-08-01T00:00:00.000Z',
            '2025-10-01T00:00:00.000Z',
        );
        const chain = fromMock.mock.results[0]?.value as { lt: { mock: { calls: unknown[][] } } };
        expect(chain.lt.mock.calls[0]).toEqual(['roasted_at', '2025-10-01T00:00:00.000Z']);
    });

    describe('past the PostgREST row cap', () => {
        // Emulates max_rows = 1000: a request returns at most 1000 rows of its range.
        function mockPagedChain(all: unknown[]) {
            const requests: Array<[number, number]> = [];
            fromMock.mockImplementation(() => {
                let from = 0;
                let to = 999;
                const chain: Record<string, unknown> = {};
                for (const k of ['select', 'eq', 'gte', 'lt', 'order']) chain[k] = vi.fn(() => chain);
                chain.range = vi.fn((f: number, t: number) => {
                    from = f;
                    to = t;
                    requests.push([f, t]);
                    return chain;
                });
                // biome-ignore lint/suspicious/noThenProperty: intentional thenable mock for supabase builder
                chain.then = (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) =>
                    Promise.resolve({ data: all.slice(from, Math.min(to + 1, from + 1000)), error: null }).then(
                        res,
                        rej,
                    );
                return chain;
            });
            return requests;
        }
        const rows = (n: number) =>
            Array.from({ length: n }, (_, i) => ({ id: `id-${i}`, roasted_at: `t-${i}`, weight_grams: 1000 }));

        const readers = [
            ['listCompletedWeightsSince', () => roastSessionApi.listCompletedWeightsSince('u', '2026-01-01T00:00:00Z')],
            ['listCompletedDashboard', () => roastSessionApi.listCompletedDashboard('u', '2026-01-01T00:00:00Z')],
        ] as const;

        for (const [name, read] of readers) {
            it(`${name} returns all 1500 rows in order`, async () => {
                const all = rows(1500);
                mockPagedChain(all);
                expect(await read()).toEqual(all);
            });

            it(`${name} stops after one extra request on exactly 1000 rows`, async () => {
                const all = rows(1000);
                const requests = mockPagedChain(all);
                expect(await read()).toEqual(all);
                expect(requests).toEqual([
                    [0, 999],
                    [1000, 1999],
                ]);
            });

            it(`${name} returns [] when empty`, async () => {
                mockPagedChain([]);
                expect(await read()).toEqual([]);
            });

            it(`${name} breaks ties on id so pages are stable`, async () => {
                mockPagedChain(rows(3));
                await read();
                const chain = fromMock.mock.results[0]?.value as { order: { mock: { calls: unknown[][] } } };
                expect(chain.order.mock.calls.map((c) => c[0])).toEqual(['roasted_at', 'id']);
            });
        }
    });
});
