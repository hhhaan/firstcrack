/**
 * One write path for a (re)connected sales channel: find the workspace owner's connection by
 * (platform, shop_identifier), mark it healthy or create it, then store its secrets.
 * Used by channel-connect, cafe24-oauth-confirm and cafe24-oauth-callback.
 */
import type { ChannelSecrets, Platform } from './types.ts';

type DbError = { message: string; code?: string };
type Result<T> = PromiseLike<{ data: T | null; error: DbError | null }>;

type FilterBuilder<T> = Result<T> & {
    eq: (column: string, value: unknown) => FilterBuilder<T>;
    maybeSingle: () => Result<T>;
};

export type ConnectionUpsertClient = {
    from: (table: string) => {
        select: (columns: string) => FilterBuilder<Record<string, unknown>>;
        update: (values: Record<string, unknown>) => FilterBuilder<unknown>;
        insert: (values: Record<string, unknown>) => {
            select: (columns: string) => { single: () => Result<{ id: string }> };
        };
        upsert: (values: Record<string, unknown>) => Result<unknown>;
    };
};

export type ConnectionUpsertStep = 'load-connection' | 'load-secrets' | 'update' | 'insert' | 'store-secrets';

export type ConnectionUpsertResult =
    | { ok: true; connectionId: string }
    | { ok: false; step: ConnectionUpsertStep; error: DbError | null };

export async function upsertChannelConnection(
    admin: ConnectionUpsertClient,
    args: {
        ownerId: string;
        platform: Platform;
        shopIdentifier: string;
        displayName: string;
        secrets: ChannelSecrets;
        now?: string;
    },
): Promise<ConnectionUpsertResult> {
    const { ownerId, platform, shopIdentifier, displayName } = args;
    const now = args.now ?? new Date().toISOString();
    let secrets = args.secrets;

    const { data: existing, error: existingError } = await admin
        .from('sales_channel_connections')
        .select('id')
        .eq('user_id', ownerId)
        .eq('platform', platform)
        .eq('shop_identifier', shopIdentifier)
        .maybeSingle();
    if (existingError) return { ok: false, step: 'load-connection', error: existingError };

    let connectionId: string;
    const existingId = typeof existing?.id === 'string' ? existing.id : null;
    if (existingId) {
        connectionId = existingId;

        // A reconnect submits only what it has (a retyped token, a fresh OAuth grant). The secrets
        // upsert replaces the whole jsonb, so merge over what is stored — otherwise an omitted field
        // such as `webhook_secret` is wiped and every later webhook fails verification.
        // Clearing a stored secret therefore requires disconnect + reconnect.
        const { data: stored, error: storedError } = await admin
            .from('sales_channel_secrets')
            .select('credentials')
            .eq('connection_id', connectionId)
            .maybeSingle();
        if (storedError) return { ok: false, step: 'load-secrets', error: storedError };
        // Drop keys sent as `undefined` (e.g. Cafe24's optional shop_no) so they do not erase stored values.
        const patch = Object.fromEntries(Object.entries(secrets).filter(([, value]) => value !== undefined));
        if (stored?.credentials) secrets = { ...(stored.credentials as ChannelSecrets), ...patch };

        const { error } = await admin
            .from('sales_channel_connections')
            .update({
                display_name: displayName,
                shop_identifier: shopIdentifier,
                status: 'active',
                last_error: null,
                consecutive_failures: 0,
                updated_at: now,
            })
            .eq('id', connectionId)
            .eq('user_id', ownerId);
        if (error) return { ok: false, step: 'update', error };
    } else {
        const { data: created, error } = await admin
            .from('sales_channel_connections')
            .insert({
                user_id: ownerId,
                platform,
                shop_identifier: shopIdentifier,
                display_name: displayName,
                status: 'active',
            })
            .select('id')
            .single();
        if (error || !created) return { ok: false, step: 'insert', error };
        connectionId = created.id;
    }

    const { error: secretErr } = await admin.from('sales_channel_secrets').upsert({
        connection_id: connectionId,
        credentials: secrets,
        updated_at: now,
    });
    if (secretErr) return { ok: false, step: 'store-secrets', error: secretErr };

    return { ok: true, connectionId };
}
