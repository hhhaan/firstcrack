// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { TeamSettingsTab } from './TeamSettingsTab';

type Invite = { id: string; token: string; accepted_at: null; revoked_at: null; expires_at: string };

const NEW_TOKEN = 'NEW_INVITE_TOKEN';
const OTHER_TOKEN = 'OTHER_INVITE_TOKEN';
const invite = (id: string, token: string): Invite => ({
    id,
    token,
    accepted_at: null,
    revoked_at: null,
    expires_at: '2999-01-01T00:00:00Z',
});

const mocks = vi.hoisted(() => ({
    invites: [] as Invite[],
    revokeFails: false,
    rerender: () => {},
}));

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@shared/lib/features', () => ({ FEATURE: { team: 'team' }, useFeature: () => true }));
vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ authUserId: 'owner', isForeignWorkspace: false }),
    useMyOrganization: () => ({
        isLoading: false,
        data: {
            id: 'org',
            owner_id: 'owner',
            seat_limit: 5,
            members: [{ user_id: 'owner', role: 'admin', email: 'owner@example.com' }],
            invites: mocks.invites,
        },
    }),
    useRevokeOrgInvite: () => ({
        mutateAsync: async (id: string) => {
            if (mocks.revokeFails) throw new Error('revoke failed');
            mocks.invites = mocks.invites.filter((i) => i.id !== id);
            mocks.rerender();
        },
    }),
}));
vi.mock('@features/team-invite', () => ({
    // Create invalidates without awaiting the refetch, so the list does not hold the new invite yet.
    useCreateInvite: () => ({ isPending: false, create: async () => ({ token: NEW_TOKEN, error: null }) }),
    useRedeemInvite: () => ({ isPending: false, redeem: async () => ({ error: null }) }),
    useRemoveMember: () => ({ isPending: false, remove: async () => ({ error: null }) }),
}));

const CREATED = 'settings.tabs.team.success.inviteCreated';
let el: HTMLDivElement;
let root: Root;

const codes = () => [...el.querySelectorAll('code')].map((c) => c.textContent);
const buttonWithText = (text: string) => [...el.querySelectorAll('button')].find((b) => b.textContent === text);
const revokeButtonFor = (token: string) =>
    [...el.querySelectorAll('code')]
        .find(
            (c) =>
                c.textContent === token && c.parentElement?.querySelector('[aria-label="settings.tabs.team.revoke"]'),
        )
        ?.parentElement?.querySelector<HTMLButtonElement>('[aria-label="settings.tabs.team.revoke"]');

async function createInviteAndRefetch() {
    await act(async () => buttonWithText('settings.tabs.team.createInvite')?.click());
    mocks.invites = [invite('inv-new', NEW_TOKEN), invite('inv-other', OTHER_TOKEN)];
    await act(async () => mocks.rerender());
}

describe('TeamSettingsTab last created invite code', () => {
    beforeEach(async () => {
        (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
        mocks.invites = [];
        mocks.revokeFails = false;
        el = document.createElement('div');
        document.body.appendChild(el);
        root = createRoot(el);
        // Re-rendering the root stands in for the org query refetch landing.
        mocks.rerender = () => root.render(<TeamSettingsTab />);
        await act(async () => mocks.rerender());
    });

    afterEach(() => {
        act(() => root.unmount());
        el.remove();
    });

    it('shows the new code right after create, before the invite list refetches', async () => {
        await act(async () => buttonWithText('settings.tabs.team.createInvite')?.click());
        expect(mocks.invites).toHaveLength(0);
        expect(codes()).toEqual([NEW_TOKEN]);
        expect(buttonWithText('settings.tabs.team.copy')).toBeDefined();
        expect(el.textContent).toContain(CREATED);
    });

    it('hides the code, its Copy button and the banner once that invite is revoked', async () => {
        await createInviteAndRefetch();
        await act(async () => revokeButtonFor(NEW_TOKEN)?.click());
        expect(codes()).toEqual([OTHER_TOKEN]);
        expect(buttonWithText('settings.tabs.team.copy')).toBeUndefined();
        expect(el.textContent).not.toContain(CREATED);
    });

    it('keeps the code when a different invite is revoked', async () => {
        await createInviteAndRefetch();
        await act(async () => revokeButtonFor(OTHER_TOKEN)?.click());
        expect(codes()).toEqual([NEW_TOKEN, NEW_TOKEN]);
        expect(buttonWithText('settings.tabs.team.copy')).toBeDefined();
        expect(el.textContent).toContain(CREATED);
    });

    it('keeps the code when revoking it fails', async () => {
        await createInviteAndRefetch();
        mocks.revokeFails = true;
        await act(async () => revokeButtonFor(NEW_TOKEN)?.click());
        expect(codes()).toContain(NEW_TOKEN);
        expect(buttonWithText('settings.tabs.team.copy')).toBeDefined();
        expect(el.textContent).toContain('settings.tabs.team.errors.generic');
    });
});
