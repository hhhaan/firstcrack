// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { isMachineControlPanelShown } from '../lib/controlPanelShown';
import { type MachineControlComposition, useMachineControlComposition } from '../model/useMachineControlComposition';
import {
    applyControl,
    baseMachineControlInput as baseInput,
    offPidResponse,
    pidRuntime as runtime,
    writableHeaterStatus,
} from '../model/useMachineControlComposition.fixtures';
import { MachineControlPanel } from './MachineControlPanel';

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
    useTranslation: () => ({ t: (key: string) => key }),
}));

vi.mock('@shared/lib/sidecar', () => ({
    subscribeSidecarSettings: vi.fn(() => () => {}),
    isSidecarHttpError: () => false,
    sidecar: { getStatus: vi.fn(), setControl: vi.fn(), pidOff: vi.fn(), doorProbe: vi.fn() },
}));
vi.mock('@shared/lib/logger', () => ({ logger: { capture: vi.fn() } }));
vi.mock('@shared/store/toast', () => ({ useToastStore: { getState: () => ({ show: vi.fn() }) } }));

import { sidecar } from '@shared/lib/sidecar';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const getStatus = vi.mocked(sidecar.getStatus);
const setControl = vi.mocked(sidecar.setControl);
const pidOff = vi.mocked(sidecar.pidOff);

