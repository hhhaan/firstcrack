/**
 * POST /channel-connect
 * Body: { platform: 'naver'|'cafe24'|'shopify', credentials: {...}, displayName?: string }
 *
 * Validates credentials against the live platform API, then stores connection + secrets.
 * Secrets are written with service role only.
 *
 * The target connection id is always derived server-side from
 * (user_id, platform, shop_identifier) — never taken from the request body.
 * A client-supplied id would be used as the service-role key for the
 * `sales_channel_secrets` upsert and could overwrite another tenant's
 * credentials (issue #122).
 */
import {
    corsHeaders,
    getAuthenticatedUser,
    jsonResponse,
    resolveWorkspaceOwner,
    serviceClient,
} from '../_shared/auth.ts';
import { getAdapter } from '../_shared/channels/adapters.ts';
import { pickConnectCredentials } from '../_shared/channels/connect-credentials.ts';
import {
    type ConnectionUpsertClient,
    type ConnectionUpsertStep,
    upsertChannelConnection,
} from '../_shared/channels/connection-upsert.ts';
import type { ChannelSecrets, Platform } from '../_shared/channels/types.ts';
import { respondServerError, serveWithSentry } from '../_shared/sentry.ts';

const PLATFORMS = new Set(['naver', 'cafe24', 'shopify']);

const CONNECT_FAILURE_MESSAGES: Record<ConnectionUpsertStep, string> = {
    'load-connection': 'Failed to load connection',
    'load-secrets': 'Failed to load credentials',
    update: 'Failed to update connection',
    insert: 'Failed to create connection',
    'store-secrets': 'Failed to store credentials',
};

function validateCredentials(platform: Platform, credentials: ChannelSecrets): string | null {
    if (platform === 'naver') {
        if (!credentials.client_id || !credentials.client_secret) {
            return 'naver requires client_id and client_secret';
        }
    } else if (platform === 'shopify') {
        if (!credentials.shop || !credentials.access_token) {
            return 'shopify requires shop and access_token';
        }
    } else if (platform === 'cafe24') {
        // Cafe24 production connect is OAuth (cafe24-oauth-start / callback).
        return 'cafe24 requires OAuth — use cafe24-oauth-start';
    }
    return null;
}

serveWithSentry('channel-connect', async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

    const user = await getAuthenticatedUser(req);
    if (!user) return jsonResponse({ error: 'Unauthorized' }, 401);

    let body: {
        platform?: string;
        credentials?: ChannelSecrets;
        displayName?: string;
        /** Workspace owner to connect under; verified below, defaults to self. */
        workspaceOwnerId?: string;
    };
    try {
        body = await req.json();
    } catch {
        return jsonResponse({ error: 'Invalid JSON' }, 400);
    }

    const platform = body.platform as Platform;
    if (!platform || !PLATFORMS.has(platform)) {
        return jsonResponse({ error: 'platform must be naver | cafe24 | shopify' }, 400);
    }

    // Rows must be owned by the workspace owner or a member's workspace-scoped
    // list never sees them. Membership is verified server-side — an unverified
    // client-supplied owner id would be the same hole as issue #122.
    const ownerId = await resolveWorkspaceOwner(req, body.workspaceOwnerId, user.id);
    if (!ownerId) return jsonResponse({ error: 'Forbidden' }, 403);
    if (!body.credentials || typeof body.credentials !== 'object') {
        return jsonResponse({ error: 'credentials required' }, 400);
    }

    // Filter the *request body* only — adapter-minted tokens are merged in below.
    const credentials = pickConnectCredentials(platform, body.credentials);

    const credErr = validateCredentials(platform, credentials);
    if (credErr) return jsonResponse({ error: credErr }, 400);

    const adapter = getAdapter(platform);
    let shopIdentifier: string;
    let displayName: string;
    let secretsToStore: ChannelSecrets = { ...credentials };

    try {
        const test = await adapter.testConnection(credentials);
        shopIdentifier = test.shopIdentifier;
        displayName = body.displayName?.trim() || test.displayName;

        // Persist refreshed tokens if adapter minted any during test
        const refreshed = await adapter.refreshAuth(credentials);
        if (refreshed) secretsToStore = { ...secretsToStore, ...refreshed };

        // Naver: store access_token from a second exchange so first sync is fast
        if (platform === 'naver') {
            const again = await adapter.refreshAuth(secretsToStore);
            if (again) secretsToStore = { ...secretsToStore, ...again };
        }
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error('[channel-connect] test failed', platform, msg);
        return jsonResponse({ error: 'Connection test failed' }, 400);
    }

    // Upsert connection by (workspace owner, platform, shop_identifier); stored secrets are merged.
    const upserted = await upsertChannelConnection(serviceClient() as unknown as ConnectionUpsertClient, {
        ownerId,
        platform,
        shopIdentifier,
        displayName,
        secrets: secretsToStore,
    });
    if (!upserted.ok) {
        console.error('[channel-connect]', upserted.step, upserted.error);
        return respondServerError(
            'channel-connect',
            CONNECT_FAILURE_MESSAGES[upserted.step],
            upserted.error ?? new Error(upserted.step),
            { platform },
        );
    }

    return jsonResponse({
        connection: {
            id: upserted.connectionId,
            platform,
            shop_identifier: shopIdentifier,
            display_name: displayName,
            status: 'active',
        },
    });
});
