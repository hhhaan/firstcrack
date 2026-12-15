import { readAppLocation } from '@shared/lib/app-location';
import { useMutation, useQuery } from '@tanstack/react-query';
import { invoke } from '@tauri-apps/api/core';

type MoveOutcome = { cancelled: boolean };

export const useAppLocation = () =>
    useQuery({
        queryKey: ['app-location'],
        queryFn: readAppLocation,
        retry: false,
        meta: { feature: 'app-location' },
    });

/** On success the app quits and reopens from /Applications, so only cancel and failure come back. */
export const useMoveToApplications = () =>
    useMutation({
        mutationFn: async () => {
            try {
                return await invoke<MoveOutcome>('move_to_applications');
            } catch (error) {
                // Tauri rejects with a string; wrap it so Sentry keeps the message.
                throw error instanceof Error ? error : new Error(String(error));
            }
        },
        // The card shows its own message.
        meta: { feature: 'app-location', silentError: true },
    });