const panelModel = (
    over: {
        writable?: boolean;
        pidActive?: boolean;
        pidState?: string;
        pidEngaged?: boolean;
        pidStartable?: boolean;
        pidSupported?: boolean;
        pidError?: string | null;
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
        pid: {
            supported: over.pidSupported ?? true,
            state: over.pidState ?? 'off',
            engaged: over.pidEngaged ?? false,
            startable: over.pidStartable ?? false,
            busy: false,
            sv: 200,
            svMin: 50,
            svMax: 250,
            duty: 40,
            pv: 180,
            error: over.pidError ?? null,
            turnOn: vi.fn(),
            turnOff: vi.fn(),
            previewSv: vi.fn(),
            commitSv: vi.fn(),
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
        pidActive: over.pidActive ?? false,
        changeManual: over.changeManual ?? vi.fn(),
        commitManual: over.commitManual ?? vi.fn(),
        reheat: {
            enabled: false,
            heater: null,
            targetBt: null,
            valid: false,
            bounds: { min: 0, max: 100, unit: over.heaterUnit ?? '%' },
            status: null,
            setEnabled: vi.fn(),
            setHeater: vi.fn(),
            setTargetBt: vi.fn(),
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
            createElement(MachineControlPanel, {
                model,
                liveData: { heater: 40, fan: 0, drum: 0 },
                replayPoints: [],
                temperatureUnit,
                hotkeysEnabled,
                commandsLocked,
            }),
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
    it('keeps an active PID on screen when the plan or the link would hide the sliders', () => {
        expect(
            isMachineControlPanelShown({ pidActive: true, entitled: false, writable: false, hasChannel: false }),
        ).toBe(true);
        expect(isMachineControlPanelShown({ pidActive: false, entitled: true, writable: true, hasChannel: true })).toBe(
            true,
        );
        expect(
            isMachineControlPanelShown({ pidActive: false, entitled: false, writable: true, hasChannel: true }),
        ).toBe(false);
        expect(
            isMachineControlPanelShown({ pidActive: false, entitled: true, writable: false, hasChannel: true }),
        ).toBe(false);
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
        const plus = pro.host.querySelector('[aria-label="Heater plus 5"]') as HTMLButtonElement;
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

    it('hides the panel when the operator cannot write and PID is off', () => {
        flags.entitled = false;
        const { host, unmount } = renderPanel(panelModel({ writable: true, pidActive: false }));
        expect(host.textContent).toBe('');
        unmount();
    });

    it('shows a PID fault when the plan is not entitled, and keeps it after folding', () => {
        flags.entitled = false;
        const changeManual = vi.fn();
        const { host, unmount } = renderPanel(
            panelModel({
                writable: false,
                pidActive: true,
                pidState: 'fault',
                pidError: 'BT sensor lost',
                changeManual,
            }),
        );
        expect(host.textContent).toContain('BT sensor lost');
        expect(host.textContent).toContain('Fault');

        const plus = host.querySelector('[aria-label="Heater plus 5"]') as HTMLButtonElement;
        expect(plus.disabled).toBe(true);
        press(plus);
        expect(changeManual).not.toHaveBeenCalled();

        act(() => (host.querySelector('[aria-label="Collapse machine control"]') as HTMLButtonElement).click());
        expect(host.querySelector('[aria-label="PID fault"]')).not.toBeNull();
        expect(host.querySelector('[aria-hidden="true"]')).not.toBeNull();
        expect(host.textContent).toContain('BT sensor lost');

        act(() => (host.querySelector('[aria-label="Expand machine control"]') as HTMLButtonElement).click());
        expect(host.querySelector('[aria-hidden="false"]')).not.toBeNull();
        expect(host.textContent).toContain('BT sensor lost');
        unmount();
    });

    it('hides the PID entry, keeps a running PID for shutdown, and offers Reheat where heat is writable', () => {
        const waiting = renderPanel(panelModel({ pidStartable: true }));
        expect(waiting.host.textContent).not.toContain('Auto Heat');
        expect(waiting.host.textContent).toContain('machines.reheat.label');
        waiting.unmount();

        const handover = renderPanel(
            panelModel({ pidStartable: false, pidActive: true, pidState: 'running', pidEngaged: true }),
        );
        expect(handover.host.textContent).toContain('Auto Heat');
        handover.unmount();

        const unwritable = renderPanel(panelModel({ pidStartable: true, writable: false }));
        expect(unwritable.host.textContent).not.toContain('machines.reheat.label');
        unwritable.unmount();

        flags.entitled = false;
        const notEntitled = renderPanel(panelModel({ pidStartable: true }));
        expect(notEntitled.host.textContent).not.toContain('machines.reheat.label');
        notEntitled.unmount();
    });

    it('stores the reheat BT in °C whatever unit it is typed in, and clears it when emptied', () => {
        const model = panelModel({ pidStartable: true });
        Object.assign(model.reheat, { enabled: true, targetBt: 100 });
        const { host, unmount } = renderPanel(model, false, false, 'F');
        const input = host.querySelector('[aria-label="machines.reheat.targetBt"]') as HTMLInputElement;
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
        press(host.querySelector('[aria-label="Heater plus 5"]') as HTMLButtonElement);
        expect(order).toEqual(['change', 'commit']);

        act(() => (host.querySelector('[aria-label="Collapse machine control"]') as HTMLButtonElement).click());
        expect(order).toEqual(['change', 'commit']);
        expect(host.querySelector('[aria-label="Heater plus 5"]')).not.toBeNull();
        unmount();
    });

    it('locks the heater slider while Replay is on and still shows that on the folded rail', () => {
        const stop = vi.fn();
        const { host, unmount } = renderPanel(panelModel({ replayActive: true, stop }));
        expect(host.textContent).toContain('Replay');
        const plus = host.querySelector('[aria-label="Heater plus 5"]') as HTMLButtonElement;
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
        expect(percent.host.querySelector('[aria-label="Heater plus 5"]')).not.toBeNull();
        expect(percent.host.querySelector('[aria-label="Fan plus"]')).not.toBeNull();
        expect(percent.host.querySelector('[aria-label="Drum setpoint"]')).toBeNull();
        percent.unmount();

        const fader = renderPanel(panelModel({ heaterUnit: 'level', fan: true }));
        expect(fader.host.querySelector('[aria-label="Heater setpoint"]')).not.toBeNull();
        expect(fader.host.querySelector('[aria-label="Fan setpoint"]')).not.toBeNull();
        expect(fader.host.querySelector('[aria-label="Drum not supported"]')).not.toBeNull();
        expect(fader.host.querySelector('[aria-label="Heater plus 5"]')).toBeNull();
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
        expect(chips).toEqual(['Heater scale', 'Drum scale']);
        act(() => (host.querySelector('[data-tick="40"]') as HTMLButtonElement).click());
        expect(changeManual).toHaveBeenCalledExactlyOnceWith('fan', 40);
        act(() => (host.querySelector('[aria-label="Heater scale"]') as HTMLButtonElement).click());
        expect(host.querySelector('[data-tick="0"]')).not.toBeNull();
        act(() => (host.querySelector('[data-tick="60"]') as HTMLButtonElement).click());
        expect(changeManual).toHaveBeenLastCalledWith('heater', 60);
        unmount();
    });

    it('keeps the fan scale usable while replay locks the heater', () => {
        const { host, unmount } = renderPanel(panelModel({ fan: true, replayActive: true }));
        expect((host.querySelector('[aria-label="Heater plus 5"]') as HTMLButtonElement).disabled).toBe(true);
        act(() => (host.querySelector('[aria-label="Fan scale"]') as HTMLButtonElement).click());
        expect((host.querySelector('[aria-label="Fan plus 5"]') as HTMLButtonElement).disabled).toBe(false);
        unmount();
    });

    it('exposes a Hz drum chip beside the percent heater and commits only drum', () => {
        const changeManual = vi.fn();
        const commitManual = vi.fn();
        const model = panelModel({ changeManual, commitManual });
        model.machine.limits.drum = { min: 40, max: 55, unit: 'Hz' };
        model.machine.desired.drum = 44;
        const { host, unmount } = renderPanel(model);
        expect(host.querySelector('[aria-label="Heater plus 5"]')).not.toBeNull();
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
        pidOff.mockReset();
        getStatus.mockResolvedValue(writableHeaterStatus);
        setControl.mockImplementation(applyControl);
        pidOff.mockResolvedValue(offPidResponse);
    });
    afterEach(() => {
        vi.useRealTimers();
    });

    it('collapsing does not stop Replay or skip Drop safe-off', async () => {
        const host = document.createElement('div');
        document.body.appendChild(host);
        const root = createRoot(host);
        const modelRef: { current: MachineControlComposition | null } = { current: null };
        let input = baseInput();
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
            root.render(createElement(Harness));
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

        input = { ...baseInput(), pidRuntime: runtime('running'), roastFinished: true };
        await act(async () => {
            root.render(createElement(Harness));
        });
        await act(async () => {
            await vi.advanceTimersByTimeAsync(0);
        });
        expect(pidOff).toHaveBeenCalledWith('hold');
        expect(host.querySelector('[aria-hidden="true"]')).not.toBeNull();
        expect(host.textContent).toContain('Running');

        act(() => root.unmount());
        host.remove();
    });
});
