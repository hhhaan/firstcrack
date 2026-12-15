import { invoke, isTauri } from '@tauri-apps/api/core';

/** Where the running app sits, as far as installing an update is concerned. */
export type AppLocationStatus = {
    /** macOS: running from a disk image or a translocated copy, where the updater cannot replace the app. */
    needsMove: boolean;
};

const INSTALLABLE: AppLocationStatus = { needsMove: false };

/** Never blocks an update when the answer is unknown: the updater then reports its own error. */
export const readAppLocation = async (): Promise<AppLocationStatus> => {
    if (!isTauri()) return INSTALLABLE;
    try {
        return await invoke<AppLocationStatus>('app_location_status');
    } catch {
        return INSTALLABLE;
    }
};
