// @vitest-environment jsdom

import { bindNavigationIdentity, useNavigationStore } from '@shared/store/navigation';
import { useWorkspaceStore } from '@shared/store/workspace';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { Profiles } from './Profiles';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const profilesQuery = vi.hoisted(() => ({
    data: [] as { id: string; name: string; drop_temp_celsius?: number; duration_sec?: number }[],
    isLoading: true,
    isError: false,
}));

const profileActions = vi.hoisted(() => ({
    create: vi.fn(),
    duplicate: null as (() => void) | null,
}));

vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner-1' }),
}));

vi.mock('@entities/profile', () => ({
    useProfile: () => ({ data: undefined }),
    useUpdateProfile: () => ({ mutate: vi.fn() }),
}));

vi.mock('@entities/roast', () => ({ useRoastSessions: () => ({ data: undefined }) }));

vi.mock('@entities/roast-profile', () => ({
    useRoastProfiles: () => profilesQuery,
    useCreateRoastProfile: () => ({ mutateAsync: profileActions.create }),
    useDeleteRoastProfile: () => ({ mutate: vi.fn() }),
    useUpdateRoastProfile: () => ({ mutateAsync: vi.fn() }),
    useRoastProfileCurve: () => ({ data: [] }),
    resolveSourceSession: () => null,
    roastProfileCopyInsert: () => ({}),
}));

vi.mock('@widgets/new-profile-modal', () => ({ NewProfileModal: () => null }));
vi.mock('@widgets/session-compare/ui/SessionCompareModal', () => ({ SessionCompareModal: () => null }));
vi.mock('@widgets/profile-detail/ui/ProfileDetail', () => ({
    ProfileDetail: ({ selected, onDuplicate }: { selected: unknown; onDuplicate: (profile: unknown) => void }) => {
        profileActions.duplicate = () => onDuplicate(selected);
        return null;
    },
}));

vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key }),
}));

const PROFILE_PULSE_COUNT = 5 * 3;
const DETAIL_PULSE_COUNT = 14;

