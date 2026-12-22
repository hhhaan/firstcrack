import { profileApi } from '@entities/profile';
import { type DeleteAccountErrorCode, mapDeleteAccountError } from '../lib/deleteAccountError';

/**
 * Deletes the signed-in account. Resolves null on success and an error code when the function
 * answered with a refusal or a failure (the function reports its own failures). Throws only
 * when no answer came back.
 */
export const deleteAccount = async (confirmEmail: string): Promise<DeleteAccountErrorCode | null> => {
    const result = await profileApi.requestDeletion(confirmEmail);
    return result ? mapDeleteAccountError(result.serverCode) : null;
};
