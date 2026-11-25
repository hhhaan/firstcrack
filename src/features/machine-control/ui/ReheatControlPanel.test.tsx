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
        valid: true,
        bounds: { min: 0, max: 100, unit: '%' },
        status: 'trough',
        setEnabled: vi.fn(),
        setHeater: vi.fn(),
        setTargetBt: vi.fn(),
        ...over,
    };
    const host = document.createElement('div');
    const root = createRoot(host);
    act(() =>
        root.render(
            createElement(
                I18nextProvider,
                { i18n },
                createElement(ReheatControlPanel, {
                    reheat,
                    unit,
                    disabled: false,
                }),
            ),
        ),
    );
    return { host, reheat, unmount: () => act(() => root.unmount()) };
};

describe('ReheatControlPanel condition and action', () => {
    it.each([
        ['en', 'After Drop, if BT is at least 123°C when it rebounds, set gas to 50% once.'],
        ['ko', '배출 후 BT 재상승 시 123°C 이상이면 화력을 50%로 한 번 변경'],
        ['ja', '排出後、BTの再上昇時に123°C以上なら、火力を50%に一度変更'],
        ['zh-CN', '出豆后，BT 回升时若不低于123°C，将火力设为50%，仅执行一次'],
    ] as const)('shows the minimum BT, rebound and one-time gas action in %s', async (language, rule) => {
        const { host, reheat, unmount } = await mount(language);
        expect(host.querySelector('p')?.textContent).toBe(rule);
        expect(host.textContent).toContain(resources[language].machines.reheat.btCaption);
        expect(host.querySelector('[role="status"]')?.textContent).toBe(
            resources[language].machines.reheat.status.trough,
        );
        const description = host.querySelector('p')?.id;
        for (const input of host.querySelectorAll('input[type="text"]')) {
            expect(input.getAttribute('aria-describedby')).toBe(description);
        }
        expect(reheat.setHeater).not.toHaveBeenCalled();
        unmount();
    });

    it('uses displayed temperature and native heater units in the rule', async () => {
        const { host, unmount } = await mount('en', 'F', {
            heater: 7,
            targetBt: 100,
            bounds: { min: 0, max: 10, unit: 'step' },
        });
        expect(host.querySelector('p')?.textContent).toBe(
            'After Drop, if BT is at least 212°F when it rebounds, set gas to 7step once.',
        );
        unmount();
    });

    it('explains an empty minimum BT as confirmed rebound, without a temperature threshold', async () => {
        const { host, unmount } = await mount('ko', 'C', { targetBt: null });
        expect(host.querySelector('p')?.textContent).toBe('배출 후 BT 상승이 확인되면 화력을 50%로 한 번 변경');
        expect(host.textContent).not.toContain('null');
        unmount();
    });

    it('asks for gas before promising an action and identifies the separate Charge BT status', async () => {
        const unset = await mount('en', 'C', { heater: null, valid: false });
        expect(unset.host.querySelector('p')?.textContent).toBe('Enter a heat value');
        expect(unset.host.querySelector('[role="status"]')).toBeNull();
        unset.unmount();
        const reached = await mount('en', 'C', { status: 'targetReached' });
        expect(reached.host.querySelector('[role="status"]')?.textContent).toBe(
            'Charge BT reached · waiting for Charge',
        );
        reached.unmount();
    });
});
