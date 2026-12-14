// @vitest-environment jsdom
import { createInstance } from 'i18next';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { I18nextProvider } from 'react-i18next';
import { describe, expect, it, vi } from 'vitest';
import en from '../../../shared/i18n/locales/en.json';
import ja from '../../../shared/i18n/locales/ja.json';
import ko from '../../../shared/i18n/locales/ko.json';
import zhCN from '../../../shared/i18n/locales/zh-CN.json';
import type { MachineControlComposition } from '../model/useMachineControlComposition';
import { ReheatControlPanel } from './ReheatControlPanel';
import { ReheatFields } from './ReheatFields';

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const resources = { en, ko, ja, 'zh-CN': zhCN };
type Reheat = MachineControlComposition['reheat'];
const mount = async (language: keyof typeof resources, unit: 'C' | 'F' = 'C', over: Partial<Reheat> = {}) => {
    const i18n = createInstance();
    await i18n.init({
        lng: language,
        resources: { [language]: { translation: resources[language] } },
        interpolation: { escapeValue: false },
    });
    const reheat: Reheat = {
        enabled: true,
        heater: 50,
        targetBt: 123,
        targetMode: 'absolute',
        chargeOffset: null,
        chargeBt: 217,
        resolvedBt: 123,
        valid: true,
        bounds: { min: 0, max: 100, unit: '%' },
        status: 'trough',
        setEnabled: vi.fn(),
        setHeater: vi.fn(),
        setTargetBt: vi.fn(),
        setTargetMode: vi.fn(),
        setChargeOffset: vi.fn(),
        ...over,
    };
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() =>
        root.render(
            createElement(
                I18nextProvider,
                { i18n },
                createElement(ReheatControlPanel, { reheat, unit, disabled: false }),
                // The fields live in the dialog the panel opens. Rendered here without the dialog.
                createElement(ReheatFields, { reheat, unit, disabled: false }),
            ),
        ),
    );
    return { host, reheat, unmount: () => act(() => root.unmount()) };
};

describe('ReheatControlPanel condition and action', () => {
    it.each(['en', 'ko', 'ja', 'zh-CN'] as const)('shows compact trigger and action fields in %s', async (language) => {
        const { host, reheat, unmount } = await mount(language);
        expect(host.querySelector('p')).toBeNull();
        expect(host.textContent).toContain(resources[language].machines.reheat.btCaption);
        expect(host.textContent).toContain(resources[language].machines.reheat.heatCaption);
        const inputs = host.querySelectorAll<HTMLInputElement>('input[type="text"]');
        expect([...inputs].map((input) => input.value)).toEqual(['123', '50']);
        expect(host.querySelector('[role="status"]')?.textContent).toBe(
            resources[language].machines.reheat.status.trough,
        );
        for (const input of inputs) expect(input.getAttribute('aria-describedby')).toBeNull();
        expect(reheat.setHeater).not.toHaveBeenCalled();
        unmount();
    });

    it('uses displayed temperature and native heater units', async () => {
        const { host, unmount } = await mount('en', 'F', {
            heater: 7,
            targetBt: 100,
            bounds: { min: 0, max: 10, unit: 'step' },
        });
        const inputs = host.querySelectorAll<HTMLInputElement>('input[type="text"]');
        expect([...inputs].map((input) => input.value)).toEqual(['212', '7']);
        expect(host.textContent).toContain('°F');
        expect(host.textContent).toContain('step');
        unmount();
    });

    it('counts the reheat BT down from the Charge BT, and says when there is none', async () => {
        const set = await mount('en', 'F', { targetMode: 'charge', chargeOffset: 10, chargeBt: 217, resolvedBt: 207 });
        const inputs = set.host.querySelectorAll<HTMLInputElement>('input[type="text"]');
        // A 10°C offset is 18°F, not 50°F.
        expect([...inputs].map((input) => input.value)).toEqual(['18', '50']);
        expect(set.host.querySelector('p')?.textContent).toBe('Charge BT 422.6°FTrigger BT 404.6°F');
        set.unmount();
        const none = await mount('en', 'C', {
            targetMode: 'charge',
            chargeOffset: 10,
            chargeBt: null,
            resolvedBt: null,
        });
        expect(none.host.querySelector('p')?.textContent).toBe('No Charge BT');
        none.unmount();
        const empty = await mount('en', 'C', { targetMode: 'charge', chargeOffset: null, resolvedBt: null });
        expect(empty.host.querySelector('p')?.textContent).toBe('Charge BT 217.0°CEnter how far below');
        empty.unmount();
    });

    it.each(['en', 'ko', 'ja', 'zh-CN'] as const)(
        'asks for the trigger BT when it is empty in %s',
        async (language) => {
            const { host, unmount } = await mount(language, 'C', { targetBt: null });
            const description = host.querySelector('p');
            expect(description?.textContent).toBe(resources[language].machines.reheat.emptyBt);
            for (const input of host.querySelectorAll<HTMLInputElement>('input[type="text"]')) {
                expect(input.getAttribute('aria-describedby')).toBe(description?.id);
            }
            unmount();
        },
    );

    it('the rail shows what is set and opens the dialog with the fields', async () => {
        const { host, unmount } = await mount('en', 'C', { targetBt: 163, resolvedBt: 163 });
        const open = host.querySelector<HTMLButtonElement>('[data-testid="reheat-open"]');
        expect(open?.textContent).toBe('50% at 163.0°C');
        act(() => open?.click());
        const dialog = document.querySelector('[data-testid="reheat-explainer"]');
        expect(dialog?.querySelectorAll('input[type="text"]')).toHaveLength(2);
        expect(dialog?.textContent).toContain('Trigger BT 163.0°C');
        unmount();
    });

    it('turning the switch on with no gas set opens the dialog, and the rail says what is missing', async () => {
        const { host, reheat, unmount } = await mount('en', 'C', { heater: null, valid: false });
        expect(host.querySelector('[data-testid="reheat-open"]')?.textContent).toBe('Enter a gas value');
        expect(document.querySelector('[data-testid="reheat-explainer"]')).toBeNull();
        // Radix reports the next state: the mounted switch is on, so one click asks for off, the next for on.
        const toggle = host.querySelector<HTMLElement>('[role="switch"]');
        act(() => toggle?.click());
        expect(reheat.setEnabled).toHaveBeenLastCalledWith(false);
        expect(document.querySelector('[data-testid="reheat-explainer"]')).toBeNull();
        unmount();
        const off = await mount('en', 'C', { enabled: false, heater: null, resolvedBt: null, valid: false });
        act(() => off.host.querySelector<HTMLElement>('[role="switch"]')?.click());
        expect(off.reheat.setEnabled).toHaveBeenLastCalledWith(true);
        expect(document.querySelector('[data-testid="reheat-explainer"]')).not.toBeNull();
        // Nothing is set, so the picture carries no example numbers.
        expect(document.querySelector('[data-testid="reheat-explainer"] svg')?.textContent).not.toMatch(
            /\d+(%|\.\d°C)/,
        );
        off.unmount();
    });

    it('asks for gas before promising an action and identifies the separate Charge BT status', async () => {
        const unset = await mount('en', 'C', { heater: null, valid: false });
        expect(unset.host.querySelector('p')?.textContent).toBe('Enter a gas value');
        expect(unset.host.querySelector('[role="status"]')).toBeNull();
        unset.unmount();
        const reached = await mount('en', 'C', { status: 'targetReached' });
        expect(reached.host.querySelector('[role="status"]')?.textContent).toBe(
            'Charge BT reached · waiting for Charge',
        );
        reached.unmount();
    });
});
