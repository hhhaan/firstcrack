// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { ProductionPlanModal } from './ProductionPlanModal';

const mutateAsync = vi.hoisted(() => vi.fn());
const show = vi.hoisted(() => vi.fn());

vi.mock('@entities/bean', () => ({ useBeans: () => ({ data: [{ id: 'eth', name: 'Ethiopia' }] }) }));
vi.mock('@entities/roast-profile', () => ({
    useRoastProfiles: () => ({ data: [{ id: 'light', name: 'Light', batch_size_kg: 5 }] }),
}));
vi.mock('@entities/organization', () => ({ useActiveWorkspace: () => ({ workspaceOwnerId: 'owner-1' }) }));
vi.mock('@entities/order', () => ({
    useRoastingRequirements: () => ({
        isLoading: false,
        data: {
            products: [],
            beans: [
                {
                    bean_id: 'eth',
                    roast_profile_id: 'light',
                    roasted_grams_needed: 13000,
                    green_grams_needed: 15294,
                    open_roasted_grams: 13000,
                    open_green_grams: 15294,
                    planned_roasted_grams: 0,
                    green_available: 10000,
                },
            ],
            unmapped: { lines: 1, orders: 1 },
        },
    }),
}));
vi.mock('@entities/plan', () => ({
    useCreateOrderProductionPlan: () => ({ mutateAsync, isPending: false }),
    orderProductionPlanErrorCode: (e: { message?: string }) =>
        e.message === 'production_already_planned' ? 'production_already_planned' : null,
}));
vi.mock('@shared/store/toast', () => ({ useToastStore: { getState: () => ({ show }) } }));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, opts?: Record<string, unknown>) => (opts?.count != null ? `${key}:${opts.count}` : key),
    }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const render = (onClose = vi.fn()) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => root.render(createElement(ProductionPlanModal, { open: true, onClose })));
    return { host, root, onClose };
};

const submit = async () => {
    const form = document.querySelector('form');
    await act(async () => {
        form?.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        await new Promise((r) => setTimeout(r, 0));
    });
};

afterEach(() => {
    mutateAsync.mockReset();
    show.mockReset();
    document.body.replaceChildren();
});

it('drafts equal batches and submits them for the chosen date', async () => {
    mutateAsync.mockResolvedValue({
        plan_id: 'p',
        plan_date: '2099-01-05',
        batches: [{ batch_count: 4 }],
        allocations: 2,
    });
    const { root, onClose } = render();

    expect(document.body.textContent).toContain('orders.productionPlan.unmapped:1');
    // 15.294 kg green at a 5 kg profile weight → 4 × 3.9 kg, 13.26 kg output, shortage flagged.
    const [count, size] = [...document.querySelectorAll<HTMLInputElement>('input[type="number"]')];
    expect([count?.value, size?.value]).toEqual(['4', '3.9']);
    expect(document.body.textContent).toContain('13.26 kg');
    expect(document.querySelector('.text-danger')?.textContent).toBe('orders.productionPlan.inStock');

    const date = document.querySelector<HTMLInputElement>('#production-plan-date');
    act(() => {
        const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        setter?.call(date, '2099-01-05');
        date?.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await submit();

    expect(mutateAsync).toHaveBeenCalledTimes(1);
    const arg = mutateAsync.mock.calls[0]?.[0];
    expect(arg.date).toBe('2099-01-05');
    expect(arg.batches).toEqual([
        {
            bean_id: 'eth',
            roast_profile_id: 'light',
            batch_count: 4,
            batch_size_kg: 3.9,
            yield_pct: 0.85,
            green_lot: '',
        },
    ]);
    expect(typeof arg.requestId).toBe('string');
    expect(show).toHaveBeenCalledWith('orders.productionPlan.created:4', 'success');
    expect(onClose).toHaveBeenCalled();

    act(() => root.unmount());
});

it('keeps the request id for a retry and shows the server reason', async () => {
    mutateAsync
        .mockRejectedValueOnce(new Error('network'))
        .mockRejectedValueOnce(new Error('production_already_planned'));
    const { root, onClose } = render();

    await submit();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe('network');
    await submit();
    expect(document.querySelector('[role="alert"]')?.textContent).toBe(
        'orders.productionPlan.err.production_already_planned',
    );
    const [first, second] = mutateAsync.mock.calls.map((c) => c[0].requestId);
    expect(second).toBe(first);
    expect(onClose).not.toHaveBeenCalled();

    act(() => root.unmount());
});
