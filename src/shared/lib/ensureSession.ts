import { logger } from './logger';
import { supabase } from './supabase';

/** Auth could not reach the server (offline, deadline): the stored session is kept and may still be valid. */
const isTransientAuthError = (error: unknown): boolean =>
    (error as { name?: unknown } | null | undefined)?.name === 'AuthRetryableFetchError';

/**
 * Best-effort session revival before an important write.
 * getSession() already refreshes an expired access token; refreshSession() is the
 * second chance when the auto-refresh timer was missed (sleep / long background).
 * Returns false only when the session is truly dead (refresh token revoked).
 * Throws the auth error when the refresh only failed to reach the server, so a slow or
 * offline link is reported as a network failure, not as an expired session.
 */
export async function ensureSession(): Promise<boolean> {
    let transient: unknown = null;
    try {
        const { data, error } = await supabase.auth.getSession();
        if (data.session) return true;
        if (isTransientAuthError(error)) transient = error;
        const { data: refreshed, error: refreshError } = await supabase.auth.refreshSession();
        if (refreshed.session) return true;
        if (isTransientAuthError(refreshError)) transient = refreshError;
    } catch (err) {
        logger.capture(err, { scope: 'ensureSession' });
        return false;
    }
    if (transient) throw transient;
    return false;
}
