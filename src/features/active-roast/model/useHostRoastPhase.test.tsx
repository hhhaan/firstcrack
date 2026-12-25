// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useRoastingStore } from './status';
import { useHostRoastPhase } from './useHostRoastPhase';

const invoke = vi.hoisted(() => vi.fn(async (_command: string, _args: unknown) => undefined));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke }));
const capture = vi.hoisted(() => vi.fn());
vi.mock('@shared/lib/logger', () => ({ logger: { capture } }));

const Host = () => {
    useHostRoastPhase();
    return null;
};
const sent = () => invoke.mock.calls.map(([, args]) => (args as { phase: string }).phase);
let root: Root;
beforeEach(() => {
    vi.clearAllMocks();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    root = createRoot(document.createElement('div'));
});
afterEach(async () => {
    await act(async () => root.unmount());
    useRoastingStore.setState({ phase: 'idle' });
    vi.unstubAllGlobals();
});

it('tells the host each live phase and releases it when the roast runtime goes away', async () => {
    await act(async () => root.render(createElement(Host)));
    await act(async () => useRoastingStore.setState({ phase: 'roasting' }));
    await act(async () => root.unmount());
    expect(sent()).toEqual(['idle', 'roasting', 'idle']);
});

it('sends the phase of the moment again after one failure and reports only a second one', async () => {
    let fail!: (error: Error) => void;
    invoke.mockImplementationOnce(() => new Promise((_, reject) => (fail = reject)));
    await act(async () => root.render(createElement(Host)));
    await act(async () => useRoastingStore.setState({ phase: 'roasting' }));
    await act(async () => fail(new Error('ipc')));
    expect(sent()).toEqual(['idle', 'roasting', 'roasting']);
    expect(capture).not.toHaveBeenCalled();

    invoke.mockRejectedValueOnce(new Error('ipc')).mockRejectedValueOnce(new Error('ipc'));
    await act(async () => useRoastingStore.setState({ phase: 'ended' }));
    expect(capture).toHaveBeenCalledOnce();
});
