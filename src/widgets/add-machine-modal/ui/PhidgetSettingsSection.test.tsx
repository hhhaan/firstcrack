// @vitest-environment jsdom
import { initRoasterFormParams, ROASTER_REGISTRY } from '@entities/machine';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { PhidgetSettingsSection } from './PhidgetSettingsSection';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

it('shows applicable TC/RTD/address fields and explicitly disables ET with its switch', async () => {
    const container = document.createElement('div');
    const root = createRoot(container);
    const setParam = vi.fn();
    const render = async (params: Record<string, string>) =>
        act(async () => root.render(createElement(PhidgetSettingsSection, { params, setParam })));
    try {
        await render(initRoasterFormParams(ROASTER_REGISTRY.phidget_1048));
        expect(container.querySelectorAll('fieldset')).toHaveLength(2);
        expect(container.textContent).toContain('addMachine.phidgetThermocouple');
        expect(container.textContent).not.toContain('addMachine.phidgetRtd');
        expect(container.textContent).not.toContain('addMachine.phidgetHubPort');
        const toggle = container.querySelector<HTMLButtonElement>('[role="switch"]');
        expect(toggle?.getAttribute('aria-checked')).toBe('true');
        await act(async () => toggle?.click());
        expect(setParam).toHaveBeenCalledWith('channel_et', '');

        await render(initRoasterFormParams(ROASTER_REGISTRY.phidget_1046));
        expect(container.querySelectorAll('fieldset')).toHaveLength(2);
        expect(container.textContent).toContain('addMachine.phidgetBridgeType');
        expect(container.textContent).toContain('addMachine.phidgetBridgeGain');
        expect(container.textContent).toContain('addMachine.phidgetDataInterval');
        expect(container.textContent).not.toContain('addMachine.phidgetThermocouple');
        expect(container.textContent).not.toContain('addMachine.phidgetWires');
        expect(container.textContent).not.toContain('addMachine.phidgetHubPort');
        expect(container.textContent).not.toContain('addMachine.phidgetBridgePolarity');
        expect(container.textContent).not.toContain('addMachine.phidgetAddressHint');
        expect(container.textContent).toContain('addMachine.phidgetSameInterval');
        for (const role of ['BT', 'ET']) {
            const fieldset = Array.from(container.querySelectorAll('fieldset')).find(
                (group) => group.getAttribute('aria-label') === role,
            );
            expect(fieldset).toBeDefined();
            for (const [label, value] of [
                ['addMachine.phidgetRtd', 'PT100_3850'],
                ['addMachine.phidgetBridgeType', 'divider'],
                ['addMachine.phidgetBridgeGain', '8'],
            ]) {
                const control = Array.from(fieldset?.querySelectorAll('label') ?? []).find(
                    (field) => field.textContent === label,
                )?.control;
                expect(control?.getAttribute('data-value')).toBe(value);
            }
            const interval = Array.from(fieldset?.querySelectorAll('label') ?? []).find(
                (field) => field.textContent === 'addMachine.phidgetDataInterval',
            )?.control;
            expect((interval as HTMLInputElement | null)?.value).toBe('256');
        }

        await render(initRoasterFormParams(ROASTER_REGISTRY.phidget_tmp1202));
        expect(container.querySelectorAll('fieldset')).toHaveLength(2);
        const et = Array.from(container.querySelectorAll('fieldset')).find(
            (group) => group.getAttribute('aria-label') === 'ET',
        );
        expect(et?.querySelector('[role="switch"]')?.getAttribute('aria-checked')).toBe('false');
        // Off keeps the fields on screen, disabled, so the card does not collapse.
        const etLabels = Array.from(et?.querySelectorAll('label') ?? []);
        expect(etLabels.length).toBeGreaterThan(0);
        expect(
            etLabels.every(
                (label) =>
                    label.control?.hasAttribute('disabled') || (label.control as HTMLInputElement | null)?.disabled,
            ),
        ).toBe(true);
        expect(container.textContent).toContain('addMachine.phidgetAddressHint');
        expect(container.textContent).toContain('addMachine.phidgetRtd');
        expect(container.textContent).toContain('addMachine.phidgetWires');
        expect(container.textContent).toContain('addMachine.phidgetHubPort');
        expect(container.textContent).not.toContain('addMachine.phidgetThermocouple');
        const bt = Array.from(container.querySelectorAll('fieldset')).find(
            (group) => group.getAttribute('aria-label') === 'BT',
        );
        const channel = Array.from(bt?.querySelectorAll('label') ?? []).find(
            (field) => field.textContent === 'addMachine.phidgetChannel',
        )?.control;
        expect(channel?.getAttribute('data-value')).toBe('0');
        expect(container.textContent).not.toContain('addMachine.phidgetBridgeType');
        expect(container.textContent).not.toContain('addMachine.phidgetBridgeGain');
        expect(container.textContent).not.toContain('addMachine.phidgetBridgePolarity');
    } finally {
        await act(async () => root.unmount());
    }
});

it('opens the 1046 advanced section only when a saved gain or interval is invalid', async () => {
    for (const [interval, open] of [
        ['256', false],
        ['', true],
    ] as const) {
        const container = document.createElement('div');
        const root = createRoot(container);
        const params = { ...initRoasterFormParams(ROASTER_REGISTRY.phidget_1046), bt_data_interval: interval };
        try {
            await act(async () => root.render(createElement(PhidgetSettingsSection, { params, setParam: vi.fn() })));
            const [bt, et] = Array.from(container.querySelectorAll('details'));
            expect(bt?.open).toBe(open);
            expect(et?.open).toBe(false);
        } finally {
            await act(async () => root.unmount());
        }
    }
});
