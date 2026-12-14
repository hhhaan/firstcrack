// @vitest-environment jsdom

import { useNavigationStore } from '@shared/store/navigation';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { History } from './History';
import { useHistoryFilterStore } from './hooks/useHistoryFilters';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

// 11 completed roasts, newest first: s-1 … s-11.
const sessions = Array.from({ length: 11 }, (_, index) => ({
    id: `s-${index + 1}`,
    user_id: 'owner-1',
    status: 'completed',
    roasted_at: `2026-01-${String(11 - index).padStart(2, '0')}T00:00:00Z`,
    events: [],
    beans: { name: `Bean ${index + 1}`, origin: 'Ethiopia' },
    roast_profiles: null,
})) as unknown as RoastSessionWithRelations[];

const paginatedCalls = vi.hoisted(() => [] as Array<{ page?: number; pageSize?: number }>);
// While set, a newly requested page answers with the previous page's rows, like React Query's placeholder data.
const slowPage = vi.hoisted(() => ({ on: false, shown: 1 }));

vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner-1', isWorkspaceReady: true }),
}));
vi.mock('@entities/roast', () => ({
    useDeleteRoastSession: () => ({ mutateAsync: vi.fn() }),
    useRefreshRoastSessions: () => vi.fn(),
    useRoastSession: () => ({ data: null, isLoading: false, isSuccess: false, isError: false, error: null }),
    useRoastSessionFilterMeta: () => ({ data: sessions }),
    useRoastSessions: () => ({ data: sessions, isLoading: false, isError: false }),
    useRoastSessionsPaginated: (params: { page: number; pageSize: number }) => {
        paginatedCalls.push(params);
        const isPlaceholderData = slowPage.on && params.page !== slowPage.shown;
        if (!slowPage.on) slowPage.shown = params.page;
        const start = (slowPage.shown - 1) * params.pageSize;
        return {
            data: { data: sessions.slice(start, start + params.pageSize), total: sessions.length },
            isLoading: false,
            isError: false,
            isPlaceholderData,
        };
    },
}));
vi.mock('@entities/roast-profile', () => ({
    useCreateRoastProfile: () => ({ mutateAsync: vi.fn() }),
    useRoastProfiles: () => ({ data: [], isSuccess: true }),
    useSetProfileReference: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));
vi.mock('@features/export-xlsx', () => ({ useExportXlsx: () => ({ exportSessions: vi.fn(), exporting: false }) }));
vi.mock('@widgets/new-profile-modal', () => ({ NewProfileModal: () => null }));
vi.mock('@widgets/session-compare/ui/SessionCompareModal', () => ({ SessionCompareModal: () => null }));
vi.mock('./ui/HistorySessionDetail', () => ({
    HistorySessionDetail: ({
        session,
        nav,
        onBack,
    }: {
        session: { id: string };
        nav?: { position: number; total: number; onPrev?: () => void; onNext?: () => void };
        onBack: () => void;
    }) =>
        createElement(
            'div',
            null,
            createElement('output', null, `${session.id} ${nav ? `${nav.position}/${nav.total}` : 'no-nav'}`),
            createElement('button', { type: 'button', onClick: nav?.onPrev, disabled: !nav?.onPrev }, 'prev'),
            createElement('button', { type: 'button', onClick: nav?.onNext, disabled: !nav?.onNext }, 'next'),
            createElement('button', { type: 'button', onClick: onBack }, 'back'),
        ),
}));
vi.mock('./ui/HistoryTable', () => ({
    HistoryTable: ({
        sessions: rows,
        page,
        onRowClick,
        onPageSizeChange,
    }: {
        sessions: Array<{ id: string }>;
        page: number;
        onRowClick: (id: string) => void;
        onPageSizeChange: (size: number) => void;
    }) =>
        createElement(
            'div',
            null,
            createElement('output', null, `page ${page}`),
            createElement('button', { type: 'button', onClick: () => onPageSizeChange(10) }, 'size-10'),
            ...rows.map((row) =>
                createElement('button', { key: row.id, type: 'button', onClick: () => onRowClick(row.id) }, row.id),
            ),
        ),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('History detail prev/next and kept filters', () => {
    let host: HTMLDivElement;
    let root: Root;

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        paginatedCalls.length = 0;
        slowPage.on = false;
        slowPage.shown = 1;
        useHistoryFilterStore.setState(useHistoryFilterStore.getInitialState(), true);
        useNavigationStore.setState(useNavigationStore.getInitialState(), true);
    });

    const render = async () => {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(async () => {
            root.render(createElement(History));
        });
    };
    const click = async (name: string) => {
        const button = [...host.querySelectorAll('button')].find((el) => el.textContent === name);
        await act(async () => {
            button?.click();
        });
    };
    const shown = () => host.querySelector('output')?.textContent;
    const disabled = (name: string) =>
        [...host.querySelectorAll('button')].find((el) => el.textContent === name)?.disabled;

    it('steps across a server page edge and lands Back on the page of the open record', async () => {
        await render();
        await click('size-10');
        await click('s-10');
        expect(shown()).toBe('s-10 10/11');

        await click('next');
        expect(paginatedCalls[paginatedCalls.length - 1]).toMatchObject({ page: 2, pageSize: 10 });
        expect(shown()).toBe('s-11 11/11');
        expect(disabled('next')).toBe(true);

        await click('prev');
        expect(shown()).toBe('s-10 10/11');
        await click('prev');
        expect(shown()).toBe('s-9 9/11');

        await click('next');
        await click('next');
        await click('back');
        expect(shown()).toBe('page 2');
    });

    it('stays on the open record with both buttons off until the next page arrives', async () => {
        await render();
        await click('size-10');
        await click('s-10');

        slowPage.on = true;
        await click('next');
        expect(shown()).toBe('s-10 11/11');
        expect(disabled('prev')).toBe(true);
        expect(disabled('next')).toBe(true);

        slowPage.on = false;
        await act(async () => {
            root.render(createElement(History));
        });
        expect(shown()).toBe('s-11 11/11');
        expect(disabled('prev')).toBe(false);
    });

    it('has no neighbour before the first record', async () => {
        await render();
        await click('s-1');
        expect(shown()).toBe('s-1 1/11');
        expect(disabled('prev')).toBe(true);
        expect(disabled('next')).toBe(false);
    });

    it('offers no prev/next for a batch opened from a profile', async () => {
        useNavigationStore.getState().openHistoryBatch('s-3', 'profile-1');
        await render();
        expect(shown()).toBe('s-3 no-nav');
    });

    it('keeps the page size after leaving and reopening the screen, per workspace', async () => {
        await render();
        await click('size-10');
        act(() => root.unmount());
        host.remove();

        await render();
        expect(paginatedCalls[paginatedCalls.length - 1]).toMatchObject({ pageSize: 10 });
        expect(useHistoryFilterStore.getState().ownerId).toBe('owner-1');
    });
});
