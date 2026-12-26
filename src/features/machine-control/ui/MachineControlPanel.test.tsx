// @vitest-environment jsdom
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isMachineControlPanelShown } from '../lib/controlPanelShown';
import { type MachineControlComposition, useMachineControlComposition } from '../model/useMachineControlComposition';
import {
    applyControl,
    baseMachineControlInput as baseInput,
    writableHeaterStatus,
} from '../model/useMachineControlComposition.fixtures';
import { MachineControlPanel } from './MachineControlPanel';

const withQuery = (element: ReactElement) => createElement(QueryClientProvider, { client: new QueryClient() }, element);

const flags = vi.hoisted(() => ({ entitled: true, plan: 'pro_plus' }));

vi.mock('@shared/lib/features', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@shared/lib/features')>();
    return {
        ...actual,
        useFeature: (key: Parameters<typeof actual.useFeature>[0]) =>
            flags.entitled && actual.planHasFeature(flags.plan, key),
    };
});

vi.mock('react-i18next', () => ({
    useTranslation: () => ({
        t: (key: string) =>
            (
                ({
                    'activeRoast.controls.heater': 'Gas',
                    'activeRoast.controls.fan': 'Fan',
                    'activeRoast.controls.drum': 'Drum',
                    'activeRoast.controls.airflow': 'Airflow',
                }) as Record<string, string>
            )[key] ?? key,
    }),
}));

vi.mock('@shared/lib/sidecar', () => ({
    subscribeSidecarSettings: vi.fn(() => () => {}),
    isSidecarHttpError: () => false,
    sidecar: { getStatus: vi.fn(), setControl: vi.fn(), doorProbe: vi.fn() },
}));
vi.mock('@shared/lib/logger', () => ({ logger: { capture: vi.fn() } }));
vi.mock('@shared/store/toast', () => ({ useToastStore: { getState: () => ({ show: vi.fn() }) } }));

import { sidecar } from '@shared/lib/sidecar';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const getStatus = vi.mocked(sidecar.getStatus);
const setControl = vi.mocked(sidecar.setControl);

const panelModel = (
    over: {
        writable?: boolean;
        replayActive?: boolean;
        heaterUnit?: string;
        fan?: boolean;
        changeManual?: (role: 'heater' | 'fan' | 'drum', value: number) => void;
        commitManual?: () => void;
        stop?: () => void;
    } = {},
): MachineControlComposition => {
    const stop = over.stop ?? vi.fn();
    return {
        machine: {
            writable: over.writable ?? true,
            limits: {
                heater: { min: 0, max: 100, unit: over.heaterUnit ?? '%' },
                ...(over.fan ? { fan: { min: 0, max: 100, unit: '%' } } : {}),
            },
            desired: { heater: 40 },
            sending: false,
        },
        replay: {
            active: over.replayActive ?? false,
            stop,
            toggle: vi.fn(),
            plan: { events: [], tpTime: 60 },
            source: 'batch',
            firedCount: 0,
            applyBatchEvents: vi.fn(),
            available: true,
            blocked: false,
            machineMismatch: false,
            referenceLoading: false,
            missingHeatSet: false,
            observationHold: false,
            nextEvent: null,
            nextEventTrigger: null,
            tpTime: 60,
            confirmedTurningPoint: null,
            stopReason: null,
        },
        controlReplay: { plan: null, roles: [], index: { fan: 0, drum: 0 } },
        replaySample: { roasting: true, elapsed: 0, bt: 100, turningPoint: null },
        replayLockedRoles: over.replayActive ? ['heater'] : [],
        changeManual: over.changeManual ?? vi.fn(),
        commitManual: over.commitManual ?? vi.fn(),
        reheat: {
            enabled: false,
            heater: null,
            targetBt: null,
            targetMode: 'absolute',
            chargeOffset: null,
            chargeBt: null,
            resolvedBt: null,
            valid: false,
            bounds: { min: 0, max: 100, unit: over.heaterUnit ?? '%' },
            status: null,
            setEnabled: vi.fn(),
            setHeater: vi.fn(),
            setTargetBt: vi.fn(),
            setTargetMode: vi.fn(),
            setChargeOffset: vi.fn(),
        },
    } as unknown as MachineControlComposition;
};

const renderPanel = (
    model: MachineControlComposition,
    hotkeysEnabled = false,
    commandsLocked = false,
    temperatureUnit: 'C' | 'F' = 'C',
) => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    act(() => {
        root.render(
            withQuery(
                createElement(MachineControlPanel, {
                    model,
                    liveData: { heater: 40, fan: 0, drum: 0 },
                    replayPoints: [],
                    temperatureUnit,
                    hotkeysEnabled,
                    commandsLocked,
                }),
            ),
        );
    });
    return {
        host,
        unmount: () => {
            act(() => root.unmount());
            host.remove();
        },
    };
};

