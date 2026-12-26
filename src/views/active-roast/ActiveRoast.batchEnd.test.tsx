// @vitest-environment jsdom
// Pins the batch-end transitions as the view wires them: Drop (command / auto), End, Drop cancel.

import { useBbpStore } from '@features/active-roast/model/bbp';
import { readPendingRoastSave } from '@features/active-roast/model/pendingRoastSave';
import { useRoastingStore } from '@features/active-roast/model/status';
import * as autoDetection from '@features/active-roast/model/useAutoDetection';
import * as machineControlFeature from '@features/machine-control';
import { _resetTsvWriterForTests, sessionTsvPath } from '@shared/lib/tsv-writer';
import { useAuthStore } from '@shared/store/auth';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActiveRoast } from './ActiveRoast';
import { ActiveRoastRuntime } from './ActiveRoastRuntime';
import * as saveFlowModule from './model/useRoastSaveFlow';

vi.mock('./model/useSidecarPolling', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./model/useSidecarPolling')>()),
    useSidecarPolling: vi.fn(),
}));

const workspace = vi.hoisted(() => ({ owner: '', ready: false }));

const chart = vi.hoisted(() => ({
    containPixel: vi.fn(() => true),
    convertFromPixel: vi.fn(() => Number.NaN),
    convertToPixel: vi.fn(() => Number.NaN),
    dispatchAction: vi.fn(),
    dispose: vi.fn(),
    getDataURL: vi.fn(() => ''),
    getOption: vi.fn(() => ({})),
    getWidth: () => 800,
    getZr: () => ({ off: vi.fn(), on: vi.fn() }),
    off: vi.fn(),
    on: vi.fn(),
    resize: vi.fn(),
    setOption: vi.fn(),
}));

vi.mock('echarts', () => ({
    init: vi.fn(() => chart),
    graphic: { clipRectByRect: vi.fn(() => null) },
}));

vi.mock('react-i18next', () => {
    const t = (key: string) => key;
    return { useTranslation: () => ({ t, i18n: { language: 'en' } }) };
});

vi.mock('@entities/organization', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@entities/organization')>();
    return {
        ...actual,
        useActiveWorkspace: () => ({ workspaceOwnerId: workspace.owner, isWorkspaceReady: workspace.ready }),
    };
});

vi.mock('@features/active-roast/lib/alertSound', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@features/active-roast/lib/alertSound')>();
    return { ...actual, primeAlertAudio: () => undefined };
});

vi.mock('@tauri-apps/api/event', () => ({
    listen: vi.fn(() => Promise.resolve(() => undefined)),
}));

vi.mock('@tauri-apps/api/window', () => ({
    getCurrentWindow: () => ({
        onCloseRequested: () => Promise.resolve(() => undefined),
        setTitle: () => Promise.resolve(),
    }),
}));

vi.mock('@tauri-apps/plugin-dialog', () => ({
    ask: vi.fn(() => Promise.resolve(false)),
    message: vi.fn(() => Promise.resolve()),
}));

vi.mock('@shared/lib/settings-store', () => ({
    settingsGet: async () => undefined,
    settingsSet: async () => undefined,
    settingsFlush: async () => undefined,
    SETTINGS_STORE_FILE: 'settings.json',
    SETTINGS_SAVE_DEBOUNCE_MS: 200,
}));

vi.mock('@shared/lib/sidecar', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@shared/lib/sidecar')>();
    return {
        ...actual,
        subscribeSidecarSettings: vi.fn(() => () => {}),
        sidecar: {
            ...actual.sidecar,
            waitUntilReady: () => new Promise(() => undefined),
            getStatus: vi.fn().mockResolvedValue({ connected: true, control: { writable: false, limits: {} } }),
            getTemperatures: vi.fn().mockResolvedValue({
                bt: null,
                et: null,
                ror: 0,
                ror_et: 0,
                heater: null,
                fan: 0,
                drum: 0,
            }),
            updateSettings: vi.fn().mockResolvedValue(undefined),
            startRoast: vi.fn().mockResolvedValue(undefined),
            resetRoast: vi.fn().mockResolvedValue({ ok: true }),
            enterStandby: vi.fn().mockResolvedValue(undefined),
            setControl: vi.fn().mockResolvedValue({ applied: {} }),
        },
    };
});

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const flushMicrotasks = async () => {
    await act(async () => {
        await Promise.resolve();
        await Promise.resolve();
    });
};

