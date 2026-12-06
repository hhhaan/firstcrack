// @vitest-environment jsdom
// Pins the Charge entry points as the view wires them: button / shortcut, automatic detection,
// hopper-door command, the 2-second lock shared with closing the review, and the starter dose scope.

import * as activeRoastFeature from '@features/active-roast';
import { useBbpStore } from '@features/active-roast/model/bbp';
import { useRoastingStore } from '@features/active-roast/model/status';
import * as autoDetection from '@features/active-roast/model/useAutoDetection';
import type { ChargeAdmission } from '@features/active-roast/model/useRoastChargeAdmission';
import * as admissionModule from '@features/active-roast/model/useRoastChargeAdmission';
import * as machineControlFeature from '@features/machine-control';
import { i18n } from '@shared/i18n';
import { sidecar } from '@shared/lib/sidecar';
import { _resetTsvWriterForTests } from '@shared/lib/tsv-writer';
import { useToastStore } from '@shared/store/toast';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement, Fragment } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ActiveRoast } from './ActiveRoast';
import { ActiveRoastRuntime } from './ActiveRoastRuntime';

vi.mock('./model/useSidecarPolling', async (importOriginal) => ({
    ...(await importOriginal<typeof import('./model/useSidecarPolling')>()),
    useSidecarPolling: vi.fn(),
}));

const workspace = vi.hoisted(() => ({ owner: '', ready: false }));
const plan = vi.hoisted(() => ({ value: null as string | null }));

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

