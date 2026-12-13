// @vitest-environment jsdom

import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { History } from './History';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const workspace = vi.hoisted(() => ({ ownerId: 'owner-A' }));
const deleteCalls = vi.hoisted(() => [] as Array<{ id: string; owner: string }>);
const deleteGate = vi.hoisted(() => ({ hold: null as Promise<void> | null }));

const sessionsOf = (owner: string): RoastSessionWithRelations[] =>
    [0, 1].map(
        (i) =>
            ({
                id: `${owner}-s${i}`,
                roasted_at: `2026-01-1${i}T00:00:00Z`,
                roast_level: 'Medium',
                duration_seconds: 600,
                weight_grams: 1000,
                events: [],
                beans: { name: `${owner}-bean${i}`, origin: 'Ethiopia' },
                roast_profiles: null,
            }) as unknown as RoastSessionWithRelations,
    );
const DATA: Record<string, RoastSessionWithRelations[]> = {
    'owner-A': sessionsOf('owner-A'),
    'owner-B': sessionsOf('owner-B'),
};

vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: workspace.ownerId, isWorkspaceReady: true }),
}));

vi.mock('@entities/roast', () => ({
    sessionBeanName: (session: { beans?: { name: string } | null }) => session.beans?.name ?? null,
    useDeleteRoastSession: (owner: string) => ({
        mutateAsync: async (id: string) => {
            deleteCalls.push({ id, owner });
            if (deleteGate.hold) {
                await deleteGate.hold;
                throw new Error('delete failed');
            }
        },
    }),
    useRefreshRoastSessions: () => vi.fn(async () => {}),
    useRoastSessionFilterMeta: (owner: string) => ({
        data: DATA[owner]?.map((s) => ({ roasted_at: s.roasted_at, beans: { origin: 'Ethiopia' } })),
    }),
    useRoastSessions: (owner: string) => ({ data: DATA[owner], isLoading: false, isError: false }),
    useRoastSessionsPaginated: (params: { userId: string }) => ({
        data: { data: DATA[params.userId], total: DATA[params.userId]?.length ?? 0 },
        isLoading: false,
        isError: false,
    }),
}));

vi.mock('@entities/roast-profile', () => ({
    profileReferenceSelection: vi.fn(),
    useCreateRoastProfile: () => ({ mutateAsync: vi.fn() }),
    useRoastProfiles: () => ({ data: [], isSuccess: true }),
    useSetProfileReference: () => ({ mutateAsync: vi.fn(), isPending: false }),
}));

vi.mock('@features/export-xlsx', () => ({ useExportXlsx: () => ({ exportSessions: vi.fn(), exporting: false }) }));
vi.mock('@widgets/new-profile-modal', () => ({ NewProfileModal: () => null }));
vi.mock('@widgets/session-compare/ui/SessionCompareModal', () => ({
    SessionCompareModal: ({ sessions }: { sessions: Array<{ id: string }> }) =>
        createElement('div', { 'data-testid': 'compare' }, sessions.map((s) => s.id).join(',')),
}));
vi.mock('./ui/HistorySessionDetail', () => ({
    HistorySessionDetail: ({ session }: { session: { id: string } }) =>
        createElement('div', { 'data-testid': 'detail' }, session.id),
}));
vi.mock('./ui/HistoryColumnsMenu', () => ({ HistoryColumnsMenu: () => null }));
vi.mock('./ui/ExportXlsxModal', () => ({ ExportXlsxModal: () => null }));
vi.mock('./ui/HistoryTable', () => ({
    HistoryTable: ({
        sessions,
        onToggleSelect,
        onRowClick,
    }: {
        sessions: Array<{ id: string }>;
        onToggleSelect: (id: string) => void;
        onRowClick: (id: string) => void;
    }) =>
        createElement(
            'div',
            null,
            ...sessions.flatMap((s) => [
                createElement(
                    'button',
                    { key: `c-${s.id}`, type: 'button', onClick: () => onToggleSelect(s.id) },
                    `check-${s.id}`,
                ),
                createElement(
                    'button',
                    { key: `r-${s.id}`, type: 'button', onClick: () => onRowClick(s.id) },
                    `row-${s.id}`,
                ),
            ]),
        ),
}));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string, options?: { count?: number }) => (options?.count != null ? `${key}:${options.count}` : key),
    }),
}));

