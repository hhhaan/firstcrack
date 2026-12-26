import { platform } from '@tauri-apps/plugin-os';

export const isAppleOs = (): boolean => {
    try {
        return platform() === 'macos';
    } catch {
        if (typeof navigator === 'undefined') return false;
        return /Mac/i.test(navigator.platform || navigator.userAgent);
    }
};
