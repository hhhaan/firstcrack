import { describe, expect, it, vi } from 'vitest';
import { mapRoastedStockRecord, roastedStockEventApi } from './api';

const fromMock = vi.fn();

vi.mock('@shared/lib/supabase', () => ({
    supabase: { from: (...args: unknown[]) => fromMock(...args) },
}));

describe('mapRoastedStockRecord', () => {
    it('maps rpc jsonb to typed summaries', () => {
        const raw = {
            'bean:b1': { grams: 8400, has_estimate: false },
            'blend:x1': { grams: 2000, has_estimate: true },
        };
        expect(mapRoastedStockRecord(raw)).toEqual({
            'bean:b1': { grams: 8400, hasEstimate: false },
            'blend:x1': { grams: 2000, hasEstimate: true },
        });
    });

    it('handles null/malformed input', () => {
        expect(mapRoastedStockRecord(null)).toEqual({});
        expect(mapRoastedStockRecord({ 'bean:b1': {} })).toEqual({ 'bean:b1': { grams: 0, hasEstimate: false } });
    });
});

describe('roastedStockEventApi.listByItem', () => {
    const mockChain = (rows: unknown[]) => {
        const chain: Record<string, ReturnType<typeof vi.fn>> = {};
        for (const k of ['select', 'eq', 'order']) chain[k] = vi.fn(() => chain);
        chain.limit = vi.fn(() => Promise.resolve({ data: rows, error: null }));
        fromMock.mockReturnValueOnce(chain);
        return chain;
    };

    it('reads only the bean ledger, newest first, limited', async () => {
        const chain = mockChain([{ id: 'ev-1' }]);
        await expect(roastedStockEventApi.listByItem('bean', 'b1', 20)).resolves.toEqual([{ id: 'ev-1' }]);
        expect(fromMock).toHaveBeenLastCalledWith('roasted_stock_events');
        expect(chain.eq.mock.calls).toEqual([['bean_id', 'b1']]);
        expect(chain.order).toHaveBeenCalledWith('created_at', { ascending: false });
        expect(chain.limit).toHaveBeenCalledWith(20);
    });

    it('reads only the blend ledger for a blend', async () => {
        const chain = mockChain([]);
        await roastedStockEventApi.listByItem('blend', 'x1');
        expect(chain.eq.mock.calls).toEqual([['blend_id', 'x1']]);
    });
});
