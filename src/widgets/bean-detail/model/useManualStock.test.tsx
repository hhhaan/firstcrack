// @vitest-environment jsdom
import { useToastStore } from '@shared/store/toast';
import type { Bean } from '@shared/types/database.types';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useManualStock } from './useManualStock';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = vi.hoisted(() => ({ update: vi.fn(), insert: vi.fn(), undo: vi.fn(), summary: vi.fn() }));
vi.mock('@entities/bean/queries', () => ({ useUpdateBean: () => ({ mutateAsync: m.update }) }));
vi.mock('@entities/bean-stock-event', () => ({
    beanStockEventApi: { getStockSummary: m.summary },
    useInsertStockEvent: () => ({ mutateAsync: m.insert }),
    useUndoStockEvent: () => ({ mutateAsync: m.undo }),
}));

const BEAN = { id: 'bean-1', user_id: 'owner', cost_per_kg: 10000 } as Bean;
const EVENT = { id: 'event-1' };
const today = new Date();

const mount = async () => {
    let stock = {} as ReturnType<typeof useManualStock>;
    function Probe() {
        stock = useManualStock(BEAN);
        return null;
    }
    await act(async () => createRoot(document.createElement('div')).render(<Probe />));
    const run = async (action: (s: typeof stock) => Promise<boolean>) => {
        let saved = false;
        await act(async () => {
            saved = await action(stock);
        });
        return saved;
    };
    return run;
};

const inserted = () => m.insert.mock.calls.map(([event]) => event as Record<string, unknown>);
const undo = () => act(async () => useToastStore.getState().toasts[0]?.action?.onSelect());

describe('useManualStock', () => {
    beforeEach(() => {
        for (const fn of Object.values(m)) fn.mockReset();
        m.insert.mockResolvedValue(EVENT);
        m.update.mockResolvedValue(BEAN);
        m.undo.mockResolvedValue(EVENT);
        useToastStore.setState({ toasts: [] });
    });

    it('retries a failed restock with the same reference_id, then starts fresh', async () => {
        m.insert.mockRejectedValueOnce(new Error('response lost'));
        const run = await mount();
        expect(await run((s) => s.restock(10000, 10000, today))).toBe(false);
        expect(await run((s) => s.restock(10000, 10000, today))).toBe(true);
        await run((s) => s.restock(10000, 10000, today));

        const [first, retry, next] = inserted().map((event) => event.reference_id);
        expect(retry).toBe(first);
        expect(next).not.toBe(first);
    });

    it('uses a new reference_id when the amount changes before the retry', async () => {
        m.insert.mockRejectedValueOnce(new Error('response lost'));
        const run = await mount();
        await run((s) => s.restock(10000, null, today));
        await run((s) => s.restock(12000, null, today));
        const [first, second] = inserted().map((event) => event.reference_id);
        expect(second).not.toBe(first);
    });

    it('undoes a restock and puts the old price back', async () => {
        const run = await mount();
        await run((s) => s.restock(10000, 12000, today));
        expect(m.update).toHaveBeenLastCalledWith({ id: 'bean-1', cost_per_kg: 12000 });
        await undo();
        expect(m.undo).toHaveBeenCalledExactlyOnceWith(EVENT);
        expect(m.update).toHaveBeenLastCalledWith({ id: 'bean-1', cost_per_kg: 10000 });
    });

    it('keeps the new price when the undo fails, because the purchase is still there', async () => {
        const run = await mount();
        await run((s) => s.restock(10000, 12000, today));
        m.undo.mockRejectedValueOnce(new Error('offline'));
        await undo();
        expect(m.update).toHaveBeenCalledOnce();
    });

    it('counts against the ledger as it stands now', async () => {
        m.summary.mockResolvedValue({ currentGrams: 7000 });
        const run = await mount();
        await run((s) => s.setCounted(6500, 'count'));
        expect(inserted()).toEqual([
            expect.objectContaining({ delta_grams: -500, event_type: 'adjustment', note: 'count' }),
        ]);
    });

    it('books nothing when the count already matches', async () => {
        m.summary.mockResolvedValue({ currentGrams: 6500 });
        const run = await mount();
        expect(await run((s) => s.setCounted(6500, ''))).toBe(true);
        expect(m.insert).not.toHaveBeenCalled();
    });

    it('writes off as a negative entry', async () => {
        const run = await mount();
        await run((s) => s.writeOff(300, ''));
        expect(inserted()).toEqual([expect.objectContaining({ delta_grams: -300, event_type: 'write_off' })]);
    });
});
