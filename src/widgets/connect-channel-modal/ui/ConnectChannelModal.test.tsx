// @vitest-environment jsdom
import { salesChannelApi } from '@entities/sales-channel';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { ConnectChannelModal } from './ConnectChannelModal';

vi.mock('@shared/lib/supabase', () => ({ supabase: {} }));
vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner', isWorkspaceReady: true }),
}));
vi.mock('@tauri-apps/plugin-opener', () => ({ openUrl: vi.fn(async () => {}) }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const settle = () => act(async () => new Promise((resolve) => setTimeout(resolve, 20)));
const pressEscape = () =>
    act(async () => {
        document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));
    });

it('keeps the Cafe24 code step open on Escape, because closing would lose the approved connection', async () => {
    vi.spyOn(salesChannelApi, 'startCafe24OAuth').mockResolvedValue({
        authorizeUrl: 'https://x.test',
        confirmId: 'id',
    });
    const onClose = vi.fn();
    const root = createRoot(document.body.appendChild(document.createElement('div')));
    await act(async () =>
        root.render(
            <QueryClientProvider client={new QueryClient()}>
                <ConnectChannelModal open platform="cafe24" onClose={onClose} />
            </QueryClientProvider>,
        ),
    );
    await pressEscape();
    expect(onClose).toHaveBeenCalledOnce();
    onClose.mockClear();

    const mall = document.querySelector<HTMLInputElement>('input[name="mallId"]') as HTMLInputElement;
    await act(async () => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(mall, 'my-mall');
        mall.dispatchEvent(new Event('input', { bubbles: true }));
    });
    document.querySelector<HTMLButtonElement>('button[type="submit"]')?.click();
    await settle();
    expect(document.activeElement?.id).toBe('channel-cafe24-code');

    await pressEscape();
    expect(onClose).not.toHaveBeenCalled();
    act(() => root.unmount());
});