const press = (el: Element) => {
    act(() => {
        el.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, button: 0 }));
        el.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
    });
};

describe('isMachineControlPanelShown', () => {
    it('shows the panel only when the plan and the link allow the sliders', () => {
        expect(isMachineControlPanelShown({ entitled: true, writable: true, hasChannel: true })).toBe(true);
        expect(isMachineControlPanelShown({ entitled: false, writable: true, hasChannel: true })).toBe(false);
        expect(isMachineControlPanelShown({ entitled: true, writable: false, hasChannel: true })).toBe(false);
    });
});

describe('MachineControlPanel display', () => {
    beforeEach(() => {
        flags.entitled = true;
        flags.plan = 'pro_plus';
    });

    it('shows manual control on Pro and reserves Replay controls for Pro+', () => {
        flags.plan = 'pro';
        const changeManual = vi.fn();
        const commitManual = vi.fn();
        const pro = renderPanel(panelModel({ fan: true, changeManual, commitManual }));
        const plus = pro.host.querySelector('[aria-label="Gas plus 5"]') as HTMLButtonElement;
        expect(plus.disabled).toBe(false);
        press(plus);
        expect(changeManual).toHaveBeenCalledExactlyOnceWith('heater', 45);
        expect(commitManual).toHaveBeenCalledTimes(1);
        expect(pro.host.querySelector('[aria-label="activeRoast.replay.label"]')).toBeNull();
        pro.unmount();

        flags.plan = 'pro_plus';
        const proPlus = renderPanel(panelModel());
        expect(proPlus.host.querySelector('[aria-label="activeRoast.replay.label"]')).not.toBeNull();
        proPlus.unmount();
    });

    it('toggles the visible panel with T only while roast shortcuts are enabled', () => {
        const pressT = () => {
            act(() => {
                document.dispatchEvent(new KeyboardEvent('keydown', { key: 't', code: 'KeyT', bubbles: true }));
            });
        };
        const disabled = renderPanel(panelModel());
        pressT();
        expect(disabled.host.querySelector('[aria-hidden="false"]')).not.toBeNull();
        disabled.unmount();

        const enabled = renderPanel(panelModel(), true);
        expect(enabled.host.querySelector('[aria-keyshortcuts="t"]')).not.toBeNull();
        pressT();
        expect(enabled.host.querySelector('[aria-hidden="true"]')).not.toBeNull();
        pressT();
        expect(enabled.host.querySelector('[aria-hidden="false"]')).not.toBeNull();
        enabled.unmount();
    });

    it('hides the panel when the operator cannot write', () => {
        flags.entitled = false;
        const { host, unmount } = renderPanel(panelModel({ writable: true }));
        expect(host.textContent).toBe('');
        unmount();
    });

    it('offers Reheat where heat is writable', () => {
        const waiting = renderPanel(panelModel());
        expect(waiting.host.textContent).toContain('machines.reheat.label');
        waiting.unmount();

        const unwritable = renderPanel(panelModel({ writable: false }));
        expect(unwritable.host.textContent).not.toContain('machines.reheat.label');
        unwritable.unmount();

        flags.entitled = false;
        const notEntitled = renderPanel(panelModel());
        expect(notEntitled.host.textContent).not.toContain('machines.reheat.label');
        notEntitled.unmount();
    });

    it('stores the reheat BT in °C whatever unit it is typed in, and clears it when emptied', () => {
        const model = panelModel();
        Object.assign(model.reheat, { enabled: true, targetBt: 100 });
        const { host, unmount } = renderPanel(model, false, false, 'F');
        // The reheat fields are typed in the dialog the rail's summary opens.
        act(() => host.querySelector<HTMLElement>('[data-testid="reheat-open"]')?.click());
        const input = document.querySelector('[aria-label="machines.reheat.targetBt"]') as HTMLInputElement;
        expect(input.value).toBe('212');
        const type = (value: string) => {
            act(() => {
                Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
                input.dispatchEvent(new Event('input', { bubbles: true }));
            });
            act(() => {
                input.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
            });
        };
        type('374');
        expect(model.reheat.setTargetBt).toHaveBeenLastCalledWith(190);
        type('');
        expect(model.reheat.setTargetBt).toHaveBeenLastCalledWith(null);
        expect(model.reheat.setHeater).not.toHaveBeenCalled();
        unmount();
    });

    it('sends a manual heater step as change then commit, and folding sends nothing', () => {
        const order: string[] = [];
        const { host, unmount } = renderPanel(
            panelModel({
                changeManual: () => order.push('change'),
                commitManual: () => order.push('commit'),
            }),
        );
        press(host.querySelector('[aria-label="Gas plus 5"]') as HTMLButtonElement);
        expect(order).toEqual(['change', 'commit']);

        act(() => (host.querySelector('[aria-label="Collapse machine control"]') as HTMLButtonElement).click());
        expect(order).toEqual(['change', 'commit']);
        expect(host.querySelector('[aria-label="Gas plus 5"]')).not.toBeNull();
        unmount();
    });

    it('locks the heater slider while Replay is on and still shows that on the folded rail', () => {
        const stop = vi.fn();
        const { host, unmount } = renderPanel(panelModel({ replayActive: true, stop }));
        expect(host.textContent).toContain('Replay');
        const plus = host.querySelector('[aria-label="Gas plus 5"]') as HTMLButtonElement;
        expect(plus.disabled).toBe(true);

        act(() => (host.querySelector('[aria-label="Collapse machine control"]') as HTMLButtonElement).click());
        expect(stop).not.toHaveBeenCalled();
        expect(host.querySelector('[aria-label="activeRoast.replay.running"]')).not.toBeNull();
        unmount();
    });

    it('does not present differing command and feedback values as a fault', () => {
        const { host, unmount } = renderPanel(panelModel());
        expect(host.textContent).not.toContain('기기가 명령을 반영하지 않았습니다');
        act(() => (host.querySelector('[aria-label="Collapse machine control"]') as HTMLButtonElement).click());
        expect(host.querySelector('[aria-label="기기가 명령을 반영하지 않았습니다"]')).toBeNull();
        unmount();
    });

    it('uses the percent scale when the heater is percent, and faders otherwise', () => {
        const percent = renderPanel(panelModel({ fan: true }));
        expect(percent.host.querySelector('[aria-label="Gas plus 5"]')).not.toBeNull();
        expect(percent.host.querySelector('[aria-label="Fan plus"]')).not.toBeNull();
        expect(percent.host.querySelector('[aria-label="Drum setpoint"]')).toBeNull();
        percent.unmount();

        const fader = renderPanel(panelModel({ heaterUnit: 'level', fan: true }));
        expect(fader.host.querySelector('[aria-label="Gas setpoint"]')).not.toBeNull();
        expect(fader.host.querySelector('[aria-label="Fan setpoint"]')).not.toBeNull();
        expect(fader.host.querySelector('[aria-label="Drum not supported"]')).not.toBeNull();
        expect(fader.host.querySelector('[aria-label="Gas plus 5"]')).toBeNull();
        fader.unmount();
    });

    it('switches the scale to the fan range and a tick sets that fan value', () => {
        const changeManual = vi.fn();
        const model = panelModel({ fan: true, changeManual });
        model.machine.limits.fan = { min: 25, max: 100, unit: '%' };
        model.machine.limits.drum = { min: 0, max: 100, unit: '%' };
        model.machine.desired.fan = 40;
        model.machine.desired.drum = 50;
        const { host, unmount } = renderPanel(model);
        expect(host.querySelector('[data-tick="0"]')).not.toBeNull();
        act(() => (host.querySelector('[aria-label="Fan scale"]') as HTMLButtonElement).click());
        expect(host.querySelector('[data-tick="0"]')).toBeNull();
        expect(host.querySelector('[data-tick="25"]')).not.toBeNull();
        expect(host.querySelector('[data-tick="100"]')).not.toBeNull();
        expect(host.querySelector('[aria-label="Fan scale"]')).toBeNull();
        const chips = [...host.querySelectorAll('[aria-label$="scale"]')].map((el) => el.getAttribute('aria-label'));
        expect(chips).toEqual(['Gas scale', 'Drum scale']);
        act(() => (host.querySelector('[data-tick="40"]') as HTMLButtonElement).click());
        expect(changeManual).toHaveBeenCalledExactlyOnceWith('fan', 40);
        act(() => (host.querySelector('[aria-label="Gas scale"]') as HTMLButtonElement).click());
        expect(host.querySelector('[data-tick="0"]')).not.toBeNull();
        act(() => (host.querySelector('[data-tick="60"]') as HTMLButtonElement).click());
        expect(changeManual).toHaveBeenLastCalledWith('heater', 60);
        unmount();
    });

    it('covers the locked sliders with the Replay steps and gives them back when Replay stops', () => {
        const on = renderPanel(panelModel({ replayActive: true }));
        expect(on.host.querySelector('[data-testid="replay-steps"]')).not.toBeNull();
        // Hidden, not removed: the Replay switch below keeps its place.
        expect(on.host.querySelector('[aria-label="Gas plus 5"]')?.closest('.invisible')).not.toBeNull();
        on.unmount();

        const off = renderPanel(panelModel());
        expect(off.host.querySelector('[data-testid="replay-steps"]')).toBeNull();
        expect(off.host.querySelector('[aria-label="Gas plus 5"]')?.closest('.invisible')).toBeNull();
        off.unmount();
    });

    it('keeps a fan the reference does not replay usable while Replay runs', () => {
        const changeManual = vi.fn();
        const commitManual = vi.fn();
        const { host, unmount } = renderPanel(
            panelModel({ fan: true, replayActive: true, changeManual, commitManual }),
        );
        const steps = host.querySelector('[data-testid="replay-steps"]');
        expect(steps?.textContent).not.toContain('Fan');
        const shown = [...host.querySelectorAll<HTMLButtonElement>('[aria-label="Fan plus"]')].filter(
            (button) => !button.closest('.invisible'),
        );
        expect(shown).toHaveLength(1);
        expect(shown[0].disabled).toBe(false);
        act(() => shown[0].click());
        expect(changeManual).toHaveBeenCalledExactlyOnceWith('fan', 5);
        expect(commitManual).toHaveBeenCalledTimes(1);
        unmount();
    });

    it('exposes a Hz drum chip beside the percent heater and commits only drum', () => {
        const changeManual = vi.fn();
        const commitManual = vi.fn();
        const model = panelModel({ changeManual, commitManual });
        model.machine.limits.drum = { min: 40, max: 55, unit: 'Hz' };
        model.machine.desired.drum = 44;
        const { host, unmount } = renderPanel(model);
        expect(host.querySelector('[aria-label="Gas plus 5"]')).not.toBeNull();
        expect(host.querySelector('[aria-label="Fan plus"]')).toBeNull();
        expect(host.textContent).toContain('Hz');
        act(() => (host.querySelector('[aria-label="Drum plus"]') as HTMLButtonElement).click());
        expect(changeManual).toHaveBeenCalledExactlyOnceWith('drum', 45);
        expect(commitManual).toHaveBeenCalledTimes(1);
        unmount();
    });

    it('opens the batch heat editor without stopping Replay', () => {
        const stop = vi.fn();
        const { host, unmount } = renderPanel(panelModel({ stop }));
        const edit = [...host.querySelectorAll('button')].find((b) => b.textContent === 'heaterEventsEditor.editHeat');
        act(() => edit?.click());
        expect(document.querySelector('[data-testid="heater-events-editor"]')).not.toBeNull();
        expect(stop).not.toHaveBeenCalled();
        const cancel = [...document.querySelectorAll('button')].find(
            (b) => b.textContent === 'heaterEventsEditor.cancel',
        );
        act(() => cancel?.click());
        expect(document.querySelector('[data-testid="heater-events-editor"]')).toBeNull();
        unmount();
    });
});

