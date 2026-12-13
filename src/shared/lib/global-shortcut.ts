import { logger } from '@shared/lib/logger';
import { parseShortcut, shortcutChord } from '@shared/lib/shortcut-key';
import { Channel, invoke } from '@tauri-apps/api/core';
import { register, unregister } from '@tauri-apps/plugin-global-shortcut';

/**
 * OS-level shortcuts (#936).
 *
 * A webview `keydown` only exists while the app owns focus — during a roast the operator is
 * usually in another window (scale, notes, spreadsheet). Holding the key at the OS level lets
 * Drop fire anyway. Cost: the combo belongs to First Crack for as long as it is held, so
 * `syncGlobalShortcut(null, …)` must run as soon as the roast stops marking events.
 */

const MODIFIER_ACCELERATORS = {
    mod: 'CommandOrControl',
    ctrl: 'Control',
    alt: 'Alt',
    shift: 'Shift',
} as const;

const NAMED_KEY_ACCELERATORS: Record<string, string> = {
    enter: 'Enter',
    escape: 'Escape',
    space: 'Space',
    tab: 'Tab',
    backspace: 'Backspace',
    delete: 'Delete',
    home: 'Home',
    end: 'End',
    pageup: 'PageUp',
    pagedown: 'PageDown',
    up: 'ArrowUp',
    down: 'ArrowDown',
    left: 'ArrowLeft',
    right: 'ArrowRight',
};

/**
 * Binding (`mod+shift+d`) → accelerator the plugin understands (`CommandOrControl+Shift+D`).
 * `null` means "not registrable": unknown key, or no modifier — an unmodified key registered
 * globally would swallow plain typing in every other app.
 */
export function shortcutToAccelerator(shortcut: string): string | null {
    const parsed = parseShortcut(shortcut);
    if (!parsed) return null;
    if (!parsed.modifiers.length) return null;
    const key = /^(?:[a-z0-9]|f(?:[1-9]|1[0-2]))$/.test(parsed.key)
        ? parsed.key.toUpperCase()
        : NAMED_KEY_ACCELERATORS[parsed.key];
    if (!key) return null;
    const modifiers = parsed.modifiers.map(
        (modifier) => MODIFIER_ACCELERATORS[modifier as keyof typeof MODIFIER_ACCELERATORS],
    );
    return [...modifiers, key].join('+');
}

/** Chord of a single or a double binding, then the plugin accelerator. `null` when it must not be global. */
export function bindingAccelerator(shortcut: string): string | null {
    const chord = shortcutChord(shortcut);
    if (!chord) return null;
    return shortcutToAccelerator(chord);
}

const isDesktop = (): boolean => typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window;

type Edge = 'Pressed' | 'Released';

/** The one accelerator this app holds, how to let go of it, and the handler for each edge. */
let heldAccelerator: string | null = null;
let release: () => Promise<unknown> = () => Promise.resolve();
let edgeHandler: ((state: Edge) => void) | null = null;
let reportedRegistrationFailure = false;
/** Registrations are async and OS state is global — run them one at a time, in order. */
let queue: Promise<unknown> = Promise.resolve();

const serialize = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
};

const holdWithPlugin = async (accelerator: string) => {
    // Pressed and Released both go to the caller. A single Drop ignores the release.
    // A double Drop needs the release so a held key is not a second press.
    await register(accelerator, (event) => edgeHandler?.(event.state));
    return () => unregister(accelerator);
};

/** Holds the accelerator and returns how to let go of it. */
const hold = async (accelerator: string): Promise<() => Promise<unknown>> => {
    try {
        return await holdWithPlugin(accelerator);
    } catch (refused) {
        // Unregistering only succeeds for our own leftover registration (a reloaded webview).
        const wasOurs = await unregister(accelerator).then(
            () => true,
            () => false,
        );
        if (wasOurs) return holdWithPlugin(accelerator);
        // Another program owns the combo. On Windows a keyboard hook gets the key first; other
        // platforms reject the command, and the refusal above is the error worth reporting.
        const onEdge = new Channel<Edge>((state) => edgeHandler?.(state));
        await invoke('hold_shortcut_hook', { accelerator, onEdge }).catch(() => {
            throw refused;
        });
        return () => invoke('release_shortcut_hook');
    }
};

const apply = async (accelerator: string | null): Promise<boolean> => {
    if (heldAccelerator === accelerator) return accelerator !== null;
    if (heldAccelerator) {
        heldAccelerator = null;
        await release().catch(() => undefined);
    }
    if (!accelerator) return false;
    try {
        release = await hold(accelerator);
    } catch (error) {
        // Not held at OS level. On Windows the program that owns the combo can keep it from our
        // focused window too, so the Drop button may be the only way left — report it once.
        if (!reportedRegistrationFailure) {
            reportedRegistrationFailure = true;
            logger.capture(error, { feature: 'active-roast', action: 'globalShortcut.register' });
        }
        return false;
    }
    heldAccelerator = accelerator;
    return true;
};

/**
 * Hold `accelerator` (or nothing when `null`) at OS level. Returns whether it is held now.
 * `onEdge` is read at event time, so a re-render does not need a re-registration.
 */
export function syncGlobalShortcut(accelerator: string | null, onEdge: (state: Edge) => void): Promise<boolean> {
    edgeHandler = onEdge;
    if (!isDesktop()) return Promise.resolve(false);
    return serialize(() => apply(accelerator));
}
