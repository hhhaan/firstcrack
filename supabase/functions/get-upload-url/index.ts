import { corsHeaders, getAuthenticatedUser, jsonResponse, resolveWorkspaceOwner } from '../_shared/auth.ts';
import { isValidSessionId, isValidUserId, MAX_CURVE_BYTES, presignUploadUrl } from '../_shared/r2.ts';
import { captureEdgeException, serveWithSentry } from '../_shared/sentry.ts';

serveWithSentry('get-upload-url', async (req) => {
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

    let body: { sessionId?: string; kind?: string; ownerUserId?: string; byteSize?: unknown };
    try {
        body = await req.json();
    } catch {
        return jsonResponse({ error: 'Invalid JSON body' }, 400);
    }

    const sessionId = body.sessionId?.trim();
    if (!sessionId || !isValidSessionId(sessionId)) {
        return jsonResponse({ error: 'Invalid sessionId' }, 400);
    }

    // 잘못된 kind를 profile로 흘리면 BBP 커브가 메인 프로파일 키를 덮어쓴다
    const kind = body.kind ?? 'profile';
    if (kind !== 'profile' && kind !== 'bbp') {
        return jsonResponse({ error: 'Invalid kind' }, 400);
    }

    const ownerUserId = (body.ownerUserId?.trim() || user.id);
    if (!isValidUserId(ownerUserId)) {
        return jsonResponse({ error: 'Invalid ownerUserId' }, 400);
    }

    // Older app versions send no size and still get a URL without a size limit.
    const byteSize = body.byteSize ?? undefined;
    if (byteSize !== undefined) {
        if (typeof byteSize !== 'number' || !Number.isSafeInteger(byteSize) || byteSize <= 0) {
            return jsonResponse({ error: 'Invalid byteSize' }, 400);
        }
        if (byteSize > MAX_CURVE_BYTES) {
            return jsonResponse({ error: 'Curve is too large' }, 413);
        }
    }

    // Members reach the owner's curves; a failed access check is reported, then answered 403.
    if ((await resolveWorkspaceOwner(req, ownerUserId, user.id)) !== ownerUserId) {
        return jsonResponse({ error: 'Forbidden' }, 403);
    }

    try {
        const url = await presignUploadUrl(ownerUserId, sessionId, kind, byteSize);
        return jsonResponse({ url });
    } catch (err) {
        console.error('[get-upload-url]', err);
        await captureEdgeException(err, { function: 'get-upload-url', status: 500 });
        return jsonResponse({ error: 'Failed to generate upload URL' }, 500);
    }
});
