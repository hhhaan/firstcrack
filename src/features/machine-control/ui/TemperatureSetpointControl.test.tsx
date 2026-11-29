// @vitest-environment jsdom
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { TemperatureSetpointControl } from './TemperatureSetpointControl';

const setTemperatureSetpoint = vi.hoisted(() => vi.fn());
vi.mock('@shared/lib/sidecar', () => ({ sidecar: { setTemperatureSetpoint } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
    vi.clearAllMocks();
    onlineManager.setOnline(true);
});

it('starts empty and applies immediately offline, only on Apply and within bounds', async () => {
    onlineManager.setOnline(false);
    setTemperatureSetpoint.mockResolvedValue({ ok: true, sv: 210.5 });
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const render = (disabled: boolean) =>
        act(() =>
            root.render(
                createElement(
                    QueryClientProvider,
                    { client },
                    createElement(TemperatureSetpointControl, {
                        limit: { min: 0, max: 480, unit: 'C' },
                        connectionEpoch: 7,
                        disabled,
                    }),
                ),
            ),
        );
    render(false);
    const input = host.querySelector('input');
    const form = host.querySelector('form');
    const button = host.querySelector('button');
    if (!input || !form || !button) throw new Error('missing SV control');
    const edit = (value: string) =>
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
            input.dispatchEvent(new Event('input', { bubbles: true }));
        });
    const submit = () =>
        act(async () => {
            form.dispatchEvent(new Event('submit', { bubbles: true, cancelable: true }));
        });

    expect(input.value).toBe('');
    expect(button.disabled).toBe(true);
    expect(setTemperatureSetpoint).not.toHaveBeenCalled();
    edit('210.5');
    expect(setTemperatureSetpoint).not.toHaveBeenCalled();
    await submit();
    expect(setTemperatureSetpoint).toHaveBeenCalledExactlyOnceWith(210.5, 7);

    edit('481');
    expect(button.disabled).toBe(true);
    await submit();
    render(true);
    edit('200');
    await submit();
    expect(setTemperatureSetpoint).toHaveBeenCalledTimes(1);
    act(() => root.unmount());
    host.remove();
    client.clear();
});
