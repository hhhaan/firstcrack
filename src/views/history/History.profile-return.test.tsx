// @vitest-environment jsdom

import { useNavigationStore } from '@shared/store/navigation';
import { useToastStore } from '@shared/store/toast';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { History } from './History';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const initialSession = {
    id: 's-current',
    user_id: 'owner-1',
    status: 'completed',
    roasted_at: '2026-01-11T00:00:00Z',
    roast_level: 'Medium',
    duration_seconds: 600,
    drop_temp_celsius: 200,
    weight_grams: 1000,
    events: [],
    beans: { name: 'Ethiopia', origin: 'Ethiopia' },
} as unknown as RoastSessionWithRelations;
let session = initialSession;

const detailProps = vi.hoisted(() => ({
    current: null as {
        isCurrentReference?: boolean;
        backLabel?: string;
        onBack: () => void;
        onSetReference?: () => void;
    } | null,
}));

const profiles = vi.hoisted(() => ({
    sourceSessionId: 's-current',
}));

const queries = vi.hoisted(() => ({
    onPage: true,
    loading: false,
    error: null as { code?: string; status?: number } | null,
    ownerId: 'owner-1',
    fullList: vi.fn(),
    detail: vi.fn(),
}));

const setReference = vi.fn<(_variables: unknown) => Promise<void>>(() => Promise.resolve());

vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: queries.ownerId }),
}));

vi.mock('@entities/roast', () => ({
    useDeleteRoastSession: () => ({ mutateAsync: vi.fn(), isPending: false, error: null }),
    useRefreshRoastSessions: () => vi.fn(),
    useRoastSessionFilterMeta: () => ({ data: [{ roasted_at: session.roasted_at, beans: { origin: 'Ethiopia' } }] }),
    useRoastSessions: (...args: unknown[]) => {
        queries.fullList(...args);
        return { data: [], isLoading: false, isError: false };
    },
    useRoastSession: (...args: unknown[]) => {
        queries.detail(...args);
        return {
            data: queries.loading || queries.error ? undefined : session,
            isLoading: queries.loading,
            isSuccess: !queries.loading && !queries.error,
            isError: !!queries.error,
            error: queries.error,
        };
    },
    useRoastSessionsPaginated: () => ({
        data: { data: queries.onPage ? [session] : [], total: 100 },
        isLoading: false,
        isError: false,
    }),
}));

vi.mock('@entities/roast-profile', async (original) => ({
    ...(await original<typeof import('@entities/roast-profile')>()),
    useCreateRoastProfile: () => ({ mutateAsync: vi.fn() }),
    useRoastProfiles: () => ({
        data: [{ id: 'p1', name: 'Filter 1', source_session_id: profiles.sourceSessionId }],
        isSuccess: true,
    }),
    useSetProfileReference: () => ({ mutateAsync: setReference, isPending: false }),
}));

