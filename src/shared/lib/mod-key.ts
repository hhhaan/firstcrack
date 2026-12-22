import { platform } from '@tauri-apps/plugin-os';

/** macOS uses ⌘; Windows/Linux use Ctrl. */
export const isAppleOs = (): boolean => {
    try {
        return platform() === 'macos';
    } catch {
        if (typeof navigator === 'undefined') return false;
        return /Mac/i.test(navigator.platform || navigator.userAgent);
    }
};
