import { corsHeaders, getAuthenticatedUser, jsonResponse, resolveWorkspaceOwner } from '../_shared/auth.ts';
import { isValidUserId, presignDownloadUrl } from '../_shared/r2.ts';
import { captureEdgeException, serveWithSentry } from '../_shared/sentry.ts';

const PROFILE_OWNER_RE = /^profiles\/([0-9a-f-]{36})\//i;

serveWithSentry('get-download-url', async (req) => {
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders });
    }

    if (req.method !== 'POST') {
        return jsonResponse({ error: 'Method not allowed' }, 405);
    }

    const user = await getAuthenticatedUser(req);
    if (!user) {
        return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    let body: { key?: string };
    try {
        body = await req.json();
    } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }

    const key = body.key?.trim();
    if (!key) {
        return jsonResponse({ error: 'Invalid key' }, 400);
    }

    const ownerMatch = key.match(PROFILE_OWNER_RE);
    const ownerUserId = ownerMatch?.[1];
    if (!ownerUserId || !isValidUserId(ownerUserId)) {
        return jsonResponse({ error: 'Invalid key' }, 400);
    }

    // Members reach the owner's curves; a failed access check is reported, then answered 403.
    if ((await resolveWorkspaceOwner(req, ownerUserId, user.id)) !== ownerUserId) {
        return jsonResponse({ error: 'Forbidden' }, 403);
    }

    try {
        const url = await presignDownloadUrl(ownerUserId, key);
        return jsonResponse({ url });
    } catch (err) {
        if (err instanceof Error && err.message === 'Forbidden') {
            return jsonResponse({ error: 'Forbidden' }, 403);
        }
        console.error('[get-download-url]', err);
        await captureEdgeException(err, { function: 'get-download-url', status: 500 });
        return jsonResponse({ error: 'Failed to generate download URL' }, 500);
    }
});
