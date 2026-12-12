// @vitest-environment jsdom

import { getRoastSettings, updateRoastSettings } from '@features/active-roast/model/settings';
import type { TemperatureReading } from '@shared/types/sidecar';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReadingsVisibility } from './ReadingsVisibility';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const state = vi.hoisted(() => ({ sidecarConnected: true, liveData: null as TemperatureReading | null }));
vi.mock('@features/active-roast/model/status', () => ({
    useRoastingStore: (select: (value: typeof state) => unknown) => select(state),
}));
vi.mock('@shared/lib/settings-store', () => ({
    settingsGet: vi.fn().mockResolvedValue(undefined),
    settingsSet: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key.split('.').pop() ?? key }),
}));

let container: HTMLDivElement;
let root: Root;
const render = () => act(() => root.render(createElement(ReadingsVisibility)));
const checkbox = (label: string) =>
    [...document.querySelectorAll('label')].find((node) => node.textContent === label)?.querySelector('input');

beforeEach(() => {
    updateRoastSettings({ hiddenReadings: [] });
    state.sidecarConnected = true;
    state.liveData = {
        bt: 190,
        et: 210,
        ror: 0,
        heater: 0,
        fan: 123,
        drum: 30,
        timestamp: 1,
        processing: { read_units: { heater: '%', fan: 'Pa' } },
        extra_readings: [
            { id: 'pressure', label: 'Pressure', unit: 'Pa', value: 100 },
            { id: 'setpoint', label: 'Recorded setpoint', unit: '%', value: 10, record_only: true },
        ],
    } as TemperatureReading;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

it('keeps an icon-only labelled trigger reachable by keyboard and closes its dialog with Escape', () => {
    render();
    const trigger = container.querySelector('button') as HTMLButtonElement;
    expect(trigger.textContent).toBe('');
    expect(trigger.getAttribute('aria-label')).toBe('visibleItems');
    expect(trigger.title).toBe('visibleItems');
    act(() => trigger.focus());
    expect(document.activeElement).toBe(trigger);
    act(() => trigger.click());
    expect(trigger.dataset.state).toBe('open');
    expect(document.querySelector('[role="dialog"]')?.getAttribute('aria-label')).toBe('visibleItems');
    act(() => {
        document.activeElement?.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    });
    expect(trigger.getAttribute('aria-expanded')).toBe('false');
});

it('applies checkboxes immediately, keeps the picker open and restores all choices', () => {
    render();
    const trigger = container.querySelector('button') as HTMLButtonElement;
    act(() => trigger.click());
    const reset = [...document.querySelectorAll('button')].find((node) => node.textContent === 'showAll');
    expect(reset?.disabled).toBe(true);
    expect(checkbox('ET')?.checked).toBe(true);
    const et = checkbox('ET');
    act(() => et?.focus());
    expect(document.activeElement).toBe(et);
    act(() => et?.closest('label')?.click());
    expect(getRoastSettings().hiddenReadings).toEqual(['et']);
    expect(checkbox('ET')?.checked).toBe(false);
    expect(trigger.getAttribute('aria-expanded')).toBe('true');
    expect(reset?.disabled).toBe(false);
    act(() => checkbox('Pressure')?.click());
    expect(getRoastSettings().hiddenReadings).toEqual(['et', 'extra:pressure']);
    act(() => reset?.click());
    expect(getRoastSettings().hiddenReadings).toEqual([]);
    expect(checkbox('ET')?.checked).toBe(true);
    expect(checkbox('Pressure')?.checked).toBe(true);
    expect(reset?.disabled).toBe(true);
});

it('lists connected measured channels with their current names and excludes record-only values', () => {
    render();
    act(() => container.querySelector('button')?.click());
    expect(checkbox('Air pressure')).toBeTruthy();
    expect(checkbox('Pressure')).toBeTruthy();
    expect(checkbox('Drum')).toBeUndefined();
    expect(checkbox('Recorded setpoint')).toBeUndefined();
    act(() => checkbox('Air pressure')?.click());
    expect(getRoastSettings().hiddenReadings).toEqual(['feedback:fan']);
    if (!state.liveData?.processing) throw new Error('Missing fixture');
    state.liveData = { ...state.liveData, processing: { ...state.liveData.processing, read_units: { fan: '%' } } };
    render();
    expect(checkbox('Fan')?.checked).toBe(false);
    state.sidecarConnected = false;
    render();
    expect(checkbox('Fan')).toBeUndefined();
    expect(checkbox('Pressure')).toBeUndefined();
    expect(
        [...document.querySelectorAll('[role="group"]')].some((group) => group.textContent?.includes('machineGroup')),
    ).toBe(false);
    expect(checkbox('ET')).toBeTruthy();
});

it('excludes the Loring event signal from choices and the machine count', () => {
    if (!state.liveData) throw new Error('Missing fixture');
    state.liveData.extra_readings?.push({ id: 'auto_status', label: 'auto_status', unit: '', value: 1 });
    render();
    act(() => container.querySelector('button')?.click());
    expect(checkbox('auto_status')).toBeUndefined();
    expect(checkbox('label')).toBeUndefined();
    const machineGroup = [...document.querySelectorAll('[role="group"]')].find((group) =>
        group.textContent?.includes('machineGroup'),
    );
    expect(machineGroup?.textContent).toContain('3/3');
    expect(machineGroup?.querySelectorAll('input')).toHaveLength(3);
    act(() => updateRoastSettings({ hiddenReadings: ['extra:auto_status'] }));
    expect(machineGroup?.textContent).toContain('3/3');
    state.liveData = {
        ...state.liveData,
        processing: undefined,
        extra_readings: [{ id: 'auto_status', label: 'auto_status', unit: '', value: 1 }],
    };
    render();
    expect(document.body.textContent).not.toContain('machineGroup');
});