const realAutoDetection = autoDetection.useAutoDetection;
const realComposition = machineControlFeature.useMachineControlComposition;
const realSaveFlow = saveFlowModule.useRoastSaveFlow;

type AutoDetectionParams = Parameters<typeof realAutoDetection>[0];

/** Order of the cross-hook calls the batch end makes. */
const order: string[] = [];
// Stable wrapper identity per original function, so effects keyed on these do not re-run.
const wrappers = new WeakMap<object, unknown>();
const record = <F extends (...args: never[]) => unknown>(name: string, fn: F): F => {
    const cached = wrappers.get(fn);
    if (cached) return cached as F;
    const wrapped = ((...args: Parameters<F>) => {
        order.push(args.length > 0 ? `${name}:${JSON.stringify(args)}` : name);
        return fn(...args);
    }) as F;
    wrappers.set(fn, wrapped);
    return wrapped;
};
const replayWrappers = new WeakMap<object, unknown>();

let lastDetectionParams: AutoDetectionParams | null = null;
let lastDischarge: ((event: machineControlFeature.DischargeDelivery) => void) | undefined;

const point = (time: number, bt: number) => ({
    time,
    label: '',
    bt,
    et: 210,
    ror: 0,
    ror_et: 0,
    heater: 40,
    fan: 30,
    drum: 50,
});

const seedRoasting = () => {
    const now = Date.now();
    useRoastingStore.setState({
        phase: 'roasting',
        sidecarConnected: true,
        sessionId: 'sess-end',
        sessionOwnerId: 'owner',
        roastStartMs: now - 600_000,
        elapsed: 600,
        awaitingNextCharge: false,
        heatHoldAfterDrop: false,
        liveData: null,
        reconnecting: false,
        livePoints: [point(0, 200), point(300, 150), point(600, 205)],
        logEntries: [
            { id: 'charge', time: '0:00', timeSec: 0, event: 'Charge', temp: '200.0°C', tempC: 200, note: '' },
            { id: 'fc', time: '8:00', timeSec: 480, event: 'FC Start', temp: '196.0°C', tempC: 196, note: '' },
        ],
    });
};

