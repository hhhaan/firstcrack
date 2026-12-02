// @vitest-environment jsdom
import { useAuthStore } from '@shared/store/auth';
import { useWorkspaceStore } from '@shared/store/workspace';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it } from 'vitest';
import { useActiveWorkspace } from './model';

// AppShell shape since 1.3.29: the workspace hook plus a plan subscription in one component.
function Shell() {
    useActiveWorkspace();
    useWorkspaceStore((s) => s.ownerPlanById);
    return null;
}

describe('useActiveWorkspace', () => {
    beforeEach(() => {
        useAuthStore.setState({ user: null });
        useWorkspaceStore.setState({ activeOwnerId: null, ownerPlanById: {} });
    });

    it('settles before login when the plan map is subscribed beside it', () => {
        const errors: unknown[] = [];
        const root = createRoot(document.createElement('div'), { onUncaughtError: (e) => errors.push(e) });
        act(() => root.render(createElement(QueryClientProvider, { client: new QueryClient() }, createElement(Shell))));
        act(() => root.unmount());
        expect(errors).toEqual([]);
    });
});
