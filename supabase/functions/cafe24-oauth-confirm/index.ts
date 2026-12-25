/**
 * POST /cafe24-oauth-confirm
 * Body: { confirmId: string, code: string }
 * Auth: JWT of the user who called cafe24-oauth-start
 * Returns: { result: 'connected' | 'wrong_code' | 'expired' }
 *
 * The code was shown only in the browser that approved the grant, so typing it here proves that the approver
 * meant this account.
 */
import { corsHeaders, getAuthenticatedUser, jsonResponse, resolveWorkspaceOwner, serviceClient } from '../_shared/auth.ts';
import { type ConnectionUpsertClient, upsertChannelConnection } from '../_shared/channels/connection-upsert.ts';
import type { ChannelSecrets } from '../_shared/channels/types.ts';
import { respondServerError, serveWithSentry } from '../_shared/sentry.ts';

const FUNCTION_NAME = 'cafe24-oauth-confirm';
const UUID_RE = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i;

type Claim =
    | { result: 'wrong_code' | 'expired' }
    | {
          result: 'ok';
          owner_id: string;
          shop_identifier: string;
          display_name: string;
          credentials: ChannelSecrets;
      };

serveWithSentry(FUNCTION_NAME, async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

    const user = await getAuthenticatedUser(req);
    if (!user) return jsonResponse({ error: 'Unauthorized' }, 401);

    let body: { confirmId?: unknown; code?: unknown };
    try {
        body = await req.json();
    } catch {
        return jsonResponse({ error: 'Invalid JSON' }, 400);
    }
    const { confirmId, code } = body ?? {};
    if (typeof confirmId !== 'string' || !UUID_RE.test(confirmId) || typeof code !== 'string') {
        return jsonResponse({ error: 'confirmId and code required' }, 400);
    }

    const admin = serviceClient();
    const { data, error } = await admin.rpc('claim_cafe24_oauth_pending', {
        p_id: confirmId,
        p_user_id: user.id,
        p_code: code,
    });
    if (error) return respondServerError(FUNCTION_NAME, 'Failed to check the code', error);
    const claim = data as Claim;
    if (claim.result !== 'ok') return jsonResponse({ result: claim.result });

    // Checked again: the user may have left the workspace since cafe24-oauth-start.
    const ownerId = await resolveWorkspaceOwner(req, claim.owner_id, user.id);
    if (!ownerId) return jsonResponse({ error: 'Forbidden' }, 403);

    // Same write path as channel-connect: a reconnect keeps stored secrets such as webhook_secret.
    const upserted = await upsertChannelConnection(admin as unknown as ConnectionUpsertClient, {
        ownerId,
        platform: 'cafe24',
        shopIdentifier: claim.shop_identifier,
        displayName: claim.display_name,
        secrets: claim.credentials,
    });
    if (!upserted.ok) {
        return respondServerError(
            FUNCTION_NAME,
            'Failed to store the connection',
            upserted.error ?? new Error(upserted.step),
        );
    }
    return jsonResponse({ result: 'connected' });
});
