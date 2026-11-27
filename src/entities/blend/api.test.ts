import { beforeEach, describe, expect, it, vi } from 'vitest';

type QueryChain = {
    select: ReturnType<typeof vi.fn>;
    insert: ReturnType<typeof vi.fn>;
    eq: ReturnType<typeof vi.fn>;
    is: ReturnType<typeof vi.fn>;
    update: ReturnType<typeof vi.fn>;
    order: ReturnType<typeof vi.fn>;
    single: ReturnType<typeof vi.fn>;
};

const from = vi.fn();
const rpc = vi.fn();

vi.mock('@shared/lib/supabase', () => ({
    supabase: {
        from: (...args: unknown[]) => from(...args),
        rpc: (...args: unknown[]) => rpc(...args),
    },
}));

import { blendApi } from './api';

const fields = { name: 'House', description: null };

const components = [{ bean_id: 'b1', ratio_pct: 100 }];

/** Supabase builder: chainable methods + awaitable (Promise with methods). */
function chainable(result: { data: unknown; error: unknown }): QueryChain & Promise<{ data: unknown; error: unknown }> {
    const resolved = Promise.resolve(result);
    const q = resolved as QueryChain & Promise<{ data: unknown; error: unknown }>;
    q.select = vi.fn(() => q);
    q.insert = vi.fn(() => q);
    q.eq = vi.fn(() => q);
    q.is = vi.fn(() => q);
    q.update = vi.fn(() => q);
    q.order = vi.fn(() => q);
    q.single = vi.fn(() => Promise.resolve(result));
    return q;
}

describe('blendApi.create / update', () => {
    beforeEach(() => {
        from.mockReset();
        rpc.mockReset();
    });

    it('creates the blend and its components in one save_blend call', async () => {
        const full = { id: 'blend-1', name: 'House', blend_components: [{ bean_id: 'b1', ratio_pct: 100 }] };
        rpc.mockResolvedValueOnce({ data: 'blend-1', error: null });
        const getQ = chainable({ data: full, error: null });
        from.mockReturnValueOnce(getQ);

        await expect(blendApi.create('u1', fields, components)).resolves.toEqual(full);
        expect(rpc).toHaveBeenCalledWith('save_blend', {
            p_blend_id: null,
            p_user_id: 'u1',
            p_name: 'House',
            p_description: null,
            p_components: [{ bean_id: 'b1', ratio_pct: 100 }],
        });
        expect(from).toHaveBeenCalledTimes(1);
        expect(getQ.eq).toHaveBeenCalledWith('id', 'blend-1');
    });

    it('writes nothing else when save_blend fails, so no empty blend is left', async () => {
        const err = { message: 'unique_bean_per_blend', code: '23505' };
        rpc.mockResolvedValueOnce({ data: null, error: err });

        await expect(blendApi.create('u1', fields, components)).rejects.toEqual(err);
        expect(from).not.toHaveBeenCalled();
    });

    it('updates through the same save_blend call with the blend id', async () => {
        rpc.mockResolvedValueOnce({ data: 'blend-1', error: null });
        from.mockReturnValueOnce(chainable({ data: { id: 'blend-1' }, error: null }));

        await blendApi.update('blend-1', 'u1', { name: 'House', description: 'daily' }, components);
        expect(rpc).toHaveBeenCalledWith(
            'save_blend',
            expect.objectContaining({ p_blend_id: 'blend-1', p_description: 'daily' }),
        );
    });
});

describe('blendApi.listNamesUsingBean', () => {
    beforeEach(() => {
        from.mockReset();
    });

    it('returns sorted names of the non-archived blends that contain the bean', async () => {
        const q = chainable({ data: [{ blends: { name: 'Zeta' } }, { blends: { name: 'Alpha' } }], error: null });
        from.mockReturnValueOnce(q);

        await expect(blendApi.listNamesUsingBean('b1')).resolves.toEqual(['Alpha', 'Zeta']);
        expect(from).toHaveBeenCalledWith('blend_components');
        expect(q.select).toHaveBeenCalledWith('blends!inner(name)');
        expect(q.eq).toHaveBeenCalledWith('bean_id', 'b1');
        expect(q.is).toHaveBeenCalledWith('blends.archived_at', null);
    });

    it('throws instead of reporting no blends when the read fails', async () => {
        const err = { message: 'network' };
        from.mockReturnValueOnce(chainable({ data: null, error: err }));
        await expect(blendApi.listNamesUsingBean('b1')).rejects.toEqual(err);
    });
});

describe('blendApi.delete / restore', () => {
    beforeEach(() => {
        from.mockReset();
        rpc.mockReset();
    });

    it.each(['archived', 'deleted'] as const)('returns %s from remove_blend', async (outcome) => {
        rpc.mockResolvedValueOnce({ data: outcome, error: null });
        await expect(blendApi.delete('blend-1')).resolves.toBe(outcome);
        expect(rpc).toHaveBeenCalledWith('remove_blend', { p_blend_id: 'blend-1' });
    });

    it('restores through restore_blend', async () => {
        rpc.mockResolvedValueOnce({ data: null, error: null });
        await blendApi.restore('blend-1');
        expect(rpc).toHaveBeenCalledWith('restore_blend', { p_blend_id: 'blend-1' });
    });
});
