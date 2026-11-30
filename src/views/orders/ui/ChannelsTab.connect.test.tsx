// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ChannelsTab } from './ChannelsTab';

const { mutateAsync, refetch } = vi.hoisted(() => ({ mutateAsync: vi.fn(), refetch: vi.fn() }));
vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner', isWorkspaceReady: true }),
}));
vi.mock('@entities/sales-channel', () => ({
    useSalesChannels: () => ({ data: [], isLoading: false, refetch }),
    useDisconnectChannel: () => ({ isPending: false }),
    useSyncOrders: () => ({ isPending: false, mutateAsync }),
    useSetAutoFulfill: () => ({ isPending: false }),
    useConnectChannel: () => ({ isPending: false, mutateAsync }),
    useStartCafe24OAuth: () => ({ isPending: false, mutateAsync }),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn() }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe('channel connection selection', () => {
    let host: HTMLDivElement;
    let root: Root;

    beforeEach(async () => {
        vi.clearAllMocks();
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        await act(async () => root.render(<ChannelsTab />));
    });

    afterEach(async () => {
        await act(async () => root.unmount());
        host.remove();
    });

    const button = (text: string) => {
        const node = [...document.querySelectorAll('button')].find((item) => item.textContent?.trim() === text);
        if (!node) throw new Error(`Missing button: ${text}`);
        return node;
    };
    const click = async (node: HTMLElement) => {
        await act(async () => {
            node.focus();
            node.click();
        });
    };
    const pressEscape = async () => {
        await act(async () => {
            document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
        });
        await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    };

    it.each([
        ['naver', 'channel-client-id'],
        ['cafe24', 'channel-mall-id'],
        ['shopify', 'channel-shop-domain'],
    ])('opens only the selected %s form and returns focus to the opener', async (platform, inputId) => {
        const opener = button('orders.channel.connectChannel');
        expect(host.querySelectorAll('button')).toHaveLength(1);
        await click(opener);
        expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
        expect(document.querySelector('input')).toBeNull();
        for (const provider of ['naver', 'cafe24', 'shopify']) {
            expect(button(`orders.channel.connect.${provider}`)).toBeTruthy();
        }

        await click(button(`orders.channel.connect.${platform}`));
        const dialog = document.querySelector('[role="dialog"]');
        expect(document.querySelectorAll('[role="dialog"]')).toHaveLength(1);
        expect(dialog?.querySelector(`#${inputId}`)).not.toBeNull();
        expect(document.activeElement).toBe(dialog);
        expect(mutateAsync).not.toHaveBeenCalled();

        await pressEscape();
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        expect(document.activeElement).toBe(opener);
        await click(opener);
        expect(document.querySelector('input')).toBeNull();
        expect(button('orders.channel.connect.naver')).toBeTruthy();
    });

    it('dismisses the channel picker with Escape', async () => {
        const opener = button('orders.channel.connectChannel');
        await click(opener);
        await pressEscape();
        expect(document.querySelector('[role="dialog"]')).toBeNull();
        expect(document.activeElement).toBe(opener);
    });
});
