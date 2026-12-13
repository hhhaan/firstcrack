// @vitest-environment jsdom

import type { ExtraSensorReading } from '@shared/types/sidecar';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { MachineExtraReadings } from './MachineExtraReadings';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string) => key.split('.').pop() ?? key }),
}));

let container: HTMLDivElement;
let root: Root;
const readings: ExtraSensorReading[] = [
    { id: 'inlet', label: 'Inlet', unit: '°C', value: 267.1 },
    { id: 'stack', label: 'Stack', unit: '°C', value: 232.1 },
    { id: 'auto_status', label: 'auto_status', unit: '', value: 1 },
];
const render = (value: number | null = 1) =>
    act(() =>
        root.render(
            createElement(MachineExtraReadings, {
                readings: readings.map((reading) => (reading.id === 'auto_status' ? { ...reading, value } : reading)),
                temperatureUnit: 'F',
            }),
        ),
    );
const trigger = () => container.querySelector('button') as HTMLButtonElement;
const tooltip = () => document.querySelector('[role="tooltip"]');
const hover = (target: Element, entering: boolean) =>
    act(() => target.dispatchEvent(new MouseEvent(entering ? 'mouseover' : 'mouseout', { bubbles: true })));
const leave = async () => {
    hover(trigger(), false);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 120)));
};

beforeEach(() => {
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
});
afterEach(() => {
    act(() => root.unmount());
    container.remove();
});

it.each([
    [1, 'on'],
    [0, 'off'],
    [null, '—'],
])('shows signal %s as %s in a full-width row without fixed help', (value, expected) => {
    render(value);
    expect([...container.querySelectorAll('dd')].map((node) => node.textContent)).toEqual([
        '512.8 °F',
        '449.8 °F',
        expected,
    ]);
    expect(trigger().closest('dt')?.textContent).toBe('label');
    expect(trigger().closest('dt')?.parentElement?.classList.contains('col-span-2')).toBe(true);
    expect(trigger().getAttribute('aria-label')).toBe('helpLabel');
    expect(tooltip()).toBeNull();
    expect(container.querySelector('p')).toBeNull();
});

it('shows help on hover, keeps it hoverable and hides it after leaving', async () => {
    render();
    hover(trigger(), true);
    expect(tooltip()?.textContent).toBe('hint');
    expect(document.activeElement).not.toBe(tooltip());
    hover(trigger(), false);
    const help = tooltip();
    if (!help) throw new Error('Missing tooltip');
    hover(help, true);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 120)));
    expect(tooltip()).not.toBeNull();
    hover(help, false);
    await act(async () => new Promise((resolve) => setTimeout(resolve, 120)));
    expect(tooltip()).toBeNull();
});

it('describes the focused button, pins help on click and dismisses it with Escape or a second click', async () => {
    render();
    act(() => trigger().focus());
    expect(tooltip()?.id).toBe(trigger().getAttribute('aria-describedby'));
    expect(tooltip()?.id).toBe(trigger().getAttribute('aria-controls'));
    expect(document.activeElement).toBe(trigger());
    act(() => trigger().click());
    await leave();
    expect(trigger().getAttribute('aria-expanded')).toBe('true');
    act(() => trigger().dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape', bubbles: true })));
    expect(tooltip()).toBeNull();
    act(() => trigger().click());
    expect(tooltip()).not.toBeNull();
    act(() => trigger().click());
    expect(tooltip()).toBeNull();
});

it('dismisses pinned help on an outside interaction', async () => {
    render();
    act(() => trigger().click());
    await act(async () => new Promise((resolve) => setTimeout(resolve, 0)));
    act(() => document.body.dispatchEvent(new Event('pointerdown', { bubbles: true })));
    act(() => document.body.dispatchEvent(new MouseEvent('click', { bubbles: true })));
    expect(tooltip()).toBeNull();
});
