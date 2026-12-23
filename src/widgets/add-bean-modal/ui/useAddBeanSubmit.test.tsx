// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type BeanForm, EMPTY_BEAN_FORM } from '../lib/schema';
import { useAddBeanSubmit } from './useAddBeanSubmit';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const m = vi.hoisted(() => ({ create: vi.fn(), update: vi.fn(), insert: vi.fn() }));
vi.mock('@entities/bean/queries', () => ({
    useCreateBean: () => ({ mutateAsync: m.create, isPending: false }),
    useUpdateBean: () => ({ mutateAsync: m.update, isPending: false }),
}));
vi.mock('@entities/bean-stock-event', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@entities/bean-stock-event')>()),
    useInsertStockEvent: () => ({ mutateAsync: m.insert, isPending: false }),
}));

type Params = Parameters<typeof useAddBeanSubmit>[0];
const BEAN = { id: 'bean-1', cost_per_kg: null } as Params['existingBeans'][number];

const mount = async (overrides: Partial<Params>) => {
    const onClose = vi.fn();
    const params: Params = {
        userId: 'owner',
        tab: 'restock',
        selectedBeanId: 'bean-1',
        restockAmount: '10',
        restockCost: '',
        adjustType: 'adjustment',
        adjustSign: '+',
        adjustAmount: '',
        adjustNote: '',
        existingBeans: [BEAN],
        initialData: null,
        onClose,
        ...overrides,
    };
    let submit: (form: BeanForm) => Promise<void> = async () => {};
    function Probe(props: Params) {
        submit = useAddBeanSubmit(props).handleSubmit;
        return null;
    }
    const root = createRoot(document.createElement('div'));
    const qc = new QueryClient();
    const render = async (p: Params) => {
        await act(async () => {
            root.render(
                <QueryClientProvider client={qc}>
                    <Probe {...p} />
                </QueryClientProvider>,
            );
        });
    };
    await render(params);
    return {
        onClose,
        submit: (form: BeanForm = EMPTY_BEAN_FORM) => act(() => submit(form)),
        rerender: (p: Partial<Params>) => render({ ...params, ...p }),
        unmount: () => act(() => root.unmount()),
    };
};

const referenceIds = () => m.insert.mock.calls.map(([e]) => (e as { reference_id: string }).reference_id);

describe('useAddBeanSubmit retry', () => {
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
    ])('records the received calendar date in %s', async (timezone, now, expectedDate) => {
        vi.stubEnv('TZ', timezone);
        vi.useFakeTimers({ toFake: ['Date'] });
        vi.setSystemTime(new Date(now));
        m.create.mockResolvedValue(BEAN);
        const modal = await mount({ tab: 'new' });
        try {
            await modal.submit({ ...EMPTY_BEAN_FORM, name: 'Kenya', stock: '0' });
            expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ purchase_date: expectedDate }));
            expect(modal.onClose).toHaveBeenCalledOnce();
        } finally {
            modal.unmount();
        }
    });

    it('retries a failed restock with the same reference_id, then starts fresh after success', async () => {
        m.insert.mockRejectedValueOnce(new Error('response lost'));
        const modal = await mount({});

        await modal.submit();
        expect(modal.onClose).not.toHaveBeenCalled();
        await modal.submit();
        expect(modal.onClose).toHaveBeenCalledOnce();
        await modal.submit();

        const [first, retry, next] = referenceIds();
        expect(retry).toBe(first);
        expect(next).not.toBe(first);
    });

    it('uses a new reference_id when the amount changes before the retry', async () => {
        m.insert.mockRejectedValueOnce(new Error('response lost'));
        const modal = await mount({});
        await modal.submit();
        await modal.rerender({ restockAmount: '12' });
        await modal.submit();

        const [first, second] = referenceIds();
        expect(second).not.toBe(first);
    });

    it('reuses the bean it already created when the opening stock insert failed', async () => {
        const created = { id: 'bean-new', cost_per_kg: null };
        m.create.mockResolvedValue(created);
        m.update.mockResolvedValue(created);
        m.insert.mockRejectedValueOnce(new Error('response lost'));
        const modal = await mount({ tab: 'new' });
        const form = { ...EMPTY_BEAN_FORM, name: 'Kenya', stock: '5' };

        await modal.submit(form);
        await modal.submit({ ...form, name: 'Kenya AA' });

        expect(m.create).toHaveBeenCalledOnce();
        expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'bean-new', name: 'Kenya AA' }));
        expect(m.insert.mock.calls.map(([e]) => (e as { bean_id: string }).bean_id)).toEqual(['bean-new', 'bean-new']);
        const [first, retry] = referenceIds();
        expect(retry).toBe(first);
        expect(modal.onClose).toHaveBeenCalledOnce();
    });

    it('sends the same client bean id when retrying a create whose response was lost', async () => {
        m.create
            .mockRejectedValueOnce(new Error('response lost'))
            .mockResolvedValueOnce({ id: 'x', cost_per_kg: null });
        const modal = await mount({ tab: 'new' });
        const form = { ...EMPTY_BEAN_FORM, name: 'Kenya', stock: '0' };

        await modal.submit(form);
        await modal.submit(form);
        await modal.submit(form);

        const ids = m.create.mock.calls.map(([bean]) => (bean as { id: string }).id);
        expect(ids[0]).toEqual(expect.any(String));
        expect(ids[1]).toBe(ids[0]);
        expect(ids[2]).not.toBe(ids[0]);
    });

    it('saves the supplier on create and edit, and clears a blank one', async () => {
        m.create.mockResolvedValue({ id: 'bean-new', cost_per_kg: null });
        const created = await mount({ tab: 'new' });
        await created.submit({ ...EMPTY_BEAN_FORM, name: 'Kenya', vendor: ' Coffee Libre ' });
        expect(m.create).toHaveBeenCalledWith(expect.objectContaining({ vendor: 'Coffee Libre' }));

        m.update.mockResolvedValue(BEAN);
        const edited = await mount({ tab: 'edit', initialData: BEAN });
        await edited.submit({ ...EMPTY_BEAN_FORM, name: 'Kenya', vendor: '  ' });
        expect(m.update).toHaveBeenCalledWith(expect.objectContaining({ id: 'bean-1', vendor: null }));
    });
});
