// @vitest-environment jsdom
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { HistoryTable } from './HistoryTable';

vi.mock('@shared/lib/features', async (original) => ({
    ...(await original<typeof import('@shared/lib/features')>()),
    useWriteAccess: () => true,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@shared/lib/settings-store', () => ({
    settingsGet: vi.fn(async () => null),
    settingsSet: vi.fn(async () => undefined),
}));
vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner', isWorkspaceReady: true }),
}));
vi.mock('@entities/roast', () => ({
    useUpdateRoastSession: () => ({ mutateAsync: vi.fn() }),
    useSetRoastLevel: () => ({ mutate: vi.fn(), isPending: false }),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('shows the roast title, linked green bean and profile in distinct cells without reinterpreting unlinked names', () => {
    const linked = {
        id: 'linked',
        batch_name: 'Batch C',
        profile_batch_number: 9,
        total_batch_number: 13,
        bean_label: null,
        beans: { name: 'Green B' },
        roast_profiles: { name: 'Profile A' },
        roasted_at: '2026-10-19T14:35:47',
        weight_grams: 1000,
        duration_seconds: 600,
        drop_temp_celsius: 200,
        events: [],
        roast_level: null,
        color_whole: '58.4, 59.6',
        color_ground: '63',
    } as unknown as RoastSessionWithRelations;
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
        act(() =>
            root.render(
                createElement(HistoryTable, {
                    sessions: [
                        linked,
                        {
                            ...linked,
                            id: 'unlinked',
                            batch_name: null,
                            beans: null,
                            bean_label: 'Legacy name',
                            profile_batch_number: null,
                            total_batch_number: null,
                            roasted_at: '2026-10-19T14:36:47',
                            color_whole: null,
                            color_ground: null,
                        },
                    ],
                    total: 2,
                    filteredTotal: 2,
                    compareMode: false,
                    compareIds: [],
                    onRowClick: vi.fn(),
                    selectedIds: [],
                    onToggleSelect: vi.fn(),
                    onToggleSelectAll: vi.fn(),
                    sortKey: 'date',
                    sortAsc: false,
                    onSort: vi.fn(),
                    page: 1,
                    totalPages: 1,
                    pageSize: 10,
                    onPageSizeChange: vi.fn(),
                    onPageChange: vi.fn(),
                }),
            ),
        );
        const rows = host.querySelectorAll('tbody tr');
        const cells = [...rows[0].querySelectorAll('td')].map((cell) => cell.textContent);
        expect(cells[0]).toBe(''); // select checkbox
        expect(cells[1]).toBe('26-10-19');
        expect(cells.slice(2, 6)).toEqual(['Batch C', 'Green B', '#9 · PR13', 'Profile A']);
        const legacy = [...rows[1].querySelectorAll('td')].map((cell) => cell.textContent);
        expect(legacy[1]).toBe('26-10-19');
        expect(legacy.slice(2, 6)).toEqual(['Legacy name', '—', '—', 'Profile A']);
        const headers = [...host.querySelectorAll('thead th')].map((cell) => cell.textContent);
        const wholeIndex = headers.indexOf('history.expanded.colorWhole');
        const groundIndex = headers.indexOf('history.expanded.colorGround');
        expect(wholeIndex).toBeGreaterThanOrEqual(0);
        expect(groundIndex).toBeGreaterThanOrEqual(0);
        expect(cells[wholeIndex]).toBe('59.00');
        expect(cells[groundIndex]).toBe('63.00');
        expect(rows[0].querySelectorAll('td')[wholeIndex].title).toBe('58.4, 59.6');
        expect(legacy[wholeIndex]).toBe('—');
        expect(legacy[groundIndex]).toBe('—');
        expect(linked.batch_name).toBe('Batch C');
        expect(linked.bean_label).toBeNull();
    } finally {
        act(() => root.unmount());
        host.remove();
    }
});

it('names compare checkboxes by record, announces checked state and toggles each activation once', () => {
    const session = {
        id: 'roast-one',
        batch_name: 'Batch C',
        total_batch_number: 13,
        roasted_at: '2026-10-19T14:35:47',
        weight_grams: 1000,
        duration_seconds: 600,
        events: [],
    } as unknown as RoastSessionWithRelations;
    const props = {
        sessions: [session, { ...session, id: 'roast-two', total_batch_number: 14 }],
        total: 2,
        filteredTotal: 2,
        compareMode: true,
        compareIds: ['roast-one'],
        selectedIds: [],
        onRowClick: vi.fn(),
        onToggleSelect: vi.fn(),
        onToggleSelectAll: vi.fn(),
        sortKey: 'date' as const,
        sortAsc: false,
        onSort: vi.fn(),
        page: 1,
        totalPages: 1,
        pageSize: 10,
        onPageSizeChange: vi.fn(),
        onPageChange: vi.fn(),
    };
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    try {
        act(() => root.render(createElement(HistoryTable, props)));
        const checkboxes = host.querySelectorAll<HTMLInputElement>('tbody input[type="checkbox"]');
        expect(checkboxes).toHaveLength(2);
        expect(checkboxes[0].checked).toBe(true);
        expect(checkboxes[1].checked).toBe(false);
        const label = checkboxes[0].getAttribute('aria-label');
        expect(label).toContain('history.compare.button');
        expect(label).toContain('Batch C');
        expect(label).toContain('26-10-19 14:35');
        expect(label).toContain('PR13');
        expect(checkboxes[1].getAttribute('aria-label')).not.toBe(label);
        checkboxes[1].focus();
        expect(document.activeElement).toBe(checkboxes[1]);
        act(() => checkboxes[1].click());
        expect(props.onRowClick).toHaveBeenCalledExactlyOnceWith('roast-two');
        const indicator = checkboxes[0].nextElementSibling as HTMLElement;
        act(() => indicator.click());
        expect(props.onRowClick).toHaveBeenCalledTimes(2);
        expect(props.onRowClick).toHaveBeenLastCalledWith('roast-one');
        act(() => checkboxes[1].closest('td')?.click());
        expect(props.onRowClick).toHaveBeenCalledTimes(3);
        expect(props.onRowClick).toHaveBeenLastCalledWith('roast-two');
        const row = checkboxes[0].closest('tr');
        for (const key of ['Enter', ' ']) {
            act(() => row?.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })));
        }
        expect(props.onRowClick).toHaveBeenCalledTimes(5);
        act(() => root.render(createElement(HistoryTable, { ...props, compareIds: ['roast-two'] })));
        expect(checkboxes[0].checked).toBe(false);
        expect(checkboxes[1].checked).toBe(true);
    } finally {
        act(() => root.unmount());
        host.remove();
    }
});
