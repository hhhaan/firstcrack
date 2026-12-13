// @vitest-environment jsdom
import { getRoastSettings, updateRoastSettings } from '@features/active-roast/model/settings';
import { useShortcutStore } from '@shared/store/keyboard-shortcuts';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { EventButtonSection } from './EventButtonSection';

vi.mock('@shared/lib/settings-store', () => ({
    settingsGet: vi.fn().mockResolvedValue(null),
    settingsSet: vi.fn().mockResolvedValue(undefined),
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);

const originalButtons = getRoastSettings().eventButtons;
let host: HTMLDivElement;
let root: Root;

beforeEach(() => {
    updateRoastSettings({
        eventButtons: { ...originalButtons, custom: [{ id: 'steam', name: 'Steam', enabled: true }] },
    });
    host = document.createElement('div');
    document.body.appendChild(host);
    root = createRoot(host);
});

afterEach(() => {
    act(() => root.unmount());
    host.remove();
    act(() => useShortcutStore.getState().setDialogOpen(false));
    updateRoastSettings({ eventButtons: originalButtons });
});

const shortcutButton = () => {
    const el = host.querySelector<HTMLButtonElement>('button[aria-label="shortcuts.change"]');
    if (!el) throw new Error('Missing shortcut button');
    return el;
};

it('drops the row being edited when the shortcut dialog opens, and does not resume it on close', () => {
    act(() => root.render(createElement(EventButtonSection)));
    act(() => shortcutButton().click());
    expect(shortcutButton().getAttribute('aria-pressed')).toBe('true');
    expect(useShortcutStore.getState().recording).toBe(true);

    act(() => useShortcutStore.getState().setDialogOpen(true));
    expect(shortcutButton().getAttribute('aria-pressed')).toBe('false');
    expect(useShortcutStore.getState().recording).toBe(false);

    act(() => useShortcutStore.getState().setDialogOpen(false));
    expect(shortcutButton().getAttribute('aria-pressed')).toBe('false');
    expect(useShortcutStore.getState().recording).toBe(false);
});

describe('new event button name', () => {
    const nameField = () => {
        const el = host.querySelector<HTMLInputElement>('input[aria-label="settings.tabs.roast.eventButtonName"]');
        if (!el) throw new Error('Missing name field');
        return el;
    };
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')?.set;
    const customNames = () => getRoastSettings().eventButtons.custom.map((button) => button.name);

    it.each([
        { isComposing: true, keyCode: 229 },
        { isComposing: false, keyCode: 229 },
    ])('ignores the Enter that confirms IME text (%o)', (ime) => {
        act(() => root.render(createElement(EventButtonSection)));
        act(() => {
            valueSetter?.call(nameField(), '스팀2');
            nameField().dispatchEvent(new Event('input', { bubbles: true }));
        });
        act(() => {
            nameField().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, ...ime }));
        });
        expect(customNames()).toEqual(['Steam']);
        expect(nameField().value).toBe('스팀2');
    });

    it('adds on a plain Enter', () => {
        act(() => root.render(createElement(EventButtonSection)));
        act(() => {
            valueSetter?.call(nameField(), '스팀2');
            nameField().dispatchEvent(new Event('input', { bubbles: true }));
        });
        act(() => {
            nameField().dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
        });
        expect(customNames()).toEqual(['Steam', '스팀2']);
    });
});
