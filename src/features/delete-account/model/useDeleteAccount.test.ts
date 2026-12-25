// @vitest-environment jsdom
import { readLastLoginEmail, rememberLastLoginEmail } from '@shared/lib/last-login-email';
import { useAuthStore } from '@shared/store/auth';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
    deleteAccount: vi.fn(),
    location: vi.fn(async () => {}),
    overheads: vi.fn(async () => {}),
    flush: vi.fn(async () => {}),
}));
vi.mock('../api/deleteAccount', () => ({ deleteAccount: mocks.deleteAccount }));
vi.mock('@shared/lib/locationStore', () => ({ locationStore: { forget: mocks.location } }));
vi.mock('@shared/lib/pricingStore', () => ({ forgetFixedOverheads: mocks.overheads }));
vi.mock('@shared/lib/settings-store', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@shared/lib/settings-store')>()),
    settingsFlush: mocks.flush,
}));

import { useDeleteAccount } from './useDeleteAccount';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const forgetRoasts = vi.fn(async () => {});
const run = async () => {
    const client = new QueryClient();
    client.setQueryData(['x'], 1);
    const root = createRoot(document.createElement('div'));
    let api: ReturnType<typeof useDeleteAccount> | undefined;
    const Probe = () => {
        api = useDeleteAccount(forgetRoasts);
        return null;
    };
    act(() => root.render(createElement(QueryClientProvider, { client }, createElement(Probe))));
    await act(async () => {
        await api?.remove('me@example.com');
    });
    act(() => root.unmount());
    return client;
};

describe('useDeleteAccount', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        rememberLastLoginEmail('me@example.com');
        useAuthStore.setState({
            user: { id: 'me', email: 'Me@example.com' } as never,
            signOut: vi.fn().mockRejectedValue(new Error('offline')),
        });
    });

    it('removes the account records on this device even when sign-out fails', async () => {
        mocks.deleteAccount.mockResolvedValue(null);
        const client = await run();
        expect(forgetRoasts).toHaveBeenCalledWith('me');
        expect(mocks.location).toHaveBeenCalledWith('me');
        expect(mocks.overheads).toHaveBeenCalledWith('me');
        expect(mocks.flush).toHaveBeenCalledTimes(1);
        expect(readLastLoginEmail()).toBe('');
        expect(client.getQueryData(['x'])).toBeUndefined();
    });

    it('removes the records when the session ends before the answer arrives', async () => {
        mocks.deleteAccount.mockImplementation(async () => {
            useAuthStore.setState({ user: null });
            return null;
        });
        await run();
        expect(forgetRoasts).toHaveBeenCalledWith('me');
    });

    it('keeps another account remembered address', async () => {
        rememberLastLoginEmail('you@example.com');
        mocks.deleteAccount.mockResolvedValue(null);
        await run();
        expect(readLastLoginEmail()).toBe('you@example.com');
    });

    it('removes nothing when the server refuses', async () => {
        mocks.deleteAccount.mockResolvedValue('active_subscription');
        await run();
        expect(forgetRoasts).not.toHaveBeenCalled();
        expect(readLastLoginEmail()).toBe('me@example.com');
    });
});
