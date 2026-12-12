// @vitest-environment jsdom
import { getRoastSettings, normalizeRoastSettings, updateRoastSettings } from '@features/active-roast/model/settings';
import { i18n, initI18n } from '@shared/i18n';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeAll, beforeEach, expect, it, vi } from 'vitest';
import { RoastSettingsTab } from './RoastSettingsTab';

vi.mock('@shared/lib/settings-store', () => ({
    settingsGet: vi.fn(async (key: string) => (key === 'language' ? 'en' : null)),
    settingsSet: vi.fn(async () => undefined),
}));
vi.mock('@shared/lib/features', async (importOriginal) => ({
    ...(await importOriginal<typeof import('@shared/lib/features')>()),
    useFeature: () => true,
}));
vi.mock('./ManualControlSection', () => ({ ManualControlSection: () => null }));
vi.mock('./RoastingSettingsImport', () => ({ RoastingSettingsImport: () => null }));
(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const initial = getRoastSettings();
let host: HTMLDivElement;
let root: ReturnType<typeof createRoot>;
const field = (id: string) => {
    const input = host.querySelector<HTMLInputElement>(`#roast-${id}`);
    if (!input) throw new Error(`Missing input #roast-${id}`);
    return input;
};
const switchUnit = (unit: 'C' | 'F') =>
    act(() => {
        host.querySelectorAll<HTMLInputElement>('input[name="temperatureUnit"]')[unit === 'C' ? 0 : 1].click();
    });
const edit = (id: string, value: string) => {
    const input = field(id);
    act(() => input.focus());
    act(() => {
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set?.call(input, value);
        input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    act(() => input.blur());
};

beforeAll(async () => {
    await initI18n({ persist: false });
});
beforeEach(async () => {
    updateRoastSettings({
        temperatureUnit: 'C',
        alertRorCrashCPerMin: -5,
        tempMinC: 100,
        tempMaxC: 250,
        horizontalGridMode: 'custom',
        horizontalGridInterval: 2,
        rorLabelInterval: 3,
        tempTickMode: 'list',
        rorTickMode: 'list',
    });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
    await act(async () => root.render(<RoastSettingsTab />));
});
afterEach(() => {
    act(() => root.unmount());
    host.remove();
    updateRoastSettings(initial);
});

it('uses the display unit for the strict Drop threshold, inputs and validation ranges', () => {
    expect(host.textContent).toContain('above 160°C');
    switchUnit('F');
    expect(host.textContent).toContain('above 320°F');
    expect(host.textContent).not.toMatch(/\d°C|°C\/min/);
    expect(field('ror-crash').value).toBe('-9');
    expect(field('ror-crash').parentElement?.textContent).toContain('°F/min');
    expect(field('temp-min').value).toBe('212');
    expect(field('temp-max').value).toBe('482');
    edit('temp-ticks', '31');
    edit('ror-ticks', '541');
    expect(host.textContent).toContain('32–932°F');
    expect(host.textContent).toContain('-180–540°F/min');
    edit('ror-crash', '-50');
    expect(field('ror-crash').value).toBe('-36');
    expect(getRoastSettings().alertRorCrashCPerMin).toBe(-20);
    edit('ror-crash', '40');
    expect(getRoastSettings().alertRorCrashCPerMin).toBe(20);
    edit('temp-min', '0');
    edit('temp-max', '999');
    expect(getRoastSettings()).toMatchObject({ tempMinC: 0, tempMaxC: 500 });
});

it('keeps physical values across Fahrenheit edits, switches and reloading', () => {
    act(() => updateRoastSettings({ rorTickMode: 'interval' }));
    switchUnit('F');
    expect(field('horizontal-grid-interval').value).toBe('3.6');
    expect(field('ror-label-interval').value).toBe('5.4');
    edit('temp-min', '200');
    edit('temp-max', '500');
    edit('ror-crash', '-4.5');
    edit('horizontal-grid-interval', '10');
    edit('ror-label-interval', '1');
    const saved = getRoastSettings();
    expect(saved).toMatchObject({
        tempMinC: (168 * 5) / 9,
        tempMaxC: 260,
        alertRorCrashCPerMin: -2.5,
        horizontalGridInterval: 50 / 9,
        rorLabelInterval: 5 / 9,
    });
    for (let i = 0; i < 3; i++) {
        switchUnit('C');
        for (const id of ['temp-min', 'horizontal-grid-interval', 'ror-label-interval']) {
            act(() => field(id).focus());
            act(() => field(id).blur());
        }
        expect(normalizeRoastSettings(getRoastSettings())).toEqual({ ...saved, temperatureUnit: 'C' });
        switchUnit('F');
        expect(getRoastSettings()).toEqual(saved);
        expect(field('temp-min').value).toBe('200');
        expect(field('temp-max').value).toBe('500');
    }
});

it('keeps the Korean Drop description in sync with the selected unit and time', async () => {
    await act(async () => {
        await i18n.changeLanguage('ko');
    });
    try {
        act(() => updateRoastSettings({ autoDropStartMin: 3 }));
        expect(host.textContent).toContain('투입 후 3분');
        expect(host.textContent).toContain('160°C를 초과');
        switchUnit('F');
        expect(host.textContent).toContain('320°F를 초과');
        expect(host.textContent).not.toContain('160°C');
    } finally {
        await act(async () => {
            await i18n.changeLanguage('en');
        });
    }
});