vi.mock('@features/export-xlsx', () => ({ useExportXlsx: () => ({ exportSessions: vi.fn(), exporting: false }) }));
vi.mock('@widgets/new-profile-modal', () => ({ NewProfileModal: () => null }));
vi.mock('@widgets/session-compare/ui/SessionCompareModal', () => ({ SessionCompareModal: () => null }));
vi.mock('./ui/HistoryTable', () => ({
    HistoryTable: ({ onRowClick }: { onRowClick: (id: string) => void }) =>
        createElement('button', {
            type: 'button',
            'data-testid': 'history-table',
            onClick: () => onRowClick('s-current'),
        }),
}));
vi.mock('./ui/HistorySessionDetail', () => ({
    HistorySessionDetail: (props: NonNullable<(typeof detailProps)['current']>) => {
        detailProps.current = props;
        return createElement(
            'button',
            { type: 'button', 'data-testid': 'history-back', onClick: props.onBack },
            'back',
        );
    },
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

describe('History opened from a profile', () => {
    let host: HTMLDivElement;
    let root: Root;

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        detailProps.current = null;
        profiles.sourceSessionId = 's-current';
        session = initialSession;
        queries.onPage = true;
        queries.loading = false;
        queries.error = null;
        queries.ownerId = 'owner-1';
        queries.fullList.mockClear();
        queries.detail.mockClear();
        setReference.mockReset();
        setReference.mockImplementation(() => Promise.resolve());
        for (const toast of useToastStore.getState().toasts) useToastStore.getState().dismiss(toast.id);
        useNavigationStore.setState(useNavigationStore.getInitialState(), true);
    });

    const render = async (returnToProfile: () => void, fromProfile = true) => {
        useNavigationStore.setState({
            view: 'history',
            historyFocus: fromProfile ? { sessionId: 's-current', profileId: 'p1' } : null,
            historySessionId: fromProfile ? 's-current' : null,
            returnToProfile,
        });
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(async () => {
            root.render(createElement(History));
        });
    };

    it('marks the current reference and returns to the profile', async () => {
        const returnToProfile = vi.fn();
        await render(returnToProfile);

        expect(host.querySelector('[data-testid="history-table"]')).toBeNull();
        expect(detailProps.current?.isCurrentReference).toBe(true);
        expect(detailProps.current?.onSetReference).toBeUndefined();
        expect(detailProps.current?.backLabel).toBe('Filter 1');

        act(() => {
            host.querySelector<HTMLButtonElement>('[data-testid="history-back"]')?.click();
        });

        expect(returnToProfile).toHaveBeenCalledOnce();
        expect(host.querySelector('[data-testid="history-table"]')).toBeNull();
    });

    it('offers set-as-reference when this roast is not the current one', async () => {
        profiles.sourceSessionId = 's-other';
        await render(vi.fn());

        expect(detailProps.current?.isCurrentReference).toBe(false);
        expect(detailProps.current?.onSetReference).toEqual(expect.any(Function));
        expect(detailProps.current?.backLabel).toBe('Filter 1');
    });

    it('restores an ordinary detail outside the current page through Settings and reentry without a full list', async () => {
        await render(vi.fn(), false);
        act(() => host.querySelector<HTMLButtonElement>('[data-testid="history-table"]')?.click());
        expect(useNavigationStore.getState().historySessionId).toBe('s-current');
        await act(async () => root.render(null));
        queries.onPage = false;
        useNavigationStore.getState().setView('settings');
        useNavigationStore.getState().setView('history');
        await act(async () => root.render(createElement(History)));
        expect(host.querySelector('[data-testid="history-back"]')).not.toBeNull();
        expect(detailProps.current?.backLabel).toBeUndefined();
        expect(queries.detail).toHaveBeenLastCalledWith('owner-1', 's-current');
        expect(queries.fullList.mock.calls.every((call) => call[2]?.enabled === false)).toBe(true);

        await act(async () => root.render(null));
        useNavigationStore.getState().showView('dashboard');
        useNavigationStore.getState().showView('history');
        await act(async () => root.render(createElement(History)));
        expect(host.querySelector('[data-testid="history-back"]')).not.toBeNull();
        act(() => detailProps.current?.onBack());
        expect(useNavigationStore.getState().historySessionId).toBeNull();
        await act(async () => root.render(null));
        await act(async () => root.render(createElement(History)));
        expect(host.querySelector('[data-testid="history-back"]')).toBeNull();
    });

    it('retains the selected id while a page-independent detail loads', async () => {
        queries.onPage = false;
        queries.loading = true;
        await render(vi.fn());
        expect(useNavigationStore.getState().historySessionId).toBe('s-current');
        expect(host.querySelector('[data-testid="history-table"]')).toBeNull();
        queries.loading = false;
        await act(async () => root.render(createElement(History)));
        expect(host.querySelector('[data-testid="history-back"]')).not.toBeNull();
    });

    it('clears a missing detail instead of reopening it indefinitely', async () => {
        queries.onPage = false;
        queries.error = { code: 'PGRST116' };
        await render(vi.fn());
        expect(useNavigationStore.getState().historySessionId).toBeNull();
        expect(useNavigationStore.getState().historyFocus).toBeNull();
        expect(host.querySelector('[data-testid="history-table"]')).not.toBeNull();
    });

    it('keeps the selected id when a detail request fails temporarily', async () => {
        queries.onPage = false;
        queries.error = { status: 503 };
        await render(vi.fn());
        expect(useNavigationStore.getState().historySessionId).toBe('s-current');
        expect(host.textContent).toContain('history.error');
    });

    it('does not restore a detail belonging to a different workspace', async () => {
        queries.ownerId = 'other-owner';
        await render(vi.fn());
        expect(host.querySelector('[data-testid="history-back"]')).toBeNull();
        expect(useNavigationStore.getState().historySessionId).toBeNull();
    });

    it.each([{ heat: undefined }, { heat: null }, { heat: [{ heater: 8 }] }])(
        'selects the History record with its $heat heat and events, without duration',
        async ({ heat }) => {
            profiles.sourceSessionId = 's-other';
            const selected = {
                tsv_path: 'curves/current.tsv',
                bbp_tsv_path: 'curves/current-bbp.tsv',
                bbp_seconds: 90,
                events: [{ type: 'drop', time: 600 }],
                heater_events: heat,
            };
            session = { ...session, ...selected } as RoastSessionWithRelations;
            await render(vi.fn());
            await act(async () => detailProps.current?.onSetReference?.());

            expect(setReference.mock.calls[0]?.[0]).toStrictEqual({
                id: 'p1',
                sourceSessionId: 's-current',
                sourceSession: selected,
            });
            expect(setReference.mock.calls[0]?.[0]).not.toHaveProperty('sourceSession.duration_seconds');
        },
    );

    it('shows a failure when saving the selected History reference fails', async () => {
        profiles.sourceSessionId = 's-other';
        setReference.mockRejectedValueOnce(new Error('save failed'));
        await render(vi.fn());
        await act(async () => detailProps.current?.onSetReference?.());
        expect(useToastStore.getState().toasts.map((toast) => toast.message)).toEqual([
            'profiles.detail.referenceFailed',
        ]);
    });
});