describe('ActiveRoast batch end transitions', () => {
    let host: HTMLDivElement;
    let root: Root;
    let queryClient: QueryClient;
    const tsvWrites: string[] = [];
    const spies: Array<{ mockRestore: () => void }> = [];

    const mount = () => {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
        act(() => {
            root.render(
                createElement(
                    QueryClientProvider,
                    { client: queryClient },
                    createElement(
                        Fragment,
                        null,
                        createElement(ActiveRoastRuntime, { isActive: true }),
                        createElement(ActiveRoast, { isActive: true }),
                    ),
                ),
            );
        });
    };

    const deliver = (event: machineControlFeature.DischargeDelivery) => {
        expect(lastDischarge).toBeTypeOf('function');
        act(() => lastDischarge?.(event));
    };

    const dropMark = () =>
        useRoastingStore.getState().completed?.snapshot.logEntries.find((entry) => entry.event === 'Drop');

    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
        vi.setSystemTime(new Date('2026-09-28T03:00:00.000Z'));
        vi.stubGlobal(
            'ResizeObserver',
            class {
                observe() {}
                unobserve() {}
                disconnect() {}
            },
        );
        Object.defineProperty(window, '__TAURI_INTERNALS__', { configurable: true, value: {} });
        workspace.owner = 'owner';
        workspace.ready = true;
        order.length = 0;
        tsvWrites.length = 0;
        lastDetectionParams = null;
        lastDischarge = undefined;
        localStorage.clear();
        _resetTsvWriterForTests({
            write: async (path) => {
                tsvWrites.push(path);
            },
            remove: async () => undefined,
        });
        useBbpStore.getState().abort();
        useRoastingStore.getState().reset();
        spies.push(
            vi.spyOn(autoDetection, 'useAutoDetection').mockImplementation((params) => {
                lastDetectionParams = params;
                const real = realAutoDetection(params);
                return {
                    ...real,
                    resetAutoDetection: record('reset', real.resetAutoDetection),
                    disableAutoDrop: record('disable-drop', real.disableAutoDrop),
                    holdAutoDrop: record('hold-drop', real.holdAutoDrop),
                    releaseAutoDropHold: record('release-drop', real.releaseAutoDropHold),
                    holdAutoChargeUntilRecovery: record('hold-charge', real.holdAutoChargeUntilRecovery),
                };
            }),
            vi.spyOn(machineControlFeature, 'useMachineControlComposition').mockImplementation((input) => {
                lastDischarge = input.onDischargeDelivery;
                const real = realComposition(input);
                let replay = replayWrappers.get(real.replay) as typeof real.replay | undefined;
                if (!replay) {
                    replay = { ...real.replay, restore: record('replay-restore', real.replay.restore) };
                    replayWrappers.set(real.replay, replay);
                }
                return { ...real, replay };
            }),
            vi.spyOn(saveFlowModule, 'useRoastSaveFlow').mockImplementation((params) => {
                const real = realSaveFlow(params);
                return {
                    ...real,
                    flow: { ...real.flow, closeSummary: record('close-summary', real.flow.closeSummary) },
                };
            }),
        );
    });

    afterEach(async () => {
        act(() => root?.unmount());
        host?.remove();
        queryClient?.clear();
        for (const spy of spies.splice(0)) spy.mockRestore();
        await flushMicrotasks();
        useBbpStore.getState().abort();
        useRoastingStore.getState().reset();
        localStorage.clear();
        _resetTsvWriterForTests();
        vi.unstubAllGlobals();
        vi.useRealTimers();
        Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
    });

    it('End holds automatic Charge after the reset and leaves automatic Drop alone', async () => {
        seedRoasting();
        mount();
        await flushMicrotasks();
        const end = host.querySelector<HTMLButtonElement>('[data-testid="roast-end"]');
        expect(end).not.toBeNull();
        act(() => end?.click());
        const confirm = document.body.querySelector<HTMLButtonElement>('[data-testid="end-roast-confirm"]');
        expect(confirm).not.toBeNull();
        order.length = 0;
        act(() => confirm?.click());
        expect(useRoastingStore.getState().completed?.snapshot.logEntries.some((e) => e.event === 'End')).toBe(true);
        expect(order).toEqual(['reset', 'hold-charge']);
    });

    it('discharge started holds automatic Drop; accepted applies Drop at the command sample once', async () => {
        seedRoasting();
        mount();
        await flushMicrotasks();
        order.length = 0;
        deliver({ phase: 'started', timeSec: 600, bt: 205 });
        expect(order).toEqual(['hold-drop']);
        expect(useRoastingStore.getState().phase).toBe('roasting');
        deliver({ phase: 'settled', accepted: true, timeSec: 600, bt: 205 });
        expect(order).toEqual(['hold-drop', 'release-drop', 'disable-drop', 'reset', 'disable-drop', 'hold-charge']);
        expect(dropMark()).toMatchObject({ timeSec: 600, tempC: 205 });

        // A later temperature-based detection does not move the command's Drop mark.
        order.length = 0;
        act(() => lastDetectionParams?.onAutoDrop({ timeSec: 640, bt: 190 }));
        expect(dropMark()).toMatchObject({ timeSec: 600, tempC: 205 });
        expect(order).toEqual(['disable-drop']);
    });

    it('a rejected discharge delivery releases the hold and is not a Drop', async () => {
        seedRoasting();
        mount();
        await flushMicrotasks();
        order.length = 0;
        deliver({ phase: 'started', timeSec: 600, bt: 205 });
        deliver({ phase: 'settled', accepted: false, timeSec: 600, bt: 205 });
        expect(order).toEqual(['hold-drop', 'release-drop']);
        expect(useRoastingStore.getState().phase).toBe('roasting');
        expect(useRoastingStore.getState().completed).toBeNull();
    });

    it.each([false, true])(
        'Drop cancel restores Replay (%s) before closing the summary, TSV and checkpoint',
        async (replayActive) => {
            seedRoasting();
            mount();
            await flushMicrotasks();
            deliver({ phase: 'started', timeSec: 600, bt: 205 });
            deliver({ phase: 'settled', accepted: true, timeSec: 600, bt: 205 });
            const completed = useRoastingStore.getState().completed;
            expect(completed?.restore).toBeTruthy();
            expect(readPendingRoastSave('owner', 'sess-end')).not.toBeNull();
            if (replayActive && completed?.restore) {
                // Read before the callback: property narrowing does not reach into closures.
                const restore = completed.restore;
                act(() =>
                    useRoastingStore.setState({
                        completed: { ...completed, restore: { ...restore, replayActive: true } },
                    }),
                );
            }
            await flushMicrotasks();
            tsvWrites.length = 0;
            order.length = 0;
            const close = document.body.querySelector<HTMLButtonElement>('[data-testid="roast-summary-close"]');
            expect(close?.getAttribute('aria-label')).toBe('activeRoast.unsaved.cancelDrop');
            act(() => close?.click());
            await flushMicrotasks();
            expect(order).toEqual([`replay-restore:[${replayActive}]`, 'close-summary']);
            expect(useRoastingStore.getState().phase).toBe('roasting');
            expect(useRoastingStore.getState().sessionId).toBe('sess-end');
            expect(tsvWrites).toContain(sessionTsvPath('sess-end'));
            expect(readPendingRoastSave('owner', 'sess-end')).toBeNull();
        },
    );

    it('Drop cancel for a summary of another session does nothing', async () => {
        seedRoasting();
        mount();
        await flushMicrotasks();
        deliver({ phase: 'started', timeSec: 600, bt: 205 });
        deliver({ phase: 'settled', accepted: true, timeSec: 600, bt: 205 });
        const completed = useRoastingStore.getState().completed;
        if (!completed?.restore) throw new Error('Drop did not leave a restore point');
        const restore = completed.restore;
        act(() =>
            useRoastingStore.setState({
                completed: { ...completed, restore: { ...restore, sessionId: 'x' } },
            }),
        );
        order.length = 0;
        const close = document.body.querySelector<HTMLButtonElement>('[data-testid="roast-summary-close"]');
        act(() => close?.click());
        await flushMicrotasks();
        expect(order).toEqual([]);
        expect(useRoastingStore.getState().phase).not.toBe('roasting');
        expect(readPendingRoastSave('owner', 'sess-end')).not.toBeNull();
    });

    it('End on a new roast ends that roast, not an unsaved summary of another one', async () => {
        seedRoasting();
        mount();
        await flushMicrotasks();
        deliver({ phase: 'started', timeSec: 600, bt: 205 });
        deliver({ phase: 'settled', accepted: true, timeSec: 600, bt: 205 });
        await flushMicrotasks();
        const stale = useRoastingStore.getState().completed;
        expect(stale?.summary).toBeTruthy();
        act(() => {
            useRoastingStore.getState().startCharge(undefined, 'owner');
            useRoastingStore.setState({ completed: stale });
        });
        await flushMicrotasks();
        act(() => host.querySelector<HTMLButtonElement>('[data-testid="roast-end"]')?.click());
        expect(document.body.querySelector('[data-testid="end-roast-confirm"]')).not.toBeNull();
    });

    it('hides an unsaved summary from another account and keeps its checkpoint', async () => {
        useAuthStore.setState({ user: { id: 'owner' } as never });
        seedRoasting();
        mount();
        await flushMicrotasks();
        deliver({ phase: 'started', timeSec: 600, bt: 205 });
        deliver({ phase: 'settled', accepted: true, timeSec: 600, bt: 205 });
        await flushMicrotasks();
        expect(document.body.querySelector('[data-testid="roast-summary-close"]')).not.toBeNull();
        act(() => useAuthStore.setState({ user: { id: 'other' } as never }));
        await flushMicrotasks();
        expect(document.body.querySelector('[data-testid="roast-summary-close"]')).toBeNull();
        expect(readPendingRoastSave('owner', 'sess-end')?.params.actorId).toBe('owner');
        act(() => useAuthStore.setState({ user: null }));
    });
});