vi.mock('@shared/lib/features', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@shared/lib/features')>();
    return {
        ...actual,
        useEffectivePlan: (...args: Parameters<typeof actual.useEffectivePlan>) => {
            const real = actual.useEffectivePlan(...args);
            return plan.value ?? real;
        },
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
            pidOff: vi.fn().mockResolvedValue({ ok: true }),
            pidOn: vi.fn().mockResolvedValue({ ok: true }),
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
const realShortcuts = activeRoastFeature.useRoastKeyboardShortcuts;
const originalDismissReview = useRoastingStore.getState().dismissCompletedReview;

type AutoDetectionParams = Parameters<typeof realAutoDetection>[0];
type ShortcutParams = Parameters<typeof realShortcuts>[0];
type Preparation = Parameters<typeof admissionModule.useRoastChargeAdmission>[0];

/** Order of the cross-hook calls a Charge makes. */
const order: string[] = [];
const wrappers = new WeakMap<object, unknown>();
const record = <F extends (...args: never[]) => unknown>(name: string, fn: F): F => {
    const cached = wrappers.get(fn);
    if (cached) return cached as F;
    const wrapped = ((...args: Parameters<F>) => {
        order.push(name);
        return fn(...args);
    }) as F;
    wrappers.set(fn, wrapped);
    return wrapped;
};

let lastDetectionParams: AutoDetectionParams | null = null;
let lastShortcuts: ShortcutParams | null = null;
let lastPrepareFillCharge: (() => (() => void) | null) | undefined;
const preparations: Preparation[] = [];
const admission = {
    // Widened: tests flip it to false.
    ready: true as boolean,
    take: vi.fn<() => string | null>(() => crypto.randomUUID()),
    confirm: vi.fn(),
} satisfies ChargeAdmission;

const seedWaiting = (patch: Partial<ReturnType<typeof useRoastingStore.getState>> = {}) => {
    useRoastingStore.setState({
        phase: 'standby',
        sidecarConnected: true,
        reconnecting: false,
        sessionId: null,
        roastStartMs: 0,
        elapsed: 0,
        awaitingNextCharge: false,
        heatHoldAfterDrop: false,
        liveData: { bt: 180, et: 200, ror: 0, ror_et: 0, heater: 20, fan: 0, drum: 0 },
        livePoints: [],
        logEntries: [],
        ...patch,
    });
};

const chargeEntries = () => useRoastingStore.getState().logEntries.filter((entry) => entry.event === 'Charge');

describe('ActiveRoast Charge entry', () => {
    let host: HTMLDivElement;
    let root: Root;
    let queryClient: QueryClient;
    const spies: Array<{ mockRestore: () => void }> = [];

    const tree = () =>
        createElement(
            QueryClientProvider,
            { client: queryClient },
            createElement(
                Fragment,
                null,
                createElement(ActiveRoastRuntime, { isActive: true }),
                createElement(ActiveRoast, { isActive: true }),
            ),
        );

    const mount = () => {
        host = document.createElement('div');
        document.body.appendChild(host);
        root = createRoot(host);
        queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
        act(() => root.render(tree()));
    };
    const rerender = () => act(() => root.render(tree()));

    const clickCharge = async () => {
        const charge = host.querySelector<HTMLButtonElement>('[data-testid="roast-charge"]');
        expect(charge).not.toBeNull();
        await act(async () => {
            charge?.click();
            await Promise.resolve();
        });
    };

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
        plan.value = null;
        order.length = 0;
        preparations.length = 0;
        lastDetectionParams = null;
        lastShortcuts = null;
        lastPrepareFillCharge = undefined;
        admission.ready = true;
        admission.take.mockReset().mockImplementation(() => crypto.randomUUID());
        admission.confirm.mockReset();
        vi.mocked(sidecar.startRoast).mockClear();
        localStorage.clear();
        _resetTsvWriterForTests({ write: async () => undefined, remove: async () => undefined });
        useBbpStore.getState().abort();
        useRoastingStore.getState().reset();
        spies.push(
            vi.spyOn(admissionModule, 'useRoastChargeAdmission').mockImplementation((preparation) => {
                preparations.push(preparation);
                return admission;
            }),
            vi.spyOn(autoDetection, 'useAutoDetection').mockImplementation((params) => {
                lastDetectionParams = params;
                const real = realAutoDetection(params);
                return {
                    ...real,
                    resetAutoDetection: record('reset', real.resetAutoDetection),
                    disableAutoCharge: record('disable-charge', real.disableAutoCharge),
                    rearmAutoCharge: record('rearm-charge', real.rearmAutoCharge),
                };
            }),
            vi.spyOn(machineControlFeature, 'useMachineControlComposition').mockImplementation((input) => {
                lastPrepareFillCharge = input.prepareFillCharge;
                return realComposition(input);
            }),
            vi.spyOn(activeRoastFeature, 'useRoastKeyboardShortcuts').mockImplementation((params) => {
                lastShortcuts = params;
                return realShortcuts(params);
            }),
        );
    });

    afterEach(async () => {
        act(() => root?.unmount());
        host?.remove();
        queryClient?.clear();
        for (const spy of spies.splice(0)) spy.mockRestore();
        await flushMicrotasks();
        vi.mocked(sidecar.getStatus)
            .mockReset()
            .mockResolvedValue({
                connected: true,
                control: { writable: false, limits: {} },
            } as unknown as Awaited<ReturnType<typeof sidecar.getStatus>>);
        useBbpStore.getState().abort();
        useRoastingStore.getState().reset();
        useRoastingStore.setState({ dismissCompletedReview: originalDismissReview });
        localStorage.clear();
        _resetTsvWriterForTests();
        vi.unstubAllGlobals();
        vi.useRealTimers();
        Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
    });

    type SidecarStatusResult = Awaited<ReturnType<typeof sidecar.getStatus>>;
    const holdGetStatus = () => {
        let resolve: (status: SidecarStatusResult) => void = () => {};
        vi.mocked(sidecar.getStatus).mockImplementationOnce(() => {
            order.push('getStatus');
            return new Promise((r) => {
                resolve = r;
            }) as ReturnType<typeof sidecar.getStatus>;
        });
        // The view reads only `connected`; the rest of the status is left out on purpose.
        return (status: Pick<SidecarStatusResult, 'connected'>) => resolve(status as SidecarStatusResult);
    };

    it('manual Charge: disarm, getStatus, Charge at the current BT, then reset detection', async () => {
        seedWaiting();
        mount();
        await flushMicrotasks();
        const release = holdGetStatus();
        await clickCharge();
        expect(order).toEqual(['disable-charge', 'getStatus']);
        await act(async () => release({ connected: true }));
        await flushMicrotasks();
        expect(order).toEqual(['disable-charge', 'getStatus', 'reset']);
        expect(useRoastingStore.getState().phase).toBe('roasting');
        expect(chargeEntries()).toMatchObject([{ tempC: 180 }]);
        expect(useRoastingStore.getState().roastStartMs).toBe(Date.now());
        expect(admission.take).toHaveBeenCalledTimes(1);
        expect(sidecar.startRoast).toHaveBeenCalledTimes(1);
    });

    it('manual Charge re-arms automatic Charge when getStatus reports no connection', async () => {
        seedWaiting();
        mount();
        await flushMicrotasks();
        const release = holdGetStatus();
        await clickCharge();
        await act(async () => release({ connected: false }));
        await flushMicrotasks();
        expect(order).toEqual(['disable-charge', 'getStatus', 'rearm-charge']);
        expect(useRoastingStore.getState().phase).not.toBe('roasting');
        expect(chargeEntries()).toEqual([]);
        expect(admission.take).not.toHaveBeenCalled();
    });

    it('automatic Charge during the manual getStatus wins; the manual one is dropped (#174)', async () => {
        seedWaiting();
        mount();
        await flushMicrotasks();
        const release = holdGetStatus();
        await clickCharge();
        const onsetMs = Date.now() - 4000;
        act(() => lastDetectionParams?.onAutoCharge(176, onsetMs));
        expect(order).toEqual(['disable-charge', 'getStatus', 'reset']);
        await act(async () => release({ connected: true }));
        await flushMicrotasks();
        expect(order).toEqual(['disable-charge', 'getStatus', 'reset']);
        expect(chargeEntries()).toMatchObject([{ tempC: 176 }]);
        expect(useRoastingStore.getState().roastStartMs).toBe(onsetMs);
        expect(admission.take).toHaveBeenCalledTimes(1);
        expect(sidecar.startRoast).toHaveBeenCalledTimes(1);
    });

    it('a second automatic Charge after the first is ignored but still resets detection', async () => {
        seedWaiting();
        mount();
        await flushMicrotasks();
        const onsetMs = Date.now() - 2000;
        act(() => lastDetectionParams?.onAutoCharge(177, onsetMs));
        act(() => lastDetectionParams?.onAutoCharge(150, Date.now()));
        expect(order).toEqual(['reset', 'reset']);
        expect(chargeEntries()).toMatchObject([{ tempC: 177 }]);
        expect(useRoastingStore.getState().roastStartMs).toBe(onsetMs);
        expect(admission.take).toHaveBeenCalledTimes(1);
    });

    it('a refused admission shows the preparing toast, starts nothing, and still resets detection', async () => {
        admission.take.mockReturnValue(null);
        seedWaiting();
        mount();
        await flushMicrotasks();
        const show = vi.spyOn(useToastStore.getState(), 'show');
        try {
            act(() => lastDetectionParams?.onAutoCharge(177, Date.now()));
            expect(show.mock.calls).toEqual([[i18n.t('planGate.charge_preparing')]]);
        } finally {
            show.mockRestore();
        }
        expect(order).toEqual(['reset']);
        expect(useRoastingStore.getState().phase).toBe('standby');
        expect(sidecar.startRoast).not.toHaveBeenCalled();
    });

    it('hopper-door Charge uses the time and BT of the sample the command was sent at', async () => {
        seedWaiting();
        mount();
        await flushMicrotasks();
        expect(lastPrepareFillCharge).toBeTypeOf('function');
        const sentAt = Date.now();
        const commit = lastPrepareFillCharge?.();
        expect(commit).toBeTypeOf('function');
        vi.setSystemTime(sentAt + 3000);
        act(() =>
            useRoastingStore.setState({
                liveData: { bt: 171, et: 200, ror: 0, ror_et: 0, heater: 20, fan: 0, drum: 0 },
            }),
        );
        act(() => commit?.());
        expect(order).toEqual(['reset']);
        expect(chargeEntries()).toMatchObject([{ tempC: 180 }]);
        expect(useRoastingStore.getState().roastStartMs).toBe(sentAt);
        expect(sidecar.startRoast).toHaveBeenCalledTimes(1);
    });

    it('hopper-door Charge is skipped when the workspace changed while the command was in flight', async () => {
        seedWaiting();
        mount();
        await flushMicrotasks();
        const commit = lastPrepareFillCharge?.();
        expect(commit).toBeTypeOf('function');
        workspace.owner = 'other';
        rerender();
        await flushMicrotasks();
        order.length = 0;
        act(() => commit?.());
        expect(order).toEqual([]);
        expect(useRoastingStore.getState().phase).toBe('standby');
        expect(admission.take).not.toHaveBeenCalled();
    });

    it('hopper-door Charge is skipped when another Charge came first', async () => {
        seedWaiting();
        mount();
        await flushMicrotasks();
        const commit = lastPrepareFillCharge?.();
        act(() => lastDetectionParams?.onAutoCharge(177, Date.now()));
        order.length = 0;
        act(() => commit?.());
        expect(order).toEqual([]);
        expect(chargeEntries()).toMatchObject([{ tempC: 177 }]);
    });

    it.each([
        ['admission not ready', (): boolean => (admission.ready = false), {}],
        ['reconnecting', (): undefined => undefined, { reconnecting: true }],
    ] as const)('hopper-door Charge is not prepared when %s', async (_label, arrange, patch) => {
        arrange();
        seedWaiting(patch);
        mount();
        await flushMicrotasks();
        expect(lastPrepareFillCharge?.()).toBeNull();
    });

    it('closing the review and Charge share one 2-second lock', async () => {
        const dismiss = vi.fn();
        useRoastingStore.setState({ dismissCompletedReview: dismiss });
        seedWaiting();
        mount();
        await flushMicrotasks();
        expect(lastShortcuts?.chargeLocked).toBe(false);
        act(() => lastShortcuts?.onDismissReview?.());
        expect(dismiss).toHaveBeenCalledTimes(1);
        expect(lastShortcuts?.chargeLocked).toBe(true);
        expect(host.querySelector<HTMLButtonElement>('[data-testid="roast-charge"]')?.disabled).toBe(true);

        vi.setSystemTime(Date.now() + 1999);
        await act(async () => lastShortcuts?.onManualCharge());
        expect(order).toEqual([]);
        expect(useRoastingStore.getState().phase).toBe('standby');

        vi.setSystemTime(Date.now() + 1);
        await act(async () => lastShortcuts?.onManualCharge());
        await flushMicrotasks();
        expect(order.slice(0, 2)).toEqual(['disable-charge', 'reset']);
        expect(useRoastingStore.getState().phase).toBe('roasting');

        // Charge took the lock; closing a review right after does nothing.
        act(() => lastShortcuts?.onDismissReview?.());
        expect(dismiss).toHaveBeenCalledTimes(1);
    });

    describe('starter dose', () => {
        const machine = (id: string, protocol = 'modbus') => ({
            machine_id: id,
            machine_name: id,
            machine_roaster_key: 'generic',
            machine_brand: null,
            machine_protocol: protocol,
        });
        const doseInput = () => host.querySelector<HTMLInputElement>('input[type="number"]');
        const confirmButton = () =>
            [...host.querySelectorAll<HTMLButtonElement>('button')].find(
                (button) => button.textContent === 'planGate.starter_confirm_dose',
            );
        const statusText = () => host.querySelector('p[aria-live="polite"]')?.textContent;
        const typeDose = (value: string) => {
            const input = doseInput();
            if (!input) throw new Error('starter dose input missing');
            const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
            act(() => {
                setter?.call(input, value);
                input.dispatchEvent(new Event('input', { bubbles: true }));
            });
        };
        const lastPreparation = () => preparations[preparations.length - 1];
        const setMachine = (snapshot: ReturnType<typeof machine>) =>
            act(() => useRoastingStore.setState({ machineSnapshot: snapshot }));

        beforeEach(() => {
            plan.value = 'starter';
            admission.ready = false;
        });

        it('passes the confirmed dose only for the owner and machine it was confirmed on', async () => {
            seedWaiting({ phase: 'preheating', machineSnapshot: machine('m1') });
            mount();
            await flushMicrotasks();
            expect(lastPreparation()).toEqual({ machineId: 'm1', weightGrams: null });
            expect(statusText()).toBe('planGate.starter_weight_required');

            typeDose('1.5');
            expect(statusText()).toBe('planGate.starter_confirm_before_charge');
            expect(lastPreparation()).toEqual({ machineId: 'm1', weightGrams: null });
            act(() => confirmButton()?.click());
            expect(lastPreparation()).toEqual({ machineId: 'm1', weightGrams: 1500 });
            expect(statusText()).toBe('planGate.charge_preparing');
            expect(confirmButton()?.disabled).toBe(true);

            // Another machine: no dose. Back to the first: the confirmation returns.
            setMachine(machine('m2'));
            expect(lastPreparation()).toEqual({ machineId: 'm2', weightGrams: null });
            expect(doseInput()?.value).toBe('1.5');
            setMachine(machine('m1'));
            expect(lastPreparation()).toEqual({ machineId: 'm1', weightGrams: 1500 });

            // Another workspace: empty draft, no dose. Back: both return.
            workspace.owner = 'other';
            rerender();
            expect(doseInput()?.value).toBe('');
            expect(lastPreparation()).toEqual({ machineId: 'm1', weightGrams: null });
            workspace.owner = 'owner';
            rerender();
            expect(doseInput()?.value).toBe('1.5');
            expect(lastPreparation()).toEqual({ machineId: 'm1', weightGrams: 1500 });
        });

        it('has no starter machine while disconnected', async () => {
            seedWaiting({ phase: 'preheating', machineSnapshot: machine('m1'), sidecarConnected: false });
            mount();
            await flushMicrotasks();
            expect(preparations.length).toBeGreaterThan(0);
            expect(preparations.every((p) => p?.machineId === null && p.weightGrams === null)).toBe(true);
        });

        it.each([
            ['virtual', machine('m1', 'virtual')],
            ['without a machine id', { ...machine('m1'), machine_id: null }],
        ] as const)('has no starter machine when %s', async (_label, snapshot) => {
            seedWaiting({ phase: 'preheating', machineSnapshot: snapshot });
            mount();
            await flushMicrotasks();
            typeDose('1');
            expect(lastPreparation()).toEqual({ machineId: null, weightGrams: null });
            expect(statusText()).toBe('planGate.starter_connect_machine');
            expect(confirmButton()?.disabled).toBe(true);
        });

        it('refuses a dose over the starter limit and a dose that is not whole grams', async () => {
            seedWaiting({ phase: 'preheating', machineSnapshot: machine('m1') });
            mount();
            await flushMicrotasks();
            typeDose('5.001');
            expect(statusText()).toBe('planGate.starter_dose_limit');
            expect(confirmButton()?.disabled).toBe(true);
            typeDose('5');
            expect(confirmButton()?.disabled).toBe(false);
            typeDose('0');
            expect(statusText()).toBe('planGate.starter_weight_required');
            expect(confirmButton()?.disabled).toBe(true);
        });

        it('shows ready and the refusal code from admission; editing the draft clears the confirmation', async () => {
            seedWaiting({ phase: 'preheating', machineSnapshot: machine('m1') });
            mount();
            await flushMicrotasks();
            typeDose('2');
            act(() => confirmButton()?.click());
            Object.assign(admission, { refusalCode: 'starter_batch_cap' });
            rerender();
            expect(statusText()).toBe('planGate.starter_batch_cap');
            admission.ready = true;
            rerender();
            expect(statusText()).toBe('planGate.starter_ready');
            Reflect.deleteProperty(admission, 'refusalCode');
            admission.ready = false;
            typeDose('2.5');
            expect(lastPreparation()).toEqual({ machineId: 'm1', weightGrams: null });
        });

        it('Charge clears the confirmed dose', async () => {
            seedWaiting({ phase: 'preheating', machineSnapshot: machine('m1') });
            mount();
            await flushMicrotasks();
            typeDose('1.2');
            act(() => confirmButton()?.click());
            expect(lastPreparation()).toEqual({ machineId: 'm1', weightGrams: 1200 });
            act(() => useRoastingStore.setState({ phase: 'roasting' }));
            act(() => useRoastingStore.setState({ phase: 'preheating' }));
            expect(lastPreparation()).toEqual({ machineId: 'm1', weightGrams: null });
            expect(doseInput()?.value).toBe('1.2');
        });
    });
});
