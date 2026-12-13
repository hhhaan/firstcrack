import { corsHeaders, jsonResponse } from '../_shared/auth.ts';
import { serveWithSentry } from '../_shared/sentry.ts';
import { verifySharedSecret } from '../_shared/webhook-auth.ts';
import { postSlack } from '../_shared/slack.ts';
import { type SignupRecord, signupMessage } from './message.ts';

/** Supabase Database Webhook payload for auth.users INSERT */
type DbWebhookPayload = {
    type?: string;
    table?: string;
    schema?: string;
    record?: SignupRecord;
};

serveWithSentry('notify-signup', async (req) => {
    if (req.method === 'OPTIONS') {
        return new Response('ok', { headers: corsHeaders });
    }

    if (req.method !== 'POST') {
        return jsonResponse({ error: 'Method not allowed' }, 405);
    }

    if (!verifySharedSecret(Deno.env.get('NOTIFY_ROAST_SECRET'), req.headers.get('x-webhook-secret'))) {
        console.error('[notify-signup] unauthorized');
        return jsonResponse({ error: 'Unauthorized' }, 401);
    }

    let payload: DbWebhookPayload;
    try {
        payload = await req.json();
    } catch {
        return jsonResponse({ error: 'Invalid JSON' }, 400);
    }

    if (payload.type && payload.type !== 'INSERT') {
        return jsonResponse({ ok: true, skipped: true });
    }

    const ok = await postSlack({ text: signupMessage(payload.record ?? {}) });
    if (!ok) {
        return jsonResponse({ error: 'Slack notify failed' }, 502);
    }

    return jsonResponse({ ok: true });
});
