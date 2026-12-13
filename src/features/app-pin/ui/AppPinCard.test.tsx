// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri: () => true }));
vi.mock('@shared/lib/settings-store', () => ({
    settingsGet: vi.fn().mockResolvedValue(undefined),
    settingsSet: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

const mount = async () => {
    // A fresh module is a fresh launch: the stored answer is read again.
    vi.resetModules();
    const { AppPinCard } = await import('./AppPinCard');
    root = createRoot(container);
    const client = new QueryClient();
    await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(AppPinCard))));
    await act(async () => {
        await new Promise((resolve) => setTimeout(resolve));
    });
};
const press = async (label: string) => {
    const button = [...container.querySelectorAll('button')].find((item) => item.textContent === label);
    await act(async () => {
        button?.click();
        await new Promise((resolve) => setTimeout(resolve));
    });
};
const commands = () => invoke.mock.calls.map(([name]) => name);

beforeEach(() => {
    localStorage.clear();
    invoke.mockReset();
    container = document.body.appendChild(document.createElement('div'));
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

it('stays hidden when the app cannot be added', async () => {
    invoke.mockResolvedValue(null);
    await mount();
    expect(container.textContent).toBe('');
});

it('never touches the Dock on decline and does not ask on the next launch', async () => {
    invoke.mockResolvedValue('dock');
    await mount();
    await press('appPin.decline');
    expect(container.textContent).toBe('');
    act(() => root.unmount());
    await mount();
    expect(container.textContent).toBe('');
    expect(commands()).toEqual(['app_pin_target']);
});

it.each([
    { name: 'adds', pin: () => Promise.resolve(), message: 'appPin.added' },
    { name: 'explains the manual way when adding fails', pin: () => Promise.reject('no'), message: 'appPin.failed' },
])('$name and closes', async ({ pin, message }) => {
    invoke.mockImplementation((name: string) => (name === 'pin_to_dock' ? pin() : Promise.resolve('dock')));
    await mount();
    const { useToastStore: toasts } = await import('@shared/store/toast');
    await press('appPin.add');
    expect(commands()).toEqual(['app_pin_target', 'pin_to_dock']);
    expect(toasts.getState().toasts.map((toast) => toast.message)).toEqual([message]);
    expect(container.textContent).toBe('');
});

it('only explains how to pin on Windows, once', async () => {
    invoke.mockResolvedValue('taskbar');
    await mount();
    expect(container.textContent).toContain('appPin.taskbarDescription');
    expect(container.textContent).not.toContain('appPin.add');
    await press('appPin.taskbarConfirm');
    act(() => root.unmount());
    await mount();
    expect(container.textContent).toBe('');
    expect(commands()).toEqual(['app_pin_target']);
});
