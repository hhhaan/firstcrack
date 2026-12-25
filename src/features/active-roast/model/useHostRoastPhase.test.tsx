// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { useRoastingStore } from './status';
import { useHostRoastPhase } from './useHostRoastPhase';

const invoke = vi.hoisted(() => vi.fn(async (_command: string, _args: unknown) => undefined));
vi.mock('@tauri-apps/api/core', () => ({ isTauri: () => true, invoke }));

it('tells the host each live phase and releases it when the roast runtime goes away', () => {
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const Host = () => {
        useHostRoastPhase();
        return null;
    };
    const root = createRoot(document.createElement('div'));
    act(() => root.render(createElement(Host)));
    act(() => useRoastingStore.setState({ phase: 'roasting' }));
    act(() => root.unmount());
    const phases = invoke.mock.calls.filter(([command]) => command === 'set_roast_phase').map(([, args]) => args);
    expect(phases).toEqual([{ phase: 'idle' }, { phase: 'roasting' }, { phase: 'idle' }]);
    useRoastingStore.setState({ phase: 'idle' });
    vi.unstubAllGlobals();
});
