// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ProductsTable } from './ProductsTable';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const productsQuery = vi.hoisted(() => ({
    data: undefined as { id: string; name: string; sku: string | null; is_active: boolean }[] | undefined,
    isLoading: false,
    isError: false,
}));

vi.mock('@entities/organization', () => ({ useActiveWorkspace: () => ({ workspaceOwnerId: 'owner-1' }) }));
vi.mock('@entities/bean/queries', () => ({ useBeans: () => ({ data: [] }) }));
vi.mock('@entities/blend', () => ({ useBlends: () => ({ data: [] }) }));
vi.mock('@entities/product', () => ({
    useProducts: () => productsQuery,
    useDeleteProduct: () => ({ mutateAsync: vi.fn() }),
    useUpdateProduct: () => ({ mutate: vi.fn() }),
}));
vi.mock('@entities/product-stock-event', () => ({
    useProductStock: () => ({ data: {}, isError: false, isFetching: false }),
    useProductStockEvents: () => ({ data: [], isLoading: false, isError: false }),
}));
vi.mock('@features/adjust-stock', () => ({ AdjustStockModal: () => null }));
vi.mock('@features/map-channel-product', () => ({ MapChannelProductModal: () => null }));
vi.mock('@features/package-product', () => ({
    usePackageProduct: () => ({ packageProduct: vi.fn(), isPending: false }),
}));
vi.mock('@widgets/add-product-modal', () => ({ AddProductModal: () => null }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('ProductsTable list read', () => {
    let host: HTMLDivElement;
    let root: Root;

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        productsQuery.data = undefined;
        productsQuery.isLoading = false;
        productsQuery.isError = false;
    });

    const render = async () => {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(async () => {
            root.render(createElement(ProductsTable, { form: null, onFormChange: vi.fn() }));
        });
    };

    it('shows a load error, not the empty state and its create button, when the first read failed', async () => {
        productsQuery.isError = true;
        await render();

        expect(host.textContent).toContain('dashboard.inventoryLoadFailed');
        expect(host.querySelector('[role="alert"]')).not.toBeNull();
        expect(host.textContent).not.toContain('inventory.products.empty');
        expect(host.textContent).not.toContain('orders.product.newTitle');
    });

    it('keeps the empty state with its create button when the read succeeded with no products', async () => {
        productsQuery.data = [];
        await render();

        expect(host.textContent).toContain('inventory.products.empty');
        expect(host.textContent).toContain('orders.product.newTitle');
        expect(host.textContent).not.toContain('dashboard.inventoryLoadFailed');
    });

    it('keeps showing cached products when a background refetch fails', async () => {
        productsQuery.data = [{ id: 'p1', name: 'House Blend 200g', sku: 'HB-200', is_active: true }];
        productsQuery.isError = true;
        await render();

        expect(host.textContent).toContain('House Blend 200g');
        expect(host.textContent).not.toContain('dashboard.inventoryLoadFailed');
        expect(host.textContent).not.toContain('inventory.products.empty');
    });
});
