// @vitest-environment jsdom

import { type OrderWithLines, orderKeys } from '@entities/order';
import { type OrderDispatch, orderDispatchKeys } from '@entities/order-dispatch';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { OrdersTab } from './OrdersTab';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const { invalidateQueries, orderRows, dispatches, useOrderDispatches } = vi.hoisted(() => ({
    useOrderDispatches: vi.fn(),
    invalidateQueries: vi.fn(async () => undefined),
    orderRows: [] as OrderWithLines[],
    dispatches: [] as OrderDispatch[],
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@tanstack/react-query', () => ({ useQueryClient: () => ({ invalidateQueries }) }));
vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'user-1', isWorkspaceReady: true }),
}));
vi.mock('@entities/order', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@entities/order')>();
    return {
        ...actual,
        useOrdersPaginated: () => ({ data: { data: orderRows, total: orderRows.length }, isLoading: false }),
    };
});
vi.mock('@entities/order-dispatch', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@entities/order-dispatch')>();
    return {
        ...actual,
        useOrderDispatches: (...args: unknown[]) => {
            useOrderDispatches(...args);
            return { data: dispatches };
        },
    };
});
vi.mock('@features/order-status', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@features/order-status')>()),
    useBulkCancelOrders: () => ({ mutate: vi.fn(), isPending: false }),
    useBulkFulfillOrders: () => ({ mutate: vi.fn(), isPending: false }),
    useCancelOrder: () => ({ mutate: vi.fn(), isPending: false }),
    useFulfillOrder: () => ({ mutate: vi.fn(), isPending: false }),
}));
vi.mock('@features/dispatch-order', () => ({ DispatchModal: () => null }));
vi.mock('@features/map-channel-product', () => ({ LinkOrderLineModal: () => null }));
vi.mock('@widgets/add-order-modal', () => ({ AddOrderModal: () => null }));
vi.mock('@widgets/roasting-requirements-card', () => ({ RoastingRequirementsCard: () => null }));
vi.mock('@tauri-apps/plugin-dialog', () => ({ confirm: vi.fn() }));

describe('OrdersTab refresh', () => {
    let host: HTMLDivElement;
    let root: Root;

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        invalidateQueries.mockClear();
        orderRows.length = 0;
        dispatches.length = 0;
    });

    it('asks for dispatches of the orders on the page only', async () => {
        orderRows.push({ id: 'order-1', order_lines: [] } as unknown as OrderWithLines);
        orderRows.push({ id: 'order-2', order_lines: [] } as unknown as OrderWithLines);
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(async () => root.render(createElement(OrdersTab)));
        expect(useOrderDispatches).toHaveBeenLastCalledWith('user-1', ['order-1', 'order-2']);
    });

    it('reloads the order list, roast demand, and dispatch badges', async () => {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(async () => {
            root.render(createElement(OrdersTab));
        });

        const button = [...host.querySelectorAll('button')].find((el) =>
            el.textContent?.includes('orders.order.refresh'),
        );
        expect(button).toBeTruthy();

        await act(async () => {
            button?.click();
        });

        expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: orderKeys.all('user-1') });
        expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: orderKeys.requirements('user-1') });
        expect(invalidateQueries).toHaveBeenCalledWith({ queryKey: orderDispatchKeys.all('user-1') });
    });
    it.each([
        {
            status: 'paid',
            dispatch: 'failed',
            fulfilled: true,
            first: 'orders.dispatch.status.failed',
            tone: 'text-danger-text',
            icon: true,
        },
        {
            status: 'paid',
            dispatch: 'sent',
            fulfilled: true,
            first: 'orders.dispatch.delayed',
            tone: 'text-warning',
            icon: true,
        },
        {
            status: 'paid',
            dispatch: 'confirmed',
            fulfilled: true,
            first: 'orders.order.fulfilled',
            tone: 'text-success-text',
            icon: true,
        },
        {
            status: 'cancelled',
            dispatch: null,
            fulfilled: true,
            first: 'orders.status.cancelled',
            tone: 'text-danger-text',
            icon: false,
        },
        {
            status: 'paid',
            dispatch: null,
            fulfilled: false,
            first: 'orders.status.paid',
            tone: 'text-palette-blue',
            icon: false,
        },
        {
            status: 'delivered',
            dispatch: null,
            fulfilled: false,
            first: 'orders.status.delivered',
            tone: 'text-success-text',
            icon: true,
        },
        {
            status: 'shipped',
            dispatch: null,
            fulfilled: false,
            first: 'orders.status.shipped',
            tone: 'text-success-text',
            icon: false,
        },
        {
            status: 'refunded',
            dispatch: null,
            fulfilled: true,
            first: 'orders.status.refunded',
            tone: 'text-danger-text',
            icon: false,
        },
        {
            status: 'pending',
            dispatch: 'pending',
            fulfilled: false,
            first: 'orders.status.pending',
            tone: 'text-palette-lavender',
            icon: false,
        },
    ])('prioritizes dispatch attention without changing $status / $dispatch semantics', async (example) => {
        orderRows.push({
            id: 'order-1',
            platform: 'naver',
            status: example.status,
            ordered_at: '2026-12-13T00:00:00Z',
            fulfilled_at: example.fulfilled ? '2026-12-13T01:00:00Z' : null,
            buyer_name: 'Test buyer',
            order_lines: [],
        } as unknown as OrderWithLines);
        if (example.dispatch) {
            dispatches.push({
                order_id: 'order-1',
                status: example.dispatch,
                sent_at: new Date(Date.now() - 31 * 60 * 1000).toISOString(),
            } as OrderDispatch);
        }
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(async () => root.render(createElement(OrdersTab)));

        const statuses = host.querySelector('tbody tr')?.children[5]?.firstElementChild;
        const first = statuses?.firstElementChild;
        expect(first?.textContent).toBe(example.first);
        expect(first?.classList.contains(example.tone)).toBe(true);
        expect(Boolean(first?.querySelector('svg'))).toBe(example.icon);
        const completedOrder =
            !['cancelled', 'refunded'].includes(example.status) &&
            (example.fulfilled || example.status === 'delivered');
        expect(statuses?.querySelectorAll('.lucide-circle-check')).toHaveLength(
            Number(completedOrder) + Number(example.dispatch === 'confirmed'),
        );

        if (example.fulfilled && !['cancelled', 'refunded'].includes(example.status)) {
            const fulfilled = [...(statuses?.children ?? [])].find((el) => el.textContent === 'orders.order.fulfilled');
            expect(fulfilled?.classList.contains('text-success-text')).toBe(true);
            expect(fulfilled?.querySelector('.lucide-circle-check')?.getAttribute('aria-hidden')).toBe('true');
        }
        if (example.dispatch === 'confirmed') {
            expect(statuses?.lastElementChild?.classList.contains('text-success-text')).toBe(true);
            expect(statuses?.lastElementChild?.querySelector('.lucide-circle-check')?.getAttribute('aria-hidden')).toBe(
                'true',
            );
        }
    });
});
