// @vitest-environment jsdom
import { salesChannelApi } from '@entities/sales-channel';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { Cafe24ConfirmForm } from './Cafe24ConfirmForm';

vi.mock('@shared/lib/supabase', () => ({ supabase: {} }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let container: HTMLDivElement;
let root: Root;
const onConnected = vi.fn();

beforeEach(async () => {
    onConnected.mockReset();
    container = document.body.appendChild(document.createElement('div'));
    root = createRoot(container);
    await act(async () =>
        root.render(
            <QueryClientProvider client={new QueryClient()}>
                <Cafe24ConfirmForm
                    confirmId="id"
                    workspaceOwnerId="owner"
                    onConnected={onConnected}
                    onCancel={vi.fn()}
                />
            </QueryClientProvider>,
        ),
    );
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
    vi.restoreAllMocks();
});

const submitButton = () => container.querySelector<HTMLButtonElement>('button[type="submit"]');
const type = (value: string) =>
    act(async () => {
        const input = container.querySelector('input') as HTMLInputElement;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
const submit = () =>
    act(async () => {
        submitButton()?.click();
        await new Promise((resolve) => setTimeout(resolve, 0));
    });

it('keeps the form open on a wrong code and closes once connected', async () => {
    const confirm = vi.spyOn(salesChannelApi, 'confirmCafe24OAuth').mockResolvedValueOnce('wrong_code');
    expect(submitButton()?.disabled).toBe(true);
    expect(document.activeElement).toBe(container.querySelector('input'));
    await type('12 34-56');
    await submit();
    expect(confirm).toHaveBeenCalledWith('id', '123456');
    expect(container.querySelector('[role="alert"]')?.textContent).toBe('orders.channel.oauthCodeWrong');
    expect(onConnected).not.toHaveBeenCalled();

    confirm.mockResolvedValueOnce('connected');
    await submit();
    expect(onConnected).toHaveBeenCalledOnce();
});
