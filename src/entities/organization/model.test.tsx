// @vitest-environment jsdom
import { useAuthStore } from '@shared/store/auth';
import { useWorkspaceStore } from '@shared/store/workspace';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { useActiveWorkspace } from './model';

vi.mock('./api', () => ({
    organizationApi: { listMemberships: () => Promise.reject(new Error('JWT expired')) },
}));

// AppShell shape since 1.3.29: the workspace hook plus a plan subscription in one component.
function Shell() {
    useActiveWorkspace();
    useWorkspaceStore((s) => s.ownerPlanById);
    return null;
}

async function mountShell() {
    const errors: unknown[] = [];
    const root = createRoot(document.createElement('div'), { onUncaughtError: (e) => errors.push(e) });
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(Shell))));
    // Let the membership query settle (react-query notifies on a timer).
    await act(() => new Promise((r) => setTimeout(r, 20)));
    act(() => root.unmount());
    return errors;
}

describe('useActiveWorkspace', () => {
    beforeEach(() => {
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
});
