import { beforeEach, describe, expect, it, vi } from 'vitest';

const fromMock = vi.fn();

vi.mock('@shared/lib/supabase', () => ({
    supabase: {
        from: (...args: unknown[]) => fromMock(...args),
    },
}));

const { orderApi } = await import('./api');

function mockQuery() {
    const chain: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const k of ['select', 'eq', 'order', 'range', 'in', 'not', 'is', 'or', 'gte', 'lt']) {
        chain[k] = vi.fn(() => chain);
    }
    const terminal = Promise.resolve({ data: [], count: 0, error: null });
    Object.assign(chain, {
        // biome-ignore lint/suspicious/noThenProperty: intentional thenable mock for supabase builder
        then: terminal.then.bind(terminal),
    });
    fromMock.mockReturnValue(chain);
    return chain;
}

describe('orderApi.listPaginated month filters', () => {
    beforeEach(() => {
        fromMock.mockReset();
    });

    it('sends instants of the local month boundaries, not date-only strings read as UTC', async () => {
        const chain = mockQuery();
        await orderApi.listPaginated({ userId: 'u', page: 1, pageSize: 20, fromYM: '2026-12', toYM: '2026-12' });
        expect(chain.gte).toHaveBeenCalledWith('ordered_at', new Date(2026, 11, 1).toISOString());
        expect(chain.lt).toHaveBeenCalledWith('ordered_at', new Date(2027, 0, 1).toISOString());
    });

    it('keeps the half-open range across a year end', async () => {
        const chain = mockQuery();
        await orderApi.listPaginated({ userId: 'u', page: 1, pageSize: 20, fromYM: '2026-11', toYM: '2027-01' });
        expect(chain.gte).toHaveBeenCalledWith('ordered_at', new Date(2026, 10, 1).toISOString());
        expect(chain.lt).toHaveBeenCalledWith('ordered_at', new Date(2027, 1, 1).toISOString());
    });
});
