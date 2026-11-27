import { describe, expect, it, vi } from 'vitest';
import { beanStockEventApi } from './api';

const { from } = vi.hoisted(() => ({ from: vi.fn() }));
vi.mock('@shared/lib/supabase', () => ({ supabase: { from } }));

const BEAN = '11111111-1111-4111-8111-111111111111';
const event = {
    user_id: 'owner',
    bean_id: BEAN,
    delta_grams: 500,
    event_type: 'purchase' as const,
    reference_id: 'ref-1',
};

const insertResult = (result: { data: unknown; error: unknown }) => ({
    insert: () => ({ select: () => ({ single: async () => result }) }),
});
const selectResult = (result: { data: unknown; error: unknown }, eq = vi.fn()) => {
    const chain = {
        select: () => chain,
        eq: (...args: unknown[]) => {
            eq(...args);
            return chain;
        },
        single: async () => result,
    };
    return chain;
};

describe('beanStockEventApi.insert retry', () => {
    it('returns the committed row when a retry repeats its reference_id', async () => {
        const committed = { id: 'evt-1', ...event };
        const eq = vi.fn();
        from.mockReturnValueOnce(insertResult({ data: null, error: { code: '23505', message: 'duplicate key' } }));
        from.mockReturnValueOnce(selectResult({ data: committed, error: null }, eq));

        await expect(beanStockEventApi.insert(event)).resolves.toEqual(committed);
        expect(eq).toHaveBeenCalledWith('reference_id', 'ref-1');
        expect(eq).toHaveBeenCalledWith('bean_id', BEAN);
    });

    it('still throws other insert errors', async () => {
        const error = { code: '42501', message: 'denied' };
        from.mockReturnValueOnce(insertResult({ data: null, error }));
        await expect(beanStockEventApi.insert(event)).rejects.toBe(error);
    });
});