describe('MachineControlPanel fold keeps the control hook', () => {
    beforeEach(() => {
        vi.useFakeTimers();
        flags.entitled = true;
        flags.plan = 'pro_plus';
        getStatus.mockReset();
        setControl.mockReset();
        getStatus.mockResolvedValue(writableHeaterStatus);
        setControl.mockImplementation(applyControl);
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('collapsing does not stop Replay', async () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const root = createRoot(host);
        const modelRef: { current: MachineControlComposition | null } = { current: null };
        const input = baseInput();
        const Harness = () => {
            const model = useMachineControlComposition(input);
            modelRef.current = model;
            return createElement(MachineControlPanel, {
                model,
                liveData: {
                    heater: input.liveData?.heater ?? null,
                    fan: input.liveData?.fan ?? 0,
                    drum: input.liveData?.drum ?? 0,
                },
                replayPoints: input.replayPoints,
                temperatureUnit: 'C',
            });
        };
        await act(async () => {
            root.render(withQuery(createElement(Harness)));
        });
        await act(async () => {
            modelRef.current?.replay.toggle();
        });
        expect(modelRef.current?.replay.active).toBe(true);

        const before = setControl.mock.calls.length;
        act(() => (host.querySelector('[aria-label="Collapse machine control"]') as HTMLButtonElement).click());
        expect(modelRef.current?.replay.active).toBe(true);
        expect(host.querySelector('[aria-label="activeRoast.replay.tp.collapsedWaiting"]')).not.toBeNull();
        expect(setControl.mock.calls.length).toBe(before);

        act(() => root.unmount());
        host.remove();
    });
});
