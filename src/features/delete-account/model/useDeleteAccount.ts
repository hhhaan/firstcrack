import { isOpaqueNetworkError } from '@shared/lib/errorMessage';
import { useAuthStore } from '@shared/store/auth';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { deleteAccount } from '../api/deleteAccount';
import type { DeleteAccountErrorCode } from '../lib/deleteAccountError';
import { forgetAccountOnDevice } from '../lib/forgetAccountOnDevice';

/**
 * Deletes the signed-in account, then drops its records on this device, every cached query and the session.
 * `forgetRoasts` comes from the caller because roast records belong to another feature.
 * `remove` resolves the error code to show, or null once the account is gone.
 */
export const useDeleteAccount = (forgetRoasts: (userId: string) => Promise<void>) => {
    const queryClient = useQueryClient();
    const signOut = useAuthStore((s) => s.signOut);
    const mutation = useMutation({
        // The dialog shows the reason inline; a thrown error is a transport failure only.
        meta: { feature: 'account', rpc: 'delete_account', silentError: true },
        mutationFn: deleteAccount,
        // The session can end before the answer arrives, so remember whose records to remove.
        onMutate: () => useAuthStore.getState().user,
        onSuccess: async (code, _email, user) => {
            if (code) return;
            // Before sign-out, which can fail. The account is already gone either way.
            if (user) await Promise.allSettled([forgetAccountOnDevice(user.id, user.email), forgetRoasts(user.id)]);
            // The server already ended every session; this only clears the stored one.
            await signOut().catch(() => undefined);
            queryClient.clear();
        },
    });

    const remove = async (confirmEmail: string): Promise<DeleteAccountErrorCode | null> => {
        try {
            return await mutation.mutateAsync(confirmEmail);
        } catch (error) {
            // supabase-js wraps a failed fetch as FunctionsFetchError, whose text names no network.
            const name = (error as { name?: unknown } | null)?.name;
            return name === 'FunctionsFetchError' || isOpaqueNetworkError(error) ? 'network' : 'generic';
        }
    };

    return { remove, isPending: mutation.isPending };
};
