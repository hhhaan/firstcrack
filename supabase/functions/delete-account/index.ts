import type { SupabaseClient } from 'npm:@supabase/supabase-js@2';
import { getAuthenticatedUser, serviceClient } from '../_shared/auth.ts';
import { captureEdgeException, serveWithSentry } from '../_shared/sentry.ts';
import {
    type DeleteAccountBlocker,
    handleDeleteAccount,
    isSubscriptionRunning,
    type SubscriptionRow,
} from './handler.ts';
import { r2UserDeleter } from './r2.ts';

const FUNCTION_NAME = 'delete-account';

const findBlocker = async (client: SupabaseClient, userId: string): Promise<DeleteAccountBlocker | null> => {
    const { data: subscriptions, error: subscriptionError } = await client
        .from('subscriptions')
        .select('status, current_period_end, ends_at')
        .eq('user_id', userId);
    if (subscriptionError) throw subscriptionError;
    const now = Date.now();
    if ((subscriptions as SubscriptionRow[] | null)?.some((row) => isSubscriptionRunning(row, now))) {
        return 'active_subscription';
    }

    // Workspace rows belong to the owner, so deleting an owner removes the team's data too.
    const { data: orgs, error: orgError } = await client.from('organizations').select('id').eq('owner_id', userId);
    if (orgError) throw orgError;
    const orgIds = (orgs ?? []).map((org: { id: string }) => org.id);
    if (orgIds.length > 0) {
        const { count, error: memberError } = await client
            .from('organization_members')
            .select('user_id', { count: 'exact', head: true })
            .in('org_id', orgIds)
            .neq('user_id', userId);
        if (memberError) throw memberError;
        if ((count ?? 0) > 0) return 'team_has_members';
    }
    return null;
};

/** 1,000 entries per listing: this stops a runaway loop far past any real account. */
const MAX_STORAGE_LIST_ROUNDS = 200;

/**
 * Storage folders are virtual: listing `{userId}` returns files and subfolders (id null).
 * Lists again after each round until the path is empty, so a full page of folders does not
 * hide the entries after it.
 */
const removeStorageFolder = async (client: SupabaseClient, bucket: string, path: string): Promise<number> => {
    let removed = 0;
    for (let round = 0; round < MAX_STORAGE_LIST_ROUNDS; round++) {
        const { data, error } = await client.storage.from(bucket).list(path, { limit: 1000 });
        if (error) throw error;
        const entries = data ?? [];
        if (entries.length === 0) return removed;
        for (const folder of entries.filter((entry) => entry.id === null)) {
            removed += await removeStorageFolder(client, bucket, `${path}/${folder.name}`);
        }
        const files = entries.filter((entry) => entry.id !== null).map((entry) => `${path}/${entry.name}`);
        if (files.length > 0) {
            const { error: removeError } = await client.storage.from(bucket).remove(files);
            if (removeError) throw removeError;
            removed += files.length;
        }
    }
    throw new Error(`Storage path still listed entries after the round limit: ${bucket}`);
};

const deleteStorageObjects = async (client: SupabaseClient, userId: string): Promise<number> => {
    const { data: buckets, error } = await client.storage.listBuckets();
    if (error) throw error;
    let removed = 0;
    for (const bucket of buckets ?? []) removed += await removeStorageFolder(client, bucket.id, userId);
    return removed;
};

const clearBlockingRows = async (client: SupabaseClient, userId: string): Promise<void> => {
    for (const table of ['machine_connection_logs', 'billing_customers', 'polar_subscription_state']) {
        const { error } = await client.from(table).delete().eq('user_id', userId);
        if (error) throw error;
    }

    // roast_profiles.source_session_id is ON DELETE RESTRICT. A profile of another owner can still point at
    // this account's roast from before 20261224030000, and it cannot exist without that roast.
    // In batches: PostgREST caps a read at 1000 rows, and the ids travel in the URL.
    for (;;) {
        const { data: foreignProfiles, error: lookupError } = await client
            .from('roast_profiles')
            .select('id, roast_sessions!roast_profiles_source_session_id_fkey!inner(user_id)')
            .eq('roast_sessions.user_id', userId)
            .neq('user_id', userId)
            .limit(100);
        if (lookupError) throw lookupError;
        if (!foreignProfiles?.length) return;
        const { data: deleted, error } = await client
            .from('roast_profiles')
            .delete()
            .in(
                'id',
                foreignProfiles.map((profile) => profile.id),
            )
            .select('id');
        if (error) throw error;
        // Every round must make progress, or the same rows would be listed forever.
        if (!deleted?.length) throw new Error('Foreign roast profiles were listed but none was deleted');
    }
};

serveWithSentry(FUNCTION_NAME, (req) => {
    const client = serviceClient();
    return handleDeleteAccount(req, {
        authenticate: async (request) => {
            const user = await getAuthenticatedUser(request);
            return user ? { id: user.id, email: user.email ?? null } : null;
        },
        findBlocker: (userId) => findBlocker(client, userId),
        deleteR2Objects: r2UserDeleter((name) => Deno.env.get(name)),
        deleteStorageObjects: (userId) => deleteStorageObjects(client, userId),
        clearBlockingRows: (userId) => clearBlockingRows(client, userId),
        deleteAuthUser: async (userId) => {
            // Hard delete: a soft delete keeps the auth row, so nothing would cascade.
            const { error } = await client.auth.admin.deleteUser(userId, false);
            if (error) throw error;
        },
        reportError: (error, stage) =>
            captureEdgeException(error, { function: FUNCTION_NAME, status: 500, extra: { stage } }),
    });
});
