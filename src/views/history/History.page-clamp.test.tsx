// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { History } from './History';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const makeRows = (count: number) =>
    Array.from({ length: count }, (_, i) => ({
        id: `s${i}`,
        roasted_at: '2026-01-01T00:00:00Z',
        weight_grams: 1000,
        events: [],
        beans: { name: `bean${i}`, origin: 'Ethiopia' },
    }));

const server = vi.hoisted(() => ({
    rows: [] as Array<{ id: string }>,
    placeholder: null as null | { data: Array<{ id: string }>; total: number },
}));
const pageCalls = vi.hoisted(() => [] as number[]);
const table = vi.hoisted(() => ({ last: null as null | { page: number; totalPages: number; rows: number } }));

vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner-1', isWorkspaceReady: true }),
}));

vi.mock('@entities/roast', () => ({
    sessionBeanName: () => null,
    useDeleteRoastSession: () => ({ mutateAsync: vi.fn() }),
    useRefreshRoastSessions: () => vi.fn(async () => {}),
    useRoastSessionFilterMeta: () => ({ data: server.rows }),
    useRoastSessions: () => ({ data: server.rows, isLoading: false, isError: false }),
    // Mirrors roastSessionApi.listPaginated: .range(from, to) with an exact count. A range starting at the
    // total (the last row of the last page was deleted) is answered with no rows and the new count.
    useRoastSessionsPaginated: ({ page, pageSize }: { page: number; pageSize: number }) => {
        pageCalls.push(page);
        if (server.placeholder) {
            return { data: server.placeholder, isPlaceholderData: true, isLoading: false, isError: false };
        }
        const from = (page - 1) * pageSize;
        return {
            data: { data: server.rows.slice(from, from + pageSize), total: server.rows.length },
            isPlaceholderData: false,
            isLoading: false,
            isError: false,
        };
    },
}));

vi.mock('@entities/roast-profile', () => ({
    profileReferenceSelection: vi.fn(),
    useCreateRoastProfile: () => ({ mutateAsync: vi.fn() }),
    useRoastProfiles: () => ({ data: [], isSuccess: true }),
    useSetProfileReference: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock('@features/export-xlsx', () => ({ useExportXlsx: () => ({ exportSessions: vi.fn(), exporting: false }) }));
vi.mock('@widgets/new-profile-modal', () => ({ NewProfileModal: () => null }));
vi.mock('@widgets/session-compare/ui/SessionCompareModal', () => ({ SessionCompareModal: () => null }));
vi.mock('./ui/HistorySessionDetail', () => ({ HistorySessionDetail: () => null }));
vi.mock('./ui/HistoryColumnsMenu', () => ({ HistoryColumnsMenu: () => null }));
vi.mock('./ui/ExportXlsxModal', () => ({ ExportXlsxModal: () => null }));
vi.mock('./ui/HistoryTable', () => ({
    HistoryTable: (props: {
        sessions: unknown[];
        page: number;
        totalPages: number;
        onPageChange: (page: number) => void;
    }) => {
        table.last = { page: props.page, totalPages: props.totalPages, rows: props.sessions.length };
        return createElement('button', { type: 'button', onClick: () => props.onPageChange(2) }, 'page-2');
    },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('History server page after the total shrinks', () => {
    let host: HTMLDivElement;
    let root: Root | null = null;

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        root = null;
        pageCalls.length = 0;
        table.last = null;
        server.placeholder = null;
    });

    const render = async () => {
        if (!root) {
            host = document.createElement('div');
            document.body.appendChild(host);
            root = createRoot(host);
        }
        const current = root;
        await act(async () => current.render(createElement(History)));
    };
    const openPage2 = () => {
        const button = [...host.querySelectorAll('button')].find((el) => el.textContent === 'page-2');
        act(() => button?.click());
    };

    it('moves to the last page when the only row on the current page is deleted', async () => {
        server.rows = makeRows(26);
        await render();
        openPage2();
        expect(table.last).toEqual({ page: 2, totalPages: 2, rows: 1 });

        server.rows = makeRows(25);
        pageCalls.length = 0;
        await render();

        expect(pageCalls[pageCalls.length - 1]).toBe(1);
        expect(table.last).toEqual({ page: 1, totalPages: 1, rows: 25 });
        // One render asks for page 2 and sees the new count, the next asks for page 1. No loop.
        expect(pageCalls.length).toBeLessThanOrEqual(4);
    });

    it('leaves a normal page change alone', async () => {
        server.rows = makeRows(26);
        await render();
        openPage2();

        expect(pageCalls[pageCalls.length - 1]).toBe(2);
        expect(table.last).toEqual({ page: 2, totalPages: 2, rows: 1 });
    });

    it('does not move the page on placeholder rows from another query', async () => {
        server.rows = makeRows(26);
        await render();
        openPage2();

        server.placeholder = { data: [], total: 3 };
        await render();

        expect(pageCalls[pageCalls.length - 1]).toBe(2);
    });

    it('stays on page 1 when the list becomes empty', async () => {
        server.rows = makeRows(26);
        await render();
        openPage2();

        server.rows = [];
        pageCalls.length = 0;
        await render();

        expect(pageCalls[pageCalls.length - 1]).toBe(1);
        expect(table.last).toEqual({ page: 1, totalPages: 1, rows: 0 });
        expect(pageCalls.length).toBeLessThanOrEqual(4);
    });
});
