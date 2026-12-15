// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MoveToApplicationsCard } from './MoveToApplicationsCard';

const invoke = vi.hoisted(() => vi.fn());
const show = vi.hoisted(() => vi.fn());
vi.mock('@tauri-apps/api/core', () => ({ invoke, isTauri: () => true }));
vi.mock('@shared/store/toast', () => ({ useToastStore: { getState: () => ({ show }) } }));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

let root: Root;
let container: HTMLDivElement;

const settle = () =>
    act(async () => {
        await new Promise((resolve) => setTimeout(resolve));
    });
const mount = async () => {
    root = createRoot(container);
    const client = new QueryClient();
    await act(async () =>
        root.render(createElement(QueryClientProvider, { client }, createElement(MoveToApplicationsCard))),
    );
    await settle();
};
const press = async (label: string) => {
    const button = [...container.querySelectorAll('button')].find((item) => item.textContent === label);
    await act(async () => button?.click());
    await settle();
};
const respond = (responses: Record<string, unknown>) =>
    invoke.mockImplementation(async (command: string) => {
        const response = responses[command];
        if (response instanceof Error) throw response.message;
        return response;
    });

beforeEach(() => {
    invoke.mockReset();
    show.mockReset();
    container = document.body.appendChild(document.createElement('div'));
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

it('stays hidden where updates can install', async () => {
    respond({ app_location_status: { needsMove: false } });
    await mount();
    expect(container.textContent).toBe('');
});

it('moves only when asked', async () => {
    respond({ app_location_status: { needsMove: true }, move_to_applications: { cancelled: false } });
    await mount();
    expect(invoke).not.toHaveBeenCalledWith('move_to_applications');
    await press('appLocation.move');
    expect(invoke).toHaveBeenCalledWith('move_to_applications');
});

it('hides for this launch on Later without moving', async () => {
    respond({ app_location_status: { needsMove: true } });
    await mount();
    await press('appLocation.later');
    expect(container.textContent).toBe('');
    expect(invoke).not.toHaveBeenCalledWith('move_to_applications');
});

it('keeps the card and explains when the move fails or is cancelled', async () => {
    respond({ app_location_status: { needsMove: true }, move_to_applications: { cancelled: true } });
    await mount();
    await press('appLocation.move');
    expect(show).toHaveBeenLastCalledWith('appLocation.cancelled', 'info');

    respond({ app_location_status: { needsMove: true }, move_to_applications: new Error('codesign failed') });
    await press('appLocation.move');
    expect(show).toHaveBeenLastCalledWith('appLocation.failed');
    expect(container.textContent).toContain('appLocation.title');
});
