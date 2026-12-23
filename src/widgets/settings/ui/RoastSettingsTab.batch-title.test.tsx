// @vitest-environment jsdom
import { getRoastSettings, sliderToFontScale, updateRoastSettings } from '@features/active-roast/model/settings';
import { settingsSet } from '@shared/lib/settings-store';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { RoastSettingsTab } from './RoastSettingsTab';

vi.mock('@shared/lib/settings-store', () => ({
    settingsGet: vi.fn().mockResolvedValue(null),
    settingsSet: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const features = vi.hoisted(() => ({ plan: 'pro_plus' }));
vi.mock('@shared/lib/features', async (importOriginal) => {
    const actual = await importOriginal<typeof import('@shared/lib/features')>();
    return {
        ...actual,
        useFeature: (key: Parameters<typeof actual.useFeature>[0]) => actual.planHasFeature(features.plan, key),
    };
});
vi.mock('./RoastingSettingsImport', () => ({ RoastingSettingsImport: () => null }));
vi.mock('@features/machine-control/api/useSidecarStatus', () => ({
    useSidecarStatus: () => ({ data: undefined }),
}));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it('shows automatic Replay settings only on Pro+ while retaining the saved preference', async () => {
    const previous = getRoastSettings().replayOnCharge;
    updateRoastSettings({ replayOnCharge: true });
    const host = document.createElement('div');
    const root = createRoot(host);
    try {
        features.plan = 'pro';
        await act(async () => root.render(createElement(RoastSettingsTab)));
        expect(host.textContent).not.toContain('settings.tabs.roast.replayOnCharge');
        expect(getRoastSettings().replayOnCharge).toBe(true);
        features.plan = 'pro_plus';
        await act(async () => root.render(createElement(RoastSettingsTab)));
        expect(host.textContent).toContain('settings.tabs.roast.replayOnCharge');
    } finally {
        act(() => root.unmount());
        features.plan = 'pro_plus';
        updateRoastSettings({ replayOnCharge: previous });
    }
});

it('selects profile or bean names independently of the title numbering', async () => {
    const previous = getRoastSettings();
    updateRoastSettings({ batchTitleSource: 'bean', batchTitleNumbering: 'none', totalBatchPrefix: 'PR' });
    const host = document.createElement('div');
    const root = createRoot(host);
    try {
        await act(async () => root.render(createElement(RoastSettingsTab)));
        const sources = [...host.querySelectorAll<HTMLButtonElement>('[role="radio"]')].filter((item) =>
            item.textContent?.startsWith('activeRoast.batchTitleSettings.name'),
        );
        const isOn = (item: HTMLButtonElement) => item.getAttribute('data-state') === 'on';
        expect(sources).toHaveLength(2);
        expect(isOn(sources[1])).toBe(true);
        expect(host.querySelector('[data-testid="batch-title-sample"]')?.textContent).toBe(
            'activeRoast.batchTitleSettings.sampleBeanName',
        );
        act(() => sources[0].click());
        expect(getRoastSettings()).toMatchObject({ batchTitleSource: 'profile', batchTitleNumbering: 'none' });
        expect(isOn(sources[0])).toBe(true);
        expect(host.querySelector('[data-testid="batch-title-sample"]')?.textContent).toBe(
            'activeRoast.batchTitleSettings.sampleName',
        );
        expect(settingsSet).toHaveBeenCalledWith(
            'roast.settings',
            expect.objectContaining({ batchTitleSource: 'profile', batchTitleNumbering: 'none' }),
            { debounce: true },
        );
        act(() => sources[1].click());
        expect(getRoastSettings()).toMatchObject({ batchTitleSource: 'bean', batchTitleNumbering: 'none' });
        const numbering = host.querySelectorAll<HTMLButtonElement>('button[name="batchTitleNumbering"]');
        expect(numbering).toHaveLength(2);
        expect([...numbering].map((chip) => chip.getAttribute('aria-pressed'))).toEqual(['false', 'false']);
        act(() => numbering[1].click());
        expect(getRoastSettings()).toMatchObject({ batchTitleSource: 'bean', batchTitleNumbering: 'total' });
        act(() => numbering[0].click());
        expect(getRoastSettings().batchTitleNumbering).toBe('both');
        act(() => numbering[1].click());
        expect(getRoastSettings().batchTitleNumbering).toBe('profile');
        // The prefix belongs to the overall number, so it is only offered while that number is on.
        expect(host.querySelector('input[name="totalBatchPrefix"]')).toBeNull();
        act(() => numbering[1].click());
        expect(getRoastSettings().batchTitleNumbering).toBe('both');
        const prefix = host.querySelector<HTMLInputElement>('input[name="totalBatchPrefix"]');
        if (!prefix) throw new Error('Missing prefix input');
        expect(prefix.value).toBe('PR');
        const setValue = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
        act(() => {
            setValue?.call(prefix, ' LOT# ');
            prefix.dispatchEvent(new Event('input', { bubbles: true }));
        });
        // Typing stays a local draft; the setting changes only on blur, normalized.
        expect(getRoastSettings().totalBatchPrefix).toBe('PR');
        act(() => prefix.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
        expect(getRoastSettings().totalBatchPrefix).toBe('LOT');
        expect(prefix.value).toBe('LOT');
        act(() => {
            setValue?.call(prefix, '   ');
            prefix.dispatchEvent(new Event('input', { bubbles: true }));
        });
        act(() => prefix.dispatchEvent(new FocusEvent('focusout', { bubbles: true })));
        expect(getRoastSettings().totalBatchPrefix).toBe('PR');
    } finally {
        act(() => root.unmount());
        updateRoastSettings({
            batchTitleSource: previous.batchTitleSource,
            batchTitleNumbering: previous.batchTitleNumbering,
            totalBatchPrefix: previous.totalBatchPrefix,
        });
    }
});

it('turns the TP switch off with alarm sound and keeps the saved preference', async () => {
    const previous = getRoastSettings();
    updateRoastSettings({ alertsEnabled: true, alertSoundEnabled: true, alertTpEnabled: false });
    const host = document.createElement('div');
    const root = createRoot(host);
    const toggle = (key: string) => {
        const label = [...host.querySelectorAll('label')].find(
            (row) =>
                row.textContent === `settings.tabs.roast.${key}` ||
                row.textContent?.startsWith(`settings.tabs.roast.${key}settings.tabs.roast.${key}Description`),
        );
        const control = label?.querySelector<HTMLButtonElement>('[role="switch"]');
        if (!control) throw new Error(`Missing ${key} switch`);
        return control;
    };
    const isOn = (key: string) => toggle(key).getAttribute('aria-checked') === 'true';
    try {
        await act(async () => root.render(createElement(RoastSettingsTab)));
        expect(isOn('alertTp')).toBe(false);
        act(() => toggle('alertTp').click());
        expect(getRoastSettings()).toMatchObject({ alertTpEnabled: true, alertSoundEnabled: true });
        act(() => toggle('alertSound').click());
        expect(getRoastSettings()).toMatchObject({ alertTpEnabled: true, alertSoundEnabled: false });
        expect(isOn('alertTp')).toBe(false);
        expect(toggle('alertTp').disabled).toBe(true);
        act(() => toggle('alertSound').click());
        expect(isOn('alertTp')).toBe(true);
        expect(toggle('alertTp').disabled).toBe(false);
        act(() => toggle('alertTp').click());
        expect(getRoastSettings()).toMatchObject({ alertTpEnabled: false, alertSoundEnabled: true });
        expect(settingsSet).toHaveBeenLastCalledWith(
            'roast.settings',
            expect.objectContaining({ alertTpEnabled: false, alertSoundEnabled: true }),
            { debounce: true },
        );
    } finally {
        act(() => root.unmount());
        updateRoastSettings(previous);
    }
});

it('keeps section groups in order and commits the font slider only after the gesture', async () => {
    const previous = getRoastSettings();
    updateRoastSettings({ fontScalePct: 100 });
    const host = document.createElement('div');
    const root = createRoot(host);
    try {
        await act(async () => root.render(createElement(RoastSettingsTab)));
        expect(
            [...host.querySelectorAll('[data-settings-section]')].map((section) =>
                section.getAttribute('data-settings-group'),
            ),
        ).toEqual([
            'general',
            'alerts',
            'automation',
            'automation',
            'automation',
            'automation',
            'automation',
            'automation',
            'bbp',
            'automation',
            'events',
            'events',
            'display',
            'display',
            'display',
            'display',
            'display',
            'axes',
            'axes',
            'axes',
            'sensors',
            'general',
            'sensors',
            'general',
            'general',
        ]);
        const slider = host.querySelector<HTMLInputElement>('input[name="fontScalePct"]');
        if (!slider) throw new Error('Missing font scale slider');
        act(() => {
            Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(slider, '75');
            slider.dispatchEvent(new Event('input', { bubbles: true }));
        });
        expect(slider.getAttribute('aria-valuetext')).toBe('75%');
        expect(getRoastSettings().fontScalePct).toBe(100);
        act(() => slider.dispatchEvent(new KeyboardEvent('keyup', { key: 'ArrowRight', bubbles: true })));
        expect(getRoastSettings().fontScalePct).toBe(sliderToFontScale(75));
        expect(settingsSet).toHaveBeenLastCalledWith(
            'roast.settings',
            expect.objectContaining({ fontScalePct: sliderToFontScale(75) }),
            { debounce: true },
        );
    } finally {
        act(() => root.unmount());
        updateRoastSettings({ fontScalePct: previous.fontScalePct });
    }
});
