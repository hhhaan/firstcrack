import { beforeEach, describe, expect, it, vi } from 'vitest';

const { from, rpc } = vi.hoisted(() => ({ from: vi.fn(), rpc: vi.fn() }));

vi.mock('@shared/lib/supabase', () => ({
    supabase: { from, rpc },
}));

import { beanApi } from './api';

type Result = { data: unknown; error: unknown };

/** Supabase builder: every method chains, and the terminal call resolves to `result`. */
const chain = (result: Result) => {
    const q: Record<string, ReturnType<typeof vi.fn>> = {};
    for (const m of ['insert', 'update', 'select', 'eq']) q[m] = vi.fn(() => q);
    q.single = vi.fn(() => Promise.resolve(result));
    q.maybeSingle = vi.fn(() => Promise.resolve(result));
    return q;
};

const ID = '22222222-2222-4222-8222-222222222222';
const pkConflict = { code: '23505', message: 'duplicate key value violates unique constraint "beans_pkey"' };

describe('beanApi.create with a client id', () => {
    beforeEach(() => {
        from.mockReset();
    });

    it('converges on the row a lost first attempt created, writing this attempt’s fields', async () => {
        const row = { id: ID, name: 'Kenya AA' };
        const insert = chain({ data: null, error: pkConflict });
        const update = chain({ data: row, error: null });
        from.mockReturnValueOnce(insert).mockReturnValueOnce(update);

        await expect(beanApi.create({ id: ID, user_id: 'owner', name: 'Kenya AA' })).resolves.toEqual(row);
        expect(update.update).toHaveBeenCalledWith({ user_id: 'owner', name: 'Kenya AA' });
        expect(update.eq).toHaveBeenCalledWith('id', ID);
    });

    it('rethrows the conflict when no row has that id, so another unique key clashed', async () => {
        from.mockReturnValueOnce(chain({ data: null, error: pkConflict })).mockReturnValueOnce(
            chain({ data: null, error: null }),
        );
        await expect(beanApi.create({ id: ID, user_id: 'owner', name: 'Kenya' })).rejects.toBe(pkConflict);
    });

    it('does not retry a conflict on a create without a client id', async () => {
        from.mockReturnValueOnce(chain({ data: null, error: pkConflict }));
        await expect(beanApi.create({ user_id: 'owner', name: 'Kenya' })).rejects.toBe(pkConflict);
        expect(from).toHaveBeenCalledOnce();
    });
});

describe('beanApi.delete', () => {
    beforeEach(() => {
        rpc.mockReset();
    });

    it.each(['archived', 'deleted'] as const)('returns %s from remove_bean', async (outcome) => {
        rpc.mockResolvedValueOnce({ data: outcome, error: null });
        await expect(beanApi.delete(ID)).resolves.toBe(outcome);
        expect(rpc).toHaveBeenCalledWith('remove_bean', { p_bean_id: ID });
    });

    it('throws the server refusal, such as bean_in_active_blend', async () => {
        const error = { code: '23514', message: 'bean_in_active_blend' };
        rpc.mockResolvedValueOnce({ data: null, error });
        await expect(beanApi.delete(ID)).rejects.toBe(error);
    });

    it('rejects an answer that is neither outcome instead of reporting success', async () => {
        rpc.mockResolvedValueOnce({ data: null, error: null });
        await expect(beanApi.delete(ID)).rejects.toThrow('remove_bean returned null');
    });
});
