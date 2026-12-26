/** @vitest-environment jsdom */
import { hydrateShortcutBindings, useShortcutStore } from '@shared/store/keyboard-shortcuts';
import { act, createElement } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useRoastKeyboardShortcuts } from './useRoastKeyboardShortcuts';

const os = vi.hoisted((): { enabled: boolean; fire: () => void } => ({ enabled: false, fire: () => undefined }));
vi.mock('./useGlobalDropShortcut', () => ({
    useGlobalDropShortcut: ({ enabled, onFire }: { enabled: boolean; onFire: () => void }) => {
        os.enabled = enabled;
        os.fire = onFire;
        return enabled;
    },
}));

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

type Params = Parameters<typeof useRoastKeyboardShortcuts>[0];

const press = (init: KeyboardEventInit) =>
    act(() => {
        window.document.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, cancelable: true, ...init }));
        window.document.dispatchEvent(new KeyboardEvent('keyup', { bubbles: true, cancelable: true, ...init }));
    });
const isMac = /mac/i.test(navigator.platform);
const dropKey = { key: 'D', code: 'KeyD', shiftKey: true, ctrlKey: !isMac, metaKey: isMac };
const yellowKey = { key: '1', code: 'Digit1', ctrlKey: !isMac, metaKey: isMac };

describe('Drop shortcut on another view', () => {
    let root: Root;
    const onMarkDrop = vi.fn();
    const onMarkEvent = vi.fn();
    const render = (override: Partial<Params> = {}) => {
        const Host = () => {
            useRoastKeyboardShortcuts({
                isActive: false,
                isFullscreen: false,
                showEndRoastModal: false,
                showSummaryModal: false,
                phase: 'roasting',
                awaitingNextCharge: false,
                onToggleFullscreen: vi.fn(),
                onExitFullscreen: vi.fn(),
                onEnterStandby: vi.fn(),
                onManualCharge: vi.fn(),
                onMarkEvent,
                onCycleFc: vi.fn(),
                onMarkDrop,
                ...override,
            });
            return null;
        };
        act(() => root.render(createElement(Host)));
    };

    beforeEach(async () => {
        localStorage.clear();
        useShortcutStore.getState().resetBindings();
        await hydrateShortcutBindings();
        vi.clearAllMocks();
        root = createRoot(document.createElement('div'));
    });
    afterEach(() => act(() => root.unmount()));

    it('holds the OS shortcut and records Drop', () => {
        render();
        expect(os.enabled).toBe(true);
        os.fire();
        expect(onMarkDrop).toHaveBeenCalledTimes(1);
    });

    it('records Drop from the focused window, but no other roast event', () => {
        render();
        press(dropKey);
        press(yellowKey);
        expect(onMarkDrop).toHaveBeenCalledTimes(1);
        expect(onMarkEvent).not.toHaveBeenCalled();
    });

    it('leaves a key without mod, ctrl or alt to the other view', () => {
        useShortcutStore.setState((state) => ({ bindings: { ...state.bindings, drop: ['d'] } }));
        render();
        press({ key: 'd', code: 'KeyD' });
        expect(onMarkDrop).not.toHaveBeenCalled();
        render({ isActive: true });
        press({ key: 'd', code: 'KeyD' });
        expect(onMarkDrop).toHaveBeenCalledTimes(1);
    });

    it('holds a shift-only binding system-wide only on the roast view', () => {
        useShortcutStore.setState((state) => ({ bindings: { ...state.bindings, drop: ['shift+enter'] } }));
        render();
        expect(os.enabled).toBe(false);
        press({ key: 'Enter', code: 'Enter', shiftKey: true });
        expect(onMarkDrop).not.toHaveBeenCalled();
        render({ isActive: true });
        expect(os.enabled).toBe(true);
    });

    it.each([
        { phase: 'standby' },
        { phase: 'ended' },
        { showEndRoastModal: true },
        { showSummaryModal: true },
        { showContinueModal: true },
    ])('stays off with %o', (override) => {
        render(override);
        expect(os.enabled).toBe(false);
        press(dropKey);
        expect(onMarkDrop).not.toHaveBeenCalled();
    });
});
