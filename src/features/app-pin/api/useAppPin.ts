import { useMutation, useQuery } from '@tanstack/react-query';
import { invoke, isTauri } from '@tauri-apps/api/core';

/** Where the installed app can be pinned. Null when it is already there or is not an installed app. */
export type AppPinTarget = 'dock' | 'taskbar';

const appPinTargetKey = ['app-pin', 'target'] as const;

export const useAppPinTarget = (enabled: boolean) =>
    useQuery({
        queryKey: appPinTargetKey,
        enabled: enabled && isTauri(),
        queryFn: () => invoke<AppPinTarget | null>('app_pin_target'),
        retry: false,
        meta: { feature: 'app-pin' },
    });

export const usePinToDock = () =>
    useMutation({
        mutationFn: () => invoke<void>('pin_to_dock'),
        // The card shows its own message with the manual steps.
        meta: { feature: 'app-pin', silentError: true },
    });