const buttonTexts = () => [...document.querySelectorAll('button')].map((el) => el.textContent ?? '');
const hasButton = (text: string) => buttonTexts().some((label) => label.includes(text));
const click = (text: string) => {
    const button = [...document.querySelectorAll('button')].find((el) => el.textContent?.includes(text));
    if (!button) throw new Error(`no button "${text}"; have: ${buttonTexts().join(' | ')}`);
    act(() => button.click());
};
const byTestId = (id: string) => document.querySelector(`[data-testid="${id}"]`);

describe('History across a workspace switch', () => {
    let host: HTMLDivElement;
    let root: Root | null = null;

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        root = null;
        deleteCalls.length = 0;
        deleteGate.hold = null;
        workspace.ownerId = 'owner-A';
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
    const switchTo = async (owner: string) => {
        workspace.ownerId = owner;
        await render();
    };

    it('drops rows checked in the previous workspace so they cannot be deleted from the next', async () => {
        await render();
        click('check-owner-A-s0');
        click('check-owner-A-s1');
        expect(hasButton('history.delete.selected:2')).toBe(true);

        await switchTo('owner-B');

        expect(hasButton('history.delete.selected')).toBe(false);
        click('check-owner-B-s0');
        click('history.delete.selected:1');
        click('history.delete.confirm');
        await act(async () => {});
        expect(deleteCalls).toEqual([{ id: 'owner-B-s0', owner: 'owner-B' }]);
    });

    it('closes a delete confirmation opened in the previous workspace', async () => {
        await render();
        click('check-owner-A-s0');
        click('history.delete.selected:1');
        expect(hasButton('history.delete.confirm')).toBe(true);

        await switchTo('owner-B');

        expect(hasButton('history.delete.confirm')).toBe(false);
        expect(deleteCalls).toEqual([]);
    });

    it('does not reopen the confirmation in the next workspace when a pending delete fails after the switch', async () => {
        let release = () => {};
        deleteGate.hold = new Promise<void>((resolve) => {
            release = resolve;
        });
        await render();
        click('check-owner-A-s0');
        click('history.delete.selected:1');
        click('history.delete.confirm');
        expect(deleteCalls).toEqual([{ id: 'owner-A-s0', owner: 'owner-A' }]);

        await switchTo('owner-B');
        await act(async () => {
            release();
        });

        expect(hasButton('history.delete.confirm')).toBe(false);
        expect(hasButton('history.delete.selected')).toBe(false);
    });

    it('clears the compare selection and the open detail', async () => {
        await render();
        click('history.compare.button');
        click('row-owner-A-s0');
        click('row-owner-A-s1');
        click('history.compare.open:2');
        expect(byTestId('compare')?.textContent).toBe('owner-A-s0,owner-A-s1');

        await switchTo('owner-B');
        expect(byTestId('compare')).toBeNull();
        expect(hasButton('history.compare.button')).toBe(true);
        expect(hasButton('history.compare.open')).toBe(false);

        await switchTo('owner-A');
        click('row-owner-A-s0');
        expect(byTestId('detail')?.textContent).toBe('owner-A-s0');

        await switchTo('owner-B');
        expect(byTestId('detail')).toBeNull();
        await switchTo('owner-A');
        expect(byTestId('detail')).toBeNull();
    });

    it('keeps the selection while the workspace stays the same', async () => {
        await render();
        click('check-owner-A-s0');
        click('check-owner-A-s1');

        await render();

        expect(hasButton('history.delete.selected:2')).toBe(true);
    });
});
