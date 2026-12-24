import { isPermissionGranted, requestPermission, sendNotification } from '@tauri-apps/plugin-notification';

let permissionReady: Promise<boolean> | null = null;

const ensurePermission = async (): Promise<boolean> => {
    if (permissionReady !== null) return permissionReady;
    permissionReady = (async () => {
        if (await isPermissionGranted()) return true;
        const result = await requestPermission();
        return result === 'granted';
    })();
    return permissionReady;
};

export const sendOsNotification = (title: string, body?: string): void => {
    void ensurePermission().then((granted) => {
        if (granted) {
            sendNotification({ title, body });
        }
    });
};
