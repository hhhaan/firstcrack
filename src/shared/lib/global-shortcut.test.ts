// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';

const { register, unregister, invoke, capture } = vi.hoisted(() => ({
    invoke: vi.fn<(command: string, args?: Record<string, unknown>) => Promise<void>>(async () => undefined),
    capture: vi.fn(),
    register: vi.fn<(accelerator: string, handler: (event: { state: string }) => void) => Promise<void>>(
        async () => undefined,
    ),
    unregister: vi.fn<(accelerator: string) => Promise<void>>(async () => undefined),
}));

vi.mock('@tauri-apps/plugin-global-shortcut', () => ({ register, unregister }));
vi.mock('@tauri-apps/api/core', () => ({
    invoke,
    Channel: class {
        constructor(public onmessage: (state: string) => void) {}
    },
}));
vi.mock('@shared/lib/logger', () => ({ logger: { capture } }));

const load = async () => {
    vi.resetModules();
    return import('./global-shortcut');
};

const markDesktop = () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true });
};

describe('shortcutToAccelerator', () => {
    beforeEach(() => {
        vi.restoreAllMocks();
        Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
    });

    it('maps the binding to the plugin accelerator with a platform-neutral mod', async () => {
        const { shortcutToAccelerator } = await load();
        expect(shortcutToAccelerator('mod+shift+d')).toBe('CommandOrControl+Shift+D');
        expect(shortcutToAccelerator('mod+enter')).toBe('CommandOrControl+Enter');
        expect(shortcutToAccelerator('mod+space')).toBe('CommandOrControl+Space');
        expect(shortcutToAccelerator('ctrl+alt+f4')).toBe('Control+Alt+F4');
        expect(shortcutToAccelerator('mod+left')).toBe('CommandOrControl+ArrowLeft');
    });

    it('refuses unmodified and unparsable keys', async () => {
        const { shortcutToAccelerator } = await load();
        // A bare key registered globally would swallow plain typing in every other app.
        expect(shortcutToAccelerator('d')).toBeNull();
        expect(shortcutToAccelerator('mod+not-a-key')).toBeNull();
        expect(shortcutToAccelerator('')).toBeNull();
        expect(shortcutToAccelerator('shift+enter shift+enter')).toBeNull();
    });

    it('registers the chord of a double binding', async () => {
        const { bindingAccelerator } = await load();
        expect(bindingAccelerator('shift+enter shift+enter')).toBe('Shift+Enter');
        expect(bindingAccelerator('d d')).toBeNull();
    });
});

describe('syncGlobalShortcut', () => {
    beforeEach(() => {
        register.mockClear();
        unregister.mockClear();
        invoke.mockClear();
        capture.mockClear();
        Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
    });

    it('is a no-op outside the desktop webview', async () => {
        const { syncGlobalShortcut } = await load();
        await expect(syncGlobalShortcut('CommandOrControl+Shift+D', () => undefined)).resolves.toBe(false);
        expect(register).not.toHaveBeenCalled();
    });

    it('holds one accelerator, releases it, and swaps without leaking the old one', async () => {
        markDesktop();
        const { syncGlobalShortcut } = await load();
        const onPress = vi.fn();

        await expect(syncGlobalShortcut('CommandOrControl+Shift+D', onPress)).resolves.toBe(true);
        expect(register).toHaveBeenCalledWith('CommandOrControl+Shift+D', expect.any(Function));

        const [accelerator, handler] = register.mock.calls[0] as unknown as [
            string,
            (event: { state: string }) => void,
        ];
        expect(accelerator).toBe('CommandOrControl+Shift+D');
        handler({ state: 'Pressed' });
        expect(onPress).toHaveBeenCalledTimes(1);
        expect(onPress).toHaveBeenLastCalledWith('Pressed');
        // Both edges are forwarded. The Drop hook decides whether a release counts.
        handler({ state: 'Released' });
        expect(onPress).toHaveBeenCalledTimes(2);
        expect(onPress).toHaveBeenLastCalledWith('Released');

        // Re-registering the same accelerator is a no-op (StrictMode, re-renders).
        await expect(syncGlobalShortcut('CommandOrControl+Shift+D', onPress)).resolves.toBe(true);
        expect(register).toHaveBeenCalledTimes(1);

        await expect(syncGlobalShortcut('CommandOrControl+Shift+E', onPress)).resolves.toBe(true);
        expect(unregister).toHaveBeenCalledWith('CommandOrControl+Shift+D');
        expect(register).toHaveBeenLastCalledWith('CommandOrControl+Shift+E', expect.any(Function));

        await expect(syncGlobalShortcut(null, onPress)).resolves.toBe(false);
        expect(unregister).toHaveBeenLastCalledWith('CommandOrControl+Shift+E');
    });

    it('takes the combo back with the keyboard hook when another program owns it', async () => {
        markDesktop();
        register.mockRejectedValueOnce(new Error('already taken'));
        unregister.mockRejectedValueOnce(new Error('not ours'));
        const { syncGlobalShortcut } = await load();
        const onPress = vi.fn();

        await expect(syncGlobalShortcut('CommandOrControl+Shift+D', onPress)).resolves.toBe(true);
        const [command, args] = invoke.mock.calls[0];
        expect(command).toBe('hold_shortcut_hook');
        expect(args?.accelerator).toBe('CommandOrControl+Shift+D');
        (args as { onEdge: { onmessage: (state: string) => void } }).onEdge.onmessage('Pressed');
        expect(onPress).toHaveBeenCalledExactlyOnceWith('Pressed');
        expect(capture).not.toHaveBeenCalled();

        unregister.mockClear();
        await syncGlobalShortcut(null, onPress);
        expect(invoke).toHaveBeenLastCalledWith('release_shortcut_hook');
        expect(unregister).not.toHaveBeenCalled();
    });

    it('registers again without the hook when the old registration was ours', async () => {
        markDesktop();
        register.mockRejectedValueOnce(new Error('already registered'));
        const { syncGlobalShortcut } = await load();
        await expect(syncGlobalShortcut('CommandOrControl+Shift+D', () => undefined)).resolves.toBe(true);
        expect(register).toHaveBeenCalledTimes(2);
        expect(invoke).not.toHaveBeenCalled();
    });

    it('reports the refusal once when the hook is not available either', async () => {
        markDesktop();
        const refused = new Error('already taken');
        register.mockRejectedValueOnce(refused).mockRejectedValueOnce(refused);
        unregister.mockRejectedValueOnce(new Error('not ours')).mockRejectedValueOnce(new Error('not ours'));
        invoke.mockRejectedValueOnce('unsupported platform').mockRejectedValueOnce('unsupported platform');
        const { syncGlobalShortcut } = await load();
        await expect(syncGlobalShortcut('CommandOrControl+Shift+D', () => undefined)).resolves.toBe(false);
        await expect(syncGlobalShortcut('CommandOrControl+Shift+D', () => undefined)).resolves.toBe(false);
        expect(capture).toHaveBeenCalledExactlyOnceWith(refused, expect.anything());
    });
});
