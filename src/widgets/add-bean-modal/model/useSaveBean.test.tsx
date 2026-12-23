// @vitest-environment jsdom
import type { Bean } from '@shared/types/database.types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type BeanForm, beanFormValues } from '../lib/schema';
import { useSaveBean } from './useSaveBean';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), insert: vi.fn() }));
vi.mock('@entities/bean/queries', () => ({
    useCreateBean: () => ({ mutateAsync: m.create }),
    useUpdateBean: () => ({ mutateAsync: m.update }),
}));
vi.mock('@entities/bean-stock-event', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@entities/bean-stock-event')>()),
    useInsertStockEvent: () => ({ mutateAsync: m.insert }),
}));

const BEAN = { id: 'bean-1', cost_per_kg: null } as Bean;
const NEW: BeanForm = { ...beanFormValues(null), name: 'Kenya', stock: '5' };

const mount = async (bean: Bean | null = null) => {
    const onClose = vi.fn();
    const onAdded = vi.fn();
    let save: (form: BeanForm) => Promise<void> = async () => {};
    function Probe() {
        save = useSaveBean({ userId: 'owner', bean, onAdded, onClose }).save;
        return null;
    }
    await act(async () => {
        createRoot(document.createElement('div')).render(
            <QueryClientProvider client={new QueryClient()}>
                <Probe />
            </QueryClientProvider>,
        );
    });
    return { onClose, onAdded, save: (form: BeanForm) => act(() => save(form)) };
};

const inserted = () => m.insert.mock.calls.map(([event]) => event as Record<string, unknown>);

describe('useSaveBean', () => {
    beforeEach(() => {
        for (const fn of Object.values(m)) fn.mockReset();
        m.insert.mockResolvedValue({});
    });

    afterEach(() => {
        vi.useRealTimers();
        vi.unstubAllEnvs();
    });

    it.each([
        ['Asia/Seoul', '2026-12-13T16:05:00Z', '2026-12-14'],
        ['America/Los_Angeles', '2026-12-14T07:05:00Z', '2026-12-13'],
        ['Asia/Seoul', '2026-12-31T16:05:00Z', '2027-01-01'],
        ['UTC', '2026-12-14T00:05:00Z', '2026-12-14'],
    ])('records the local received date by default in %s', async (timezone, now, expectedDate) => {
        vi.stubEnv('TZ', timezone);
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(now));
        m.create.mockResolvedValue({ id: 'bean-new', cost_per_kg: null });
        const modal = await mount();
        await modal.save({ ...beanFormValues(null), name: 'Kenya' });
        expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ purchase_date: expectedDate }));
        expect(modal.onClose).toHaveBeenCalledOnce();
    });

    it('reuses the bean it already created when the opening stock insert failed', async () => {
        const created = { id: 'bean-new', cost_per_kg: null };
        m.create.mockResolvedValue(created);
        m.update.mockResolvedValue(created);
        m.insert.mockRejectedValueOnce(new Error('response lost'));
        const modal = await mount();

        await modal.save(NEW);
        expect(modal.onClose).not.toHaveBeenCalled();
        await modal.save({ ...NEW, name: 'Kenya AA' });

        expect(m.create).toHaveBeenCalledOnce();
        expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'bean-new', name: 'Kenya AA' }));
        const [first, retry] = inserted();
        expect(first).toMatchObject({ bean_id: 'bean-new', delta_grams: 5000, event_type: 'purchase' });
        expect(retry.reference_id).toBe(first.reference_id);
        expect(modal.onAdded).toHaveBeenCalledExactlyOnceWith(created);
        expect(modal.onClose).toHaveBeenCalledOnce();
    });

    it('sends the same client bean id when retrying a create whose response was lost', async () => {
        m.create
            .mockRejectedValueOnce(new Error('response lost'))
            .mockResolvedValueOnce({ id: 'x', cost_per_kg: null });
        const modal = await mount();
        const form = { ...NEW, stock: '' };

        await modal.save(form);
        await modal.save(form);
        await modal.save(form);

        const ids = m.create.mock.calls.map(([bean]) => (bean as { id: string }).id);
        expect(ids[0]).toEqual(expect.any(String));
        expect(ids[1]).toBe(ids[0]);
        expect(ids[2]).not.toBe(ids[0]);
        expect(m.insert).not.toHaveBeenCalled();
    });

    it('books a past purchase on its own day, and today at the server time', async () => {
        m.create.mockResolvedValue({ id: 'bean-new', cost_per_kg: 12000 });
        const modal = await mount();
        await modal.save({ ...NEW, costPerKg: '12,000', purchasedOn: new Date(2026, 0, 5) });
        await modal.save({ ...NEW, purchasedOn: new Date() });

        expect(m.create.mock.calls[0][0]).toMatchObject({ purchase_date: '2026-01-05', cost_per_kg: 12000 });
        const [past, today] = inserted();
        expect(past).toMatchObject({ created_at: new Date(2026, 0, 5, 12).toISOString(), cost_per_kg: 12000 });
        expect(today).not.toHaveProperty('created_at');
    });

    it('edits only the bean fields: no stock entry, bag size and purchase date untouched', async () => {
        m.update.mockResolvedValue(BEAN);
        const modal = await mount(BEAN);
        await modal.save({ ...beanFormValues(BEAN), name: 'Kenya', vendor: '  ' });

        const [patch] = m.update.mock.calls[0];
        expect(patch).toMatchObject({ id: 'bean-1', name: 'Kenya', vendor: null });
        expect(patch).not.toHaveProperty('capacity_grams');
        expect(patch).not.toHaveProperty('purchase_date');
        expect(m.insert).not.toHaveBeenCalled();
    });

    it('trims the supplier on create', async () => {
        m.create.mockResolvedValue({ id: 'bean-new', cost_per_kg: null });
        const modal = await mount();
        await modal.save({ ...NEW, vendor: ' Coffee Libre ' });
        expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ vendor: 'Coffee Libre' }));
    });
});
