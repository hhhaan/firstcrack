import { supabase } from '@shared/lib/supabase';
import { type DeleteAccountErrorCode, mapDeleteAccountError } from '../lib/deleteAccountError';

/**
 * Asks `delete-account` to delete the signed-in account. Resolves null on success and an
 * error code when the function answered with a refusal or a failure (the function reports
 * its own failures). Throws only when no answer came back.
 */
export const deleteAccount = async (confirmEmail: string): Promise<DeleteAccountErrorCode | null> => {
    const { error } = await supabase.functions.invoke('delete-account', { body: { confirmEmail } });
    if (!error) return null;
    const response = (error as { context?: unknown }).context;
    if (!(response instanceof Response)) throw error;
    const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
    return mapDeleteAccountError(payload?.error);
};
