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
    for (const k of ['select', 'eq', 'gte', 'order', 'lt', 'lte', 'range', 'single', 'limit']) {
        chain[k] = vi.fn(self);
    }
    // Return a real Promise so await works without a custom thenable property name
    Object.assign(chain, {
        // biome-ignore lint/suspicious/noThenProperty: intentional thenable mock for supabase builder
        then: terminal.then.bind(terminal),
        catch: terminal.catch.bind(terminal),
    });
    fromMock.mockReturnValue(chain);
    return chain;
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
        expect(fromMock.mock.results[0].value.limit).toHaveBeenCalledWith(5);
        expect(fromMock.mock.results[0].value.gte).toHaveBeenCalledWith('roasted_at', '2026-01-01T00:00:00.000Z');
    });

    it('scopes restored session details to their workspace owner', async () => {
        await roastSessionApi.get('owner-1', 'session-1');
        const chain = fromMock.mock.results[0]?.value as { eq: { mock: { calls: unknown[][] } } };
        expect(chain.eq.mock.calls).toEqual([
            ['id', 'session-1'],
            ['user_id', 'owner-1'],
        ]);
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
});

describe('dashboard weight pagination', () => {
    it('loads all rows beyond the server cap with stable ordering and page filters', async () => {
        fromMock.mockReset();
        const first = Array.from({ length: 1000 }, (_, i) => ({ roasted_at: '2026-01-02T00:00:00Z', weight_grams: i }));
        const last = { roasted_at: '2026-02-01T00:00:00Z', weight_grams: 2000 };
        const chains = [mockSelectChain(first), mockSelectChain([last])];
        fromMock.mockReset().mockReturnValueOnce(chains[0]).mockReturnValueOnce(chains[1]);
        const rows = await roastSessionApi.listCompletedWeightsSince('owner', 'since', 'until');
        expect(rows).toEqual([...first, last]);
        for (const chain of chains) {
            expect(chain.select).toHaveBeenCalledWith('roasted_at, weight_grams');
            expect(chain.eq).toHaveBeenCalledWith('user_id', 'owner');
            expect(chain.eq).toHaveBeenCalledWith('status', 'completed');
            expect(chain.gte).toHaveBeenCalledWith('roasted_at', 'since');
            expect(chain.lt).toHaveBeenCalledWith('roasted_at', 'until');
            expect(chain.order).toHaveBeenNthCalledWith(1, 'roasted_at', { ascending: true });
            expect(chain.order).toHaveBeenNthCalledWith(2, 'id', { ascending: true });
        }
        expect(chains[0].range).toHaveBeenCalledWith(0, 999);
        expect(chains[1].range).toHaveBeenCalledWith(1000, 1999);
    });

    it('rejects a later page failure instead of returning partial totals', async () => {
        fromMock.mockReset();
        const first = mockSelectChain(
            Array.from({ length: 1000 }, () => ({ roasted_at: '2026-01-02', weight_grams: 1000 })),
        );
        const error = new Error('offline');
        // Preserve the query builder shape on the failing page as well.
        const failed = mockSelectChain();
        Object.assign(failed, {
            // biome-ignore lint/suspicious/noThenProperty: intentional thenable mock for supabase builder
            then: Promise.resolve({ data: null, error }).then.bind(Promise.resolve({ data: null, error })),
        });
        fromMock.mockReset().mockReturnValueOnce(first).mockReturnValueOnce(failed);
        await expect(roastSessionApi.listCompletedWeightsSince('owner', 'since')).rejects.toBe(error);
    });
});
