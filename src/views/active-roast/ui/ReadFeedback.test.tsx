// @vitest-environment jsdom

import { updateRoastSettings } from '@features/active-roast/model/settings';
import type { TemperatureReading } from '@shared/types/sidecar';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReadFeedback } from './ReadFeedback';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
const state = vi.hoisted(() => ({ sidecarConnected: true, liveData: null as TemperatureReading | null }));
vi.mock('@features/active-roast/model/status', () => ({
    useRoastingStore: (select: (value: typeof state) => unknown) => select(state),
}));
vi.mock('@shared/lib/settings-store', () => ({
    settingsGet: vi.fn().mockResolvedValue(undefined),
    settingsSet: vi.fn().mockResolvedValue(undefined),
}));
let container: HTMLDivElement;
let root: Root;
beforeEach(() => {
    updateRoastSettings({ hiddenReadings: [], temperatureUnit: 'C' });
    container = document.createElement('div');
    root = createRoot(container);
    state.sidecarConnected = true;
    state.liveData = {
        bt: 190,
        et: 210,
        ror: 0,
        heater: 0,
        fan: 1234.56,
        drum: 31.25,
        timestamp: 1,
        processing: { read_units: { heater: '%', fan: 'Pa', drum: 'Hz' } },
    } as TemperatureReading;
});
afterEach(() => {
    act(() => root.unmount());
});
const render = () => act(() => root.render(createElement(ReadFeedback)));
it('shows zero heat and unclipped physical feedback without writable controls', () => {
    render();
    expect(container.textContent).toContain('0 %');
    expect(container.textContent).toContain('1234.56 Pa');
    expect(container.textContent).toContain('31.25 Hz');
    expect(container.querySelector('button, input')).toBeNull();
});
it('does not present disconnected or absent channels as measured zero', () => {
    state.sidecarConnected = false;
    render();
    expect(container.textContent).toBe('');
    state.sidecarConnected = true;
    if (!state.liveData?.processing) throw new Error('Missing fixture');
    state.liveData.processing.read_units = { fan: 'Pa' };
    render();
    expect(container.querySelectorAll('dd')).toHaveLength(1);
    expect(container.textContent).toContain('1234.56 Pa');
    state.liveData.processing.read_units = {};
    render();
    expect(container.textContent).toBe('');
});
it('marks stale measured values unavailable rather than showing cached values', () => {
    if (!state.liveData) throw new Error('Missing fixture');
    state.liveData.stale = true;
    render();
    expect([...container.querySelectorAll('dd')].map((node) => node.textContent)).toEqual(['—', '—', '—']);
});

it('shows read-only extra sensors without control feedback metadata', () => {
    if (!state.liveData) throw new Error('Missing fixture');
    state.liveData.processing = undefined;
    state.liveData.extra_readings = [
        { id: 'inlet-2', label: 'Inlet 2', unit: '°C', value: 187.5 },
        { id: 'pressure', label: 'Pressure', unit: 'Pa', value: null },
    ];
    render();
    expect(container.textContent).toContain('Inlet 2');
    expect(container.textContent).toContain('187.5 °C');
    expect([...container.querySelectorAll('dd')].map((node) => node.textContent)).toEqual(['187.5 °C', '—']);
    expect(container.querySelector('button, input')).toBeNull();
});

it('leaves record-only readings off the strip', () => {
    if (!state.liveData) throw new Error('Missing fixture');
    state.liveData.processing = undefined;
    state.liveData.extra_readings = [
        { id: 'pressure', label: 'Airflow pressure', unit: 'Pa', value: 111 },
        { id: 'airflow_setpoint', label: 'Airflow setpoint', unit: 'Pa', value: 110, record_only: true },
    ];
    render();
    expect([...container.querySelectorAll('dt')].map((node) => node.textContent)).toEqual(['Airflow pressure']);
    // A new object: the store hands out a fresh reading per sample, and the strip memoizes on it.
    state.liveData = { ...state.liveData, extra_readings: [state.liveData.extra_readings[1]] };
    render();
    expect(container.textContent).toBe('');
});

it('leaves the Loring event signal and its explanation off the strip', () => {
    if (!state.liveData) throw new Error('Missing fixture');
    state.liveData.processing = undefined;
    state.liveData.extra_readings = [{ id: 'auto_status', label: 'auto_status', unit: '', value: 1 }];
    render();
    expect(container.innerHTML).toBe('');
    expect(state.liveData.extra_readings[0].value).toBe(1);
});

it.each(['°C', ''])('rounds raw Loring temperatures with %s metadata and follows the display unit', (unit) => {
    if (!state.liveData?.processing) throw new Error('Missing fixture');
    state.liveData.processing = { ...state.liveData.processing, read_units: { heater: '' } };
    state.liveData.extra_readings = [
        { id: 'inlet', label: 'inlet', unit, value: 267.1111111111111 },
        { id: 'stack', label: 'stack', unit, value: 232.1111111111111 },
        { id: 'auto_status', label: 'auto_status', unit: '', value: 1 },
    ];
    render();
    const values = () => [...container.querySelectorAll('dd')].map((node) => node.textContent);
    expect(values()).toEqual(['0', '267.1 °C', '232.1 °C']);
    expect(container.querySelectorAll('dt')).toHaveLength(3);
    expect(container.querySelector('p')).toBeNull();
    act(() => updateRoastSettings({ temperatureUnit: 'F' }));
    expect(values()).toEqual(['0', '512.8 °F', '449.8 °F']);
    expect(state.liveData.extra_readings[0].value).toBe(267.1111111111111);
});

it('shows every mapped channel with an unspecified unit without inventing a unit', () => {
    if (!state.liveData?.processing) throw new Error('Missing fixture');
    state.liveData.processing.read_units = { heater: '', fan: '', drum: '' };
    render();
    expect([...container.querySelectorAll('dd')].map((node) => node.textContent)).toEqual(['0', '1234.56', '31.25']);
});

it('does not infer physical feedback from legacy placeholder zeroes without metadata', () => {
    if (!state.liveData) throw new Error('Missing fixture');
    state.liveData.processing = undefined;
    state.liveData.heater = null;
    state.liveData.fan = 0;
    state.liveData.drum = 0;
    render();
    expect(container.querySelector('dl')).toBeNull();
});

it('hides channels by stable id and removes the strip when none remain', () => {
    if (!state.liveData) throw new Error('Missing fixture');
    state.liveData.extra_readings = [
        { id: 'pressure', label: 'Pressure', unit: 'Pa', value: 110 },
        { id: 'auto_status', label: 'auto_status', unit: '', value: 1 },
    ];
    updateRoastSettings({ hiddenReadings: ['feedback:heater', 'feedback:fan', 'feedback:drum', 'extra:auto_status'] });
    render();
    expect([...container.querySelectorAll('dt')].map((node) => node.textContent)).toEqual(['Pressure']);
    expect(container.textContent).not.toContain('machines.loringAuto.hint');
    act(() => updateRoastSettings({ hiddenReadings: ['extra:pressure'] }));
    state.liveData = {
        ...state.liveData,
        extra_readings: [{ id: 'pressure', label: 'Renamed', unit: 'Pa', value: 111 }],
    };
    render();
    expect(container.textContent).not.toContain('Renamed');
    act(() =>
        updateRoastSettings({ hiddenReadings: ['feedback:heater', 'feedback:fan', 'feedback:drum', 'extra:pressure'] }),
    );
    expect(container.querySelector('dl')).toBeNull();
    expect(container.firstChild).toBeNull();
});
