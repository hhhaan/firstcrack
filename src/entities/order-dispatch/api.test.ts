import { beforeEach, describe, expect, it, vi } from 'vitest';

const fromMock = vi.fn();

vi.mock('@shared/lib/supabase', () => ({
    supabase: {
        from: (...args: unknown[]) => fromMock(...args),
    },
}));

const { orderDispatchApi } = await import('./api');

function mockQuery(data: unknown[] = []) {
    const chain: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const k of ['select', 'eq', 'in']) chain[k] = vi.fn(() => chain);
    const terminal = Promise.resolve({ data, error: null });
    Object.assign(chain, {
        // biome-ignore lint/suspicious/noThenProperty: intentional thenable mock for supabase builder
        then: terminal.then.bind(terminal),
    });
    fromMock.mockReturnValue(chain);
    return chain;
}

describe('orderDispatchApi.listByOrders', () => {
    beforeEach(() => {
        fromMock.mockReset();
    });

    it('scopes the query to the given order ids', async () => {
        const chain = mockQuery([{ order_id: 'o1' }]);
        const rows = await orderDispatchApi.listByOrders('user-1', ['o1', 'o2']);
        expect(fromMock).toHaveBeenCalledWith('order_dispatches');
        expect(chain.eq).toHaveBeenCalledWith('user_id', 'user-1');
        expect(chain.in).toHaveBeenCalledWith('order_id', ['o1', 'o2']);
        expect(rows).toEqual([{ order_id: 'o1' }]);
    });

    it('does not query when there are no order ids', async () => {
        const rows = await orderDispatchApi.listByOrders('user-1', []);
        expect(fromMock).not.toHaveBeenCalled();
        expect(rows).toEqual([]);
    });
});
