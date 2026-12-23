// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BlendList } from './BlendList';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const blendsQuery = vi.hoisted(() => ({
    data: undefined as
        | { id: string; name: string; archived_at: string | null; blend_components: never[] }[]
        | undefined,
    isLoading: false,
    isError: false,
}));

vi.mock('@entities/organization', () => ({ useActiveWorkspace: () => ({ workspaceOwnerId: 'owner-1' }) }));
vi.mock('@entities/blend', () => ({
    useBlends: () => blendsQuery,
    useDeleteBlend: () => ({ mutate: vi.fn() }),
    useRestoreBlend: () => ({ mutate: vi.fn() }),
}));
vi.mock('@entities/bean-stock-event', () => ({ useBeanStockSummaries: () => ({ data: {} }) }));
vi.mock('@entities/roasted-stock-event', () => ({ useRoastedStock: () => ({ data: undefined }) }));
vi.mock('@shared/lib/features', () => ({ FEATURE: {}, useFeature: () => false }));
vi.mock('@widgets/blend-list/ui/BlendCard', () => ({
    BlendCard: ({ blend }: { blend: { name: string } }) => blend.name,
}));
vi.mock('@widgets/blend-detail/ui/BlendDetail', () => ({ BlendDetail: () => null }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('BlendList list read', () => {
    let host: HTMLDivElement;
    let root: Root;

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        blendsQuery.data = undefined;
        blendsQuery.isLoading = false;
        blendsQuery.isError = false;
    });

    const render = async () => {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(async () => {
            root.render(
                createElement(BlendList, {
                    hasBeans: true,
                    onAddOpen: vi.fn(),
                    onNeedBeans: vi.fn(),
                    onEditOpen: vi.fn(),
                }),
            );
        });
    };

    it('shows a load error, not the empty state and its add button, when the first read failed', async () => {
        blendsQuery.isError = true;
        await render();

        expect(host.textContent).toContain('dashboard.inventoryLoadFailed');
        expect(host.querySelector('[role="alert"]')).not.toBeNull();
        expect(host.textContent).not.toContain('beans.blend.empty');
        expect(host.textContent).not.toContain('beans.blend.addBlend');
    });

    it('keeps the empty state with its add button when the read succeeded with no blends', async () => {
        blendsQuery.data = [];
        await render();

        expect(host.textContent).toContain('beans.blend.empty');
        expect(host.textContent).toContain('beans.blend.addBlend');
        expect(host.textContent).not.toContain('dashboard.inventoryLoadFailed');
    });

    it('keeps showing cached blends when a background refetch fails', async () => {
        blendsQuery.data = [{ id: 'bl1', name: 'House Espresso', archived_at: null, blend_components: [] }];
        blendsQuery.isError = true;
        await render();

        expect(host.textContent).toContain('House Espresso');
        expect(host.textContent).not.toContain('dashboard.inventoryLoadFailed');
        expect(host.textContent).not.toContain('beans.blend.empty');
    });
});
