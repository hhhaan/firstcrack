// @vitest-environment jsdom
import { useAuthStore } from '@shared/store/auth';
import { useWorkspaceStore } from '@shared/store/workspace';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useActiveWorkspace } from './model';
import { organizationKeys } from './queries';

const api = vi.hoisted(() => ({
    listMemberships: vi.fn((_userId: string): Promise<unknown> => Promise.reject(new Error('JWT expired'))),
}));
vi.mock('./api', () => ({ organizationApi: api }));

const teamMembership = {
    org_id: 'org-1',
    role: 'member',
    owner_id: 'team-owner',
    org_name: 'Team',
    owner_business_name: null,
    owner_display_name: null,
    owner_plan: 'team',
};

let renders = 0;
let resolved: string[] = [];

// AppShell shape since 1.3.29: the workspace hook plus a plan subscription in one component.
function Shell() {
    renders++;
    resolved.push(useActiveWorkspace().workspaceOwnerId);
    useWorkspaceStore((s) => s.ownerPlanById);
    return null;
}

const settle = () => act(() => new Promise((r) => setTimeout(r, 20)));

async function mount(client = new QueryClient({ defaultOptions: { queries: { retry: false } } })) {
    const errors: unknown[] = [];
    const root: Root = createRoot(document.createElement('div'), { onUncaughtError: (e) => errors.push(e) });
    await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(Shell))));
    // Let the membership query settle (react-query notifies on a timer).
    await settle();
    return { client, errors, root };
}

async function mountShell() {
    const { errors, root } = await mount();
    act(() => root.unmount());
    return errors;
}

const persistedOwner = () => JSON.parse(localStorage.getItem('fc_workspace') ?? '{}').state?.activeOwnerId;

describe('useActiveWorkspace', () => {
    beforeEach(() => {
        renders = 0;
        resolved = [];
        localStorage.clear();
        api.listMemberships.mockImplementation(() => Promise.reject(new Error('JWT expired')));
        useAuthStore.setState({ user: null });
        useWorkspaceStore.setState({ activeOwnerId: null, ownerPlanById: {} });
    });

    it('settles before login when the plan map is subscribed beside it', async () => {
        expect(await mountShell()).toEqual([]);
    });

    // FC-3K: an expired session fails the membership read, leaving data undefined.
    it('settles when the membership read fails', async () => {
        useAuthStore.setState({ user: { id: 'user-1' } as never });
        expect(await mountShell()).toEqual([]);
    });

    describe('stored team workspace', () => {
        beforeEach(() => {
            useAuthStore.setState({ user: { id: 'me' } as never });
            useWorkspaceStore.setState({ activeOwnerId: 'team-owner' });
        });

        it('keeps the selection and the last known host plan when the membership read fails', async () => {
            useWorkspaceStore.setState({ ownerPlanById: { 'team-owner': 'team' } });
            const { errors, root } = await mount();
            expect(errors).toEqual([]);
            expect(useWorkspaceStore.getState().activeOwnerId).toBe('team-owner');
            expect(persistedOwner()).toBe('team-owner');
            expect(resolved[resolved.length - 1]).toBe('team-owner');
            expect(resolved).not.toContain('me');
            expect(useWorkspaceStore.getState().ownerPlanById).toEqual({ 'team-owner': 'team' });
            // Settles: a loop would hit React's update-depth limit long before this.
            expect(renders).toBeLessThan(10);
            act(() => root.unmount());
        });

        it('keeps the selection while a read after a failure is still in flight', async () => {
            const { client, root } = await mount();
            api.listMemberships.mockImplementation(() => new Promise(() => {}));
            await act(async () => {
                void client.invalidateQueries({ queryKey: organizationKeys.all });
            });
            await settle();
            expect(useWorkspaceStore.getState().activeOwnerId).toBe('team-owner');
            expect(persistedOwner()).toBe('team-owner');
            expect(resolved).not.toContain('me');
            act(() => root.unmount());
        });

        it('keeps the selection when a later read shows the membership', async () => {
            const { client, root } = await mount();
            api.listMemberships.mockImplementation(async () => [teamMembership]);
            await act(() => client.invalidateQueries({ queryKey: organizationKeys.all }));
            await settle();
            expect(useWorkspaceStore.getState().activeOwnerId).toBe('team-owner');
            expect(useWorkspaceStore.getState().ownerPlanById).toEqual({ 'team-owner': 'team' });
            // Persisted so plan gates match the stored owner when a later launch cannot read memberships.
            expect(JSON.parse(localStorage.getItem('fc_workspace') ?? '{}').state?.ownerPlanById).toEqual({
                'team-owner': 'team',
            });
            expect(resolved[resolved.length - 1]).toBe('team-owner');
            expect(resolved).not.toContain('me');
            act(() => root.unmount());
        });

        it('resets to personal when a later read shows no membership', async () => {
            const { client, root } = await mount();
            api.listMemberships.mockImplementation(async () => []);
            await act(() => client.invalidateQueries({ queryKey: organizationKeys.all }));
            await settle();
            expect(useWorkspaceStore.getState().activeOwnerId).toBeNull();
            expect(persistedOwner()).toBeNull();
            expect(resolved[resolved.length - 1]).toBe('me');
            act(() => root.unmount());
        });

        it('resets to personal when the first read shows no membership', async () => {
            api.listMemberships.mockImplementation(async () => []);
            const { root } = await mount();
            expect(useWorkspaceStore.getState().activeOwnerId).toBeNull();
            expect(resolved[resolved.length - 1]).toBe('me');
            act(() => root.unmount());
        });

        it('retries the failed read when another consumer mounts', async () => {
            const { client, root } = await mount();
            const calls = api.listMemberships.mock.calls.length;
            api.listMemberships.mockImplementation(async () => [teamMembership]);
            const second = createRoot(document.createElement('div'));
            await act(async () => second.render(createElement(QueryClientProvider, { client }, createElement(Shell))));
            await settle();
            expect(api.listMemberships.mock.calls.length).toBe(calls + 1);
            expect(useWorkspaceStore.getState().ownerPlanById).toEqual({ 'team-owner': 'team' });
            act(() => second.unmount());
            act(() => root.unmount());
        });
    });

    it('stays personal when the read fails on the personal workspace', async () => {
        useAuthStore.setState({ user: { id: 'me' } as never });
        const { root } = await mount();
        expect(useWorkspaceStore.getState().activeOwnerId).toBeNull();
        expect(resolved[resolved.length - 1]).toBe('me');
        act(() => root.unmount());
    });
});
