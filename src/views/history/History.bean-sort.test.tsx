// @vitest-environment jsdom

import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { History } from './History';
import { useHistoryFilterStore } from './hooks/useHistoryFilters';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const NAMES = ['Mango', 'Apple', 'Zebra', 'Banana', 'Yam', 'Cherry', 'Xray', 'Date', 'Walnut', 'Elder', 'Fig'] as const;

const sessions: RoastSessionWithRelations[] = NAMES.map((name, index) => {
    const day = String(11 - index).padStart(2, '0');
    return {
        id: `s-${name}`,
        roasted_at: `2026-01-${day}T00:00:00Z`,
        roast_level: 'Medium',
        duration_seconds: 600,
        drop_temp_celsius: 200,
        weight_grams: 1000,
        output_weight_grams: null,
        events: [],
        beans: { name, origin: 'Ethiopia', region: null, variety: null, process: null, farm: null },
        roast_profiles: null,
    } as unknown as RoastSessionWithRelations;
});

const paginatedCalls = vi.hoisted(
    () => [] as Array<{ enabled?: boolean; sortKey?: string; page?: number; pageSize?: number }>,
);
const listCalls = vi.hoisted(() => [] as Array<{ enabled?: boolean } | undefined>);

vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner-1' }),
}));

vi.mock('@entities/roast', () => ({
    sessionBeanName: (session: { beans?: { name: string } | null; bean_label?: string | null }) =>
        session.beans?.name ?? session.bean_label ?? null,
    useDeleteRoastSession: () => ({ mutateAsync: vi.fn(), isPending: false, error: null }),
    useRefreshRoastSessions: () => vi.fn(),
    useRoastSession: () => ({ data: null, isLoading: false, isSuccess: false, isError: false, error: null }),
    useRoastSessionFilterMeta: () => ({
        data: sessions.map((session) => ({ roasted_at: session.roasted_at, beans: { origin: 'Ethiopia' } })),
    }),
    useRoastSessions: (_userId: string, _status: string, options?: { enabled?: boolean }) => {
        listCalls.push(options);
        return { data: sessions, isLoading: false, isError: false };
    },
    useRoastSessionsPaginated: (params: { enabled?: boolean; sortKey?: string; page?: number; pageSize?: number }) => {
        paginatedCalls.push(params);
        const byDate = [...sessions].sort((a, b) => ((a.roasted_at ?? '') < (b.roasted_at ?? '') ? 1 : -1));
        const page = params.page ?? 1;
        const pageSize = params.pageSize ?? 10;
        const start = (page - 1) * pageSize;
        return {
            data: { data: byDate.slice(start, start + pageSize), total: sessions.length },
            isLoading: false,
            isError: false,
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
vi.mock('./ui/HistorySessionDetail', () => ({ HistorySessionDetail: () => null }));
vi.mock('@widgets/session-compare/ui/SessionCompareModal', () => ({ SessionCompareModal: () => null }));
vi.mock('./ui/HistoryTable', () => ({
    HistoryTable: ({
        sessions: rows,
        onSort,
        onPageChange,
        onPageSizeChange,
    }: {
        sessions: Array<{ id: string; beans?: { name: string } | null }>;
        onSort: (key: string) => void;
        onPageChange: (page: number) => void;
        onPageSizeChange: (size: number) => void;
    }) =>
        createElement(
            'div',
            null,
            createElement('button', { type: 'button', onClick: () => onSort('bean') }, 'sort-bean'),
            createElement('button', { type: 'button', onClick: () => onSort('profile') }, 'sort-profile'),
            createElement('button', { type: 'button', onClick: () => onSort('level') }, 'sort-level'),
            createElement('button', { type: 'button', onClick: () => onPageChange(2) }, 'page-2'),
            createElement('button', { type: 'button', onClick: () => onPageSizeChange(10) }, 'size-10'),
            createElement('button', { type: 'button', onClick: () => onPageSizeChange(50) }, 'size-50'),
            ...rows.map((session) =>
                createElement('div', { key: session.id, 'data-testid': 'history-bean' }, session.beans?.name ?? ''),
            ),
        ),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

const beanNamesOnPage = (host: HTMLElement): string[] =>
    [...host.querySelectorAll('[data-testid="history-bean"]')].map((row) => row.textContent ?? '');

describe('History bean sort', () => {
    let host: HTMLDivElement;
    let root: Root;

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        // Filters outlive the screen on purpose, so each test starts from a clean list.
        useHistoryFilterStore.setState(useHistoryFilterStore.getInitialState(), true);
        paginatedCalls.length = 0;
        listCalls.length = 0;
    });

    const render = async () => {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(async () => {
            root.render(createElement(History));
        });
    };

    const click = (name: string) => {
        const button = [...host.querySelectorAll('button')].find((el) => el.textContent === name);
        act(() => {
            button?.click();
        });
    };

    it('sorts by profile name on the full list, since the name is a join', async () => {
        await render();
        click('sort-profile');
        expect(paginatedCalls[paginatedCalls.length - 1]).toMatchObject({ enabled: false, sortKey: 'profile' });
        expect(listCalls[listCalls.length - 1]?.enabled).toBe(true);
    });

    it('keeps the server page for a level sort, which is a session column', async () => {
        await render();
        click('sort-level');
        expect(paginatedCalls[paginatedCalls.length - 1]).toMatchObject({ enabled: true, sortKey: 'level' });
        expect(listCalls[listCalls.length - 1]?.enabled).toBe(false);
    });

    it('defaults to 25 rows and resets the server page when the page size changes', async () => {
        await render();
        expect(paginatedCalls[paginatedCalls.length - 1]).toMatchObject({ enabled: true, page: 1, pageSize: 25 });
        expect(beanNamesOnPage(host)).toHaveLength(11);

        click('size-10');
        expect(beanNamesOnPage(host)).toHaveLength(10);
        click('page-2');
        expect(beanNamesOnPage(host)).toEqual(['Fig']);

        click('size-50');
        expect(paginatedCalls[paginatedCalls.length - 1]).toMatchObject({ enabled: true, page: 1, pageSize: 50 });
        expect(beanNamesOnPage(host)).toHaveLength(11);
    });

    it('resets the client page and retains the selected size when filters change', async () => {
        await render();
        click('sort-bean');
        click('size-10');
        click('page-2');
        expect(beanNamesOnPage(host)).toEqual(['Apple']);

        click('size-50');
        expect(paginatedCalls[paginatedCalls.length - 1]).toMatchObject({ enabled: false, page: 1, pageSize: 50 });
        expect(beanNamesOnPage(host)).toHaveLength(11);
        expect(beanNamesOnPage(host)[0]).toBe('Zebra');

        const search = host.querySelector('input[placeholder="history.searchPlaceholder"]');
        act(() => {
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
            setter?.call(search, 'Fig');
            search?.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(paginatedCalls[paginatedCalls.length - 1]).toMatchObject({ page: 1, pageSize: 50 });
        expect(beanNamesOnPage(host)).toEqual(['Fig']);
    });

    it('sorts the filtered list, not the current date page', async () => {
        await render();
        click('size-10');

        expect(paginatedCalls[paginatedCalls.length - 1]?.enabled).toBe(true);
        expect(listCalls[listCalls.length - 1]?.enabled).toBe(false);

        click('sort-bean');

        expect(paginatedCalls[paginatedCalls.length - 1]).toMatchObject({ enabled: false, sortKey: 'bean' });
        expect(listCalls[listCalls.length - 1]?.enabled).toBe(true);
        // Oldest roast (Fig) is outside the first date page. Global name order still includes it.
        expect(beanNamesOnPage(host)).toEqual([
            'Zebra',
            'Yam',
            'Xray',
            'Walnut',
            'Mango',
            'Fig',
            'Elder',
            'Date',
            'Cherry',
            'Banana',
        ]);

        click('page-2');

        expect(beanNamesOnPage(host)).toEqual(['Apple']);
    });
});
