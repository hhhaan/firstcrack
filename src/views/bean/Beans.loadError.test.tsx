// @vitest-environment jsdom

import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Beans } from './Beans';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const beansQuery = vi.hoisted(() => ({
    data: undefined as { id: string; name: string; archived_at: string | null }[] | undefined,
    isLoading: false,
    isError: false,
}));

vi.mock('@entities/organization', () => ({ useActiveWorkspace: () => ({ workspaceOwnerId: 'owner-1' }) }));
vi.mock('@entities/bean/queries', () => ({
    useBeans: () => beansQuery,
    useDeleteBean: () => ({ mutate: vi.fn() }),
    useUpdateBean: () => ({ mutate: vi.fn() }),
}));
vi.mock('@entities/bean-stock-event', () => ({ recomputeInventoryAlerts: vi.fn() }));
vi.mock('@entities/product-stock-event', () => ({ prefetchProductStock: vi.fn() }));
vi.mock('@entities/roasted-stock-event', () => ({ prefetchRoastedStock: vi.fn() }));
vi.mock('@features/active-roast', () => ({ useRoastingStore: { getState: () => ({}) } }));
vi.mock('@features/blend-roasted', () => ({ BlendRoastedModal: () => null }));
vi.mock('@shared/lib/features', () => ({ FEATURE: {}, useFeature: () => false }));
vi.mock('@shared/store/catalog-visibility', () => ({
    useCatalogVisibility: () => ({ hidden: new Set<string>(), setHidden: vi.fn() }),
}));
vi.mock('@widgets/add-bean-modal/ui/AddBeanModal', () => ({ AddBeanModal: () => null }));
vi.mock('@widgets/add-blend-modal', () => ({ AddBlendModal: () => null }));
vi.mock('@widgets/bean-detail/ui/BeanDetail', () => ({ BeanDetail: () => null }));
vi.mock('@widgets/bean-list/ui/BeanList', () => ({
    BeanList: ({ beans }: { beans: { name: string }[] }) => beans.map((bean) => bean.name).join(','),
}));
vi.mock('@widgets/blend-list/ui/BlendList', () => ({ BlendList: () => null }));
vi.mock('@widgets/products-table', () => ({ ProductsTable: () => null }));
vi.mock('./model/useGreenInventoryAssets', () => ({
    useGreenInventoryAssets: () => ({
        summary: { totalAssetValue: 0, unevaluatedCount: 0, byBeanId: {} },
        stockSummaries: {},
        isLoading: false,
        isError: false,
    }),
}));
vi.mock('./ui/RoastedInventoryTab', () => ({ RoastedInventoryTab: () => null }));
vi.mock('./ui/InventoryLocked', () => ({ InventoryLocked: () => null }));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'en' } }),
}));

describe('Beans list read', () => {
    let host: HTMLDivElement;
    let root: Root;

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        beansQuery.data = undefined;
        beansQuery.isLoading = false;
        beansQuery.isError = false;
    });

    const render = async () => {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        const client = new QueryClient();
        await act(async () => {
            root.render(createElement(QueryClientProvider, { client }, createElement(Beans)));
        });
    };

    const buttonLabels = () => [...host.querySelectorAll('button')].map((button) => button.textContent);

    it('shows a load error, not the empty state and its add button, when the first read failed', async () => {
        beansQuery.isError = true;
        await render();

        expect(host.textContent).toContain('dashboard.inventoryLoadFailed');
        expect(host.querySelector('[role="alert"]')).not.toBeNull();
        expect(host.textContent).not.toContain('beans.empty.title');
        expect(buttonLabels()).not.toContain('beans.addBean');
    });

    it('keeps the empty state with its add button when the read succeeded with no beans', async () => {
        beansQuery.data = [];
        await render();

        expect(host.textContent).toContain('beans.empty.title');
        expect(buttonLabels()).toContain('beans.addBean');
        expect(host.textContent).not.toContain('dashboard.inventoryLoadFailed');
    });

    it('keeps showing cached beans when a background refetch fails', async () => {
        beansQuery.data = [{ id: 'b1', name: 'Ethiopia Guji', archived_at: null }];
        beansQuery.isError = true;
        await render();

        expect(host.textContent).toContain('Ethiopia Guji');
        expect(host.textContent).not.toContain('dashboard.inventoryLoadFailed');
        expect(host.textContent).not.toContain('beans.empty.title');
    });
});
