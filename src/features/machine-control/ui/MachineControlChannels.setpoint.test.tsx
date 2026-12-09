// @vitest-environment jsdom

import { useToastStore } from '@shared/store/toast';
import { onlineManager, QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { useTemperatureSetpointChannel } from '../model/useTemperatureSetpointChannel';
import { MachineControlChannels } from './MachineControlChannels';

const setTemperatureSetpoint = vi.hoisted(() => vi.fn());
vi.mock('@shared/lib/sidecar', () => ({ sidecar: { setTemperatureSetpoint } }));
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
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

afterEach(() => {
    vi.clearAllMocks();
    onlineManager.setOnline(true);
});

const Harness = ({ feedback }: { feedback: number | null }) => {
    const sv = useTemperatureSetpointChannel(7);
    return createElement(MachineControlChannels, {
        limits: { heater: { min: 0, max: 100, unit: '%' }, fan: { min: 80, max: 150, unit: 'Pa' } },
        desired: { heater: 40, fan: 110 },
        liveData: { heater: 40, fan: 110, drum: null },
        writable: true,
        sending: false,
        replayActive: true,
        setpoint: {
            label: 'Air SV',
            limit: { min: 0, max: 250, unit: '°C' },
            value: sv.value,
            feedback,
            disabled: sv.value == null && feedback == null,
            onChange: sv.onChange,
            onCommit: sv.onCommit,
        },
        onChange: vi.fn(),
        onCommit: vi.fn(),
    });
};

it('shows the SV readback as a chip, steps from it, and swaps into a 10 °C scale while Replay holds heat', async () => {
    onlineManager.setOnline(false);
    let release: () => void = () => undefined;
    setTemperatureSetpoint.mockImplementation(
        () =>
            new Promise((resolve) => {
                release = () => resolve({ ok: true });
            }),
    );
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const client = new QueryClient();
    const render = (feedback: number | null) =>
        act(() => root.render(createElement(QueryClientProvider, { client }, createElement(Harness, { feedback }))));
    const press = (label: string) =>
        act(async () => {
            const button = host.querySelector<HTMLButtonElement>(`[aria-label="${label}"]`);
            if (!button) throw new Error(`missing ${label}`);
            button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
            button.dispatchEvent(new PointerEvent('pointerup', { bubbles: true }));
            button.click();
        });

    render(null);
    const svInput = () => host.querySelector<HTMLInputElement>('[aria-label="Air SV setpoint value"]');
    expect(host.querySelector<HTMLButtonElement>('[aria-label="Air SV plus"]')?.disabled).toBe(true);

    render(210);
    expect(svInput()?.value).toBe('210');
    await press('Air SV plus');
    expect(setTemperatureSetpoint).toHaveBeenCalledExactlyOnceWith(211, 7);

    // A second step while the first write is in flight waits, then sends only the latest value.
    await press('Air SV plus');
    await press('Air SV plus');
    expect(setTemperatureSetpoint).toHaveBeenCalledTimes(1);
    await act(async () => release());
    expect(setTemperatureSetpoint).toHaveBeenLastCalledWith(213, 7);
    await act(async () => release());

    await press('Air SV scale');
    const ticks = [...host.querySelectorAll<HTMLButtonElement>('[data-tick]')].map((tick) => Number(tick.dataset.tick));
    expect(ticks.slice(0, 3)).toEqual([0, 10, 20]);
    expect(ticks[ticks.length - 1]).toBe(250);
    const tick200 = host.querySelector<HTMLButtonElement>('[data-tick="200"]');
    expect(tick200?.disabled).toBe(false);
    await act(async () => tick200?.click());
    expect(setTemperatureSetpoint).toHaveBeenLastCalledWith(200, 7);
    // Heater moved to the chip slot and stays locked by Replay; the SV scale does not.
    expect(host.querySelector<HTMLButtonElement>('[aria-label="Gas plus"]')?.disabled).toBe(true);

    // A refused write reports through the shared toast, like heater, fan, and drum.
    await act(async () => release());
    setTemperatureSetpoint.mockRejectedValueOnce(new Error('S7 write refused'));
    await act(async () => host.querySelector<HTMLButtonElement>('[data-tick="220"]')?.click());
    expect(useToastStore.getState().toasts.map((toast) => toast.tone)).toEqual(['error']);

    act(() => root.unmount());
    host.remove();
    client.clear();
});