describe('Profiles loading', () => {
    let host: HTMLDivElement;
    let root: Root;

    afterEach(() => {
        act(() => root?.unmount());
        host?.remove();
        profilesQuery.isLoading = true;
        profilesQuery.isError = false;
        profilesQuery.data = [];
        profileActions.create.mockReset();
        profileActions.duplicate = null;
        useWorkspaceStore.setState({ activeOwnerId: null });
        useNavigationStore.setState(useNavigationStore.getInitialState(), true);
    });

    const render = async (selectedProfileId: string | null = null) => {
        useNavigationStore.setState({ selectedProfileId });
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(async () => {
            root.render(createElement(Profiles));
        });
    };

    it('shows the header and card skeletons while profiles load', async () => {
        profilesQuery.isLoading = true;
        await render();

        expect(host.textContent).toContain('profiles.title');
        expect(host.textContent).toContain('profiles.newProfile');
        expect(host.textContent).not.toContain('common.loading');
        expect(host.textContent).not.toContain('profiles.empty');

        const status = host.querySelector('[role="status"]');
        expect(status?.getAttribute('aria-busy')).toBe('true');
        expect(status?.getAttribute('aria-label')).toBe('common.loading');
        expect(status?.querySelectorAll('.animate-pulse').length).toBe(PROFILE_PULSE_COUNT);
        expect(
            host.querySelector('[data-testid="profile-detail-skeleton"]')?.querySelectorAll('.animate-pulse').length,
        ).toBe(DETAIL_PULSE_COUNT);
    });

    it('keeps the empty state when loading finishes with no profiles', async () => {
        profilesQuery.isLoading = false;
        await render();

        expect(host.textContent).toContain('profiles.title');
        expect(host.textContent).toContain('profiles.newProfile');
        expect(host.textContent).toContain('profiles.empty');
        expect(host.textContent).toContain('profiles.createFirst');
        expect(host.querySelector('[role="status"]')).toBeNull();
        expect(host.querySelector('[data-testid="profile-detail-skeleton"]')).toBeNull();
        expect(host.querySelector('[role="alert"]')).toBeNull();
    });

    it('shows an error instead of the empty state when the list request fails', async () => {
        profilesQuery.isLoading = false;
        profilesQuery.isError = true;
        await render();

        expect(host.textContent).toContain('profiles.title');
        expect(host.textContent).toContain('profiles.loadError');
        expect(host.textContent).not.toContain('profiles.empty');
        expect(host.textContent).not.toContain('profiles.createFirst');
        expect(host.textContent).not.toContain('profiles.subtitle');
        expect(host.querySelector('[role="alert"]')).not.toBeNull();
        expect(host.querySelector('[role="status"]')).toBeNull();
        expect(host.querySelector('[data-testid="profile-detail-skeleton"]')).toBeNull();
    });

    it('reopens the profile a batch detail was opened from', async () => {
        profilesQuery.isLoading = false;
        profilesQuery.data = [
            { id: 'first', name: 'First', drop_temp_celsius: 200, duration_sec: 600 },
            { id: 'returned', name: 'Returned', drop_temp_celsius: 190, duration_sec: 500 },
        ];
        await render('returned');

        const cardFor = (name: string) =>
            [...host.querySelectorAll('span')].find((node) => node.textContent === name)?.closest('.rounded-2xl');
        expect(cardFor('Returned')?.className).toContain('shadow-xs');
        expect(cardFor('First')?.className).not.toContain('shadow-xs');
    });

    it('keeps the latest selection after a profile History return and remount', async () => {
        profilesQuery.isLoading = false;
        profilesQuery.data = [
            { id: 'first', name: 'First' },
            { id: 'returned', name: 'Returned' },
        ];
        await render('returned');
        const first = host.querySelector<HTMLButtonElement>('[aria-labelledby^="profile-first-name"]');
        act(() => first?.click());
        expect(useNavigationStore.getState().selectedProfileId).toBe('first');
        await act(async () => root.render(null));
        useNavigationStore.getState().showView('dashboard');
        useNavigationStore.getState().showView('profiles');
        await act(async () => root.render(createElement(Profiles)));
        expect(useNavigationStore.getState().selectedProfileId).toBe('first');
        const card = [...host.querySelectorAll('span')]
            .find((node) => node.textContent === 'First')
            ?.closest('.rounded-2xl');
        expect(card?.className).toContain('shadow-xs');
    });

    it('waits for loading before replacing a deleted profile with the first remaining one', async () => {
        await render('deleted');
        expect(useNavigationStore.getState().selectedProfileId).toBe('deleted');
        profilesQuery.isLoading = false;
        profilesQuery.data = [{ id: 'remaining', name: 'Remaining' }];
        await act(async () => root.render(createElement(Profiles)));
        expect(useNavigationStore.getState().selectedProfileId).toBe('remaining');
        profilesQuery.data = [];
        await act(async () => root.render(createElement(Profiles)));
        expect(useNavigationStore.getState().selectedProfileId).toBeNull();
    });

    it('does not restore an old selection when duplication finishes after a workspace change', async () => {
        profilesQuery.isLoading = false;
        profilesQuery.data = [{ id: 'first', name: 'First' }];
        let finish!: (created: { id: string }) => void;
        profileActions.create.mockImplementationOnce(
            () =>
                new Promise((resolve) => {
                    finish = resolve;
                }),
        );
        const stop = bindNavigationIdentity();
        try {
            await render('first');
            act(() => profileActions.duplicate?.());
            await act(async () => root.render(null));
            useWorkspaceStore.getState().setActiveOwner('other-owner');
            await act(async () => finish({ id: 'old-created' }));
            expect(useNavigationStore.getState().selectedProfileId).toBeNull();
        } finally {
            stop();
        }
    });
});
