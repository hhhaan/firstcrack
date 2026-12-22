// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { RoastingRequirementsCard } from './RoastingRequirementsCard';

const BEAN = 'bean-1';

const requirements = vi.hoisted(() => ({ current: { products: [], beans: [] } as unknown }));

vi.mock('@entities/bean', () => ({
    useBeans: () => ({ data: [{ id: BEAN, name: 'Ethiopia' }] }),
}));

vi.mock('@entities/order', () => ({
    useRoastingRequirements: () => ({ data: requirements.current, isLoading: false }),
}));

vi.mock('@features/packaging-work-order', () => ({ PackagingModal: () => null }));

vi.mock('@features/production-plan', () => ({
    ProductionPlanModal: () => null,
    plannedSurplus: () => [],
}));

vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'user-1' }),
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const row = (roastProfileId: string, needed: number, available: number) => ({
    bean_id: BEAN,
    roast_profile_id: roastProfileId,
    roasted_grams_needed: 0,
    green_grams_needed: needed,
    green_available: available,
});

const render = () => {
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() => root.render(createElement(RoastingRequirementsCard)));
    return { host, root };
};

afterEach(() => {
    requirements.current = { products: [], beans: [] };
    document.body.replaceChildren();
});

it('sums the shortfall across profiles and compares it to the single stock', () => {
    requirements.current = { products: [], beans: [row('p1', 4000, 5000), row('p2', 4000, 5000)] };
    const { host, root } = render();

    const cells = [...host.querySelectorAll('tbody tr')].map((tr) =>
        [...tr.querySelectorAll('td')].map((td) => td.textContent),
    );
    expect(cells).toEqual([['Ethiopia', '8.00 kg', '—', '5.00 kg']]);
    expect(host.querySelector('td:last-child')?.className).toContain('text-danger');

    act(() => root.unmount());
});

it('keeps the default color when the single need fits the stock', () => {
    requirements.current = { products: [], beans: [row('p1', 4000, 5000)] };
    const { host, root } = render();

    const available = host.querySelector('td:last-child');
    expect(available?.textContent).toBe('5.00 kg');
    expect(available?.className).not.toContain('text-danger');

    act(() => root.unmount());
});

it('keeps a fully planned bean visible with its planned output', () => {
    requirements.current = {
        products: [],
        beans: [{ ...row('p1', 0, 5000), planned_roasted_grams: 3400 }],
        unmapped: { lines: 2, orders: 1 },
    };
    const { host, root } = render();

    const cells = [...host.querySelectorAll('tbody td')].map((td) => td.textContent);
    expect(cells).toEqual(['Ethiopia', '0.00 kg', '3.40 kg', '5.00 kg']);
    expect(host.textContent).toContain('orders.requirements.unmapped');
    // Nothing left to plan: the planning entry is disabled.
    expect(host.querySelector('button')?.disabled).toBe(true);

    act(() => root.unmount());
});
