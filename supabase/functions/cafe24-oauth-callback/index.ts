/**
 * GET /cafe24-oauth-callback?code=&state=
 * Public (Cafe24 browser redirect). Exchanges code, then parks the grant until cafe24-oauth-confirm.
 * An app version without the confirm step still connects here directly.
 */
import { serviceClient } from '../_shared/auth.ts';
import { cafe24Adapter } from '../_shared/channels/cafe24.ts';
import {
    assertCafe24Scopes,
    cafe24RedirectUri,
    exchangeCafe24Code,
    normalizeScopes,
    tokenExpiresAtMs,
    verifyCafe24OAuthState,
} from '../_shared/channels/cafe24-oauth.ts';
import { type ConnectionUpsertClient, upsertChannelConnection } from '../_shared/channels/connection-upsert.ts';
import { escapeHtml } from '../_shared/html.ts';
import { captureEdgeException, serveWithSentry } from '../_shared/sentry.ts';

const PENDING_TTL_MS = 10 * 60 * 1000;

const newCode = (): string =>
    String(crypto.getRandomValues(new Uint32Array(1))[0] % 1_000_000).padStart(6, '0');

/** Plain text, because the default functions domain does not render HTML and the code must stay readable. */
function codePage(mall: string, email: string, code: string): Response {
    return new Response(
        `First Crack 확인 코드: ${code}

쇼핑몰: ${mall}
연결을 요청한 First Crack 계정: ${email}

이 계정이 본인 것이면 First Crack 앱에 코드를 입력하세요. 코드는 10분 뒤 만료됩니다.

직접 시작한 연결이 아니면 이 창을 닫으세요. 코드를 알려주면 상대방이 이 쇼핑몰의 주문을 볼 수 있습니다.
`,
        {
            headers: {
                'Content-Type': 'text/plain; charset=utf-8',
                'Cache-Control': 'no-store',
                'X-Content-Type-Options': 'nosniff',
            },
        },
    );
}

/** A tampered/expired state is a rejected caller, not a bug — same class as a 401. */
const STATE_REJECT_RE = /invalid state|state expired|state secret/i;

function htmlPage(title: string, body: string, ok: boolean): Response {
    const color = ok ? '#1a7f37' : '#c0392b';
    const safeTitle = escapeHtml(title);
    const safeBody = escapeHtml(body);
    const doc = `<!DOCTYPE html>
<html lang="ko"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1"/>
<title>${safeTitle}</title>
<style>
  body{font-family:system-ui,sans-serif;display:flex;min-height:100vh;align-items:center;justify-content:center;margin:0;background:#faf8f5;color:#2c1810}
  .card{max-width:28rem;padding:2rem;border-radius:1rem;background:#fff;box-shadow:0 8px 32px rgba(78,50,23,.06);text-align:center}
  h1{font-size:1.15rem;font-weight:600;color:${color};margin:0 0 .75rem}
  p{font-size:.9rem;line-height:1.5;color:#5c4a3a;margin:0}
</style></head>
<body><div class="card"><h1>${safeTitle}</h1><p>${safeBody}</p></div></body></html>`;
    return new Response(doc, {
        status: ok ? 200 : 400,
        headers: { 'Content-Type': 'text/html; charset=utf-8' },
    });
}

serveWithSentry('cafe24-oauth-callback', async (req) => {
    if (req.method === 'OPTIONS') {
        return new Response('ok', {
            headers: {
                'Access-Control-Allow-Origin': '*',
                'Access-Control-Allow-Methods': 'GET, OPTIONS',
            },
        });
    }
    if (req.method !== 'GET') {
        return htmlPage('오류', 'Method not allowed', false);
    }

    const url = new URL(req.url);
    const code = url.searchParams.get('code') ?? '';
    const stateRaw = url.searchParams.get('state') ?? '';
    const errParam = url.searchParams.get('error');
    if (errParam) {
        return htmlPage('연결 취소', `카페24 권한 동의가 취소되었습니다. (${errParam})`, false);
    }
    if (!code || !stateRaw) {
        return htmlPage('오류', 'code 또는 state가 없습니다.', false);
    }

    try {
        const state = await verifyCafe24OAuthState(stateRaw);
        const redirectUri = cafe24RedirectUri();
        const token = await exchangeCafe24Code(state.mallId, code, redirectUri);
        if (!token.access_token) throw new Error('missing access_token');
        if (!token.refresh_token) throw new Error('missing refresh_token — re-authorize with offline access');

        assertCafe24Scopes(token.scopes);

        const secrets = {
            mall_id: state.mallId,
            access_token: token.access_token,
            refresh_token: token.refresh_token,
            token_expires_at: tokenExpiresAtMs(token),
            shop_no: token.shop_no != null ? token.shop_no : undefined,
            scopes: normalizeScopes(token.scopes),
        };

        const test = await cafe24Adapter.testConnection(secrets);
        const shopIdentifier = (test.shopIdentifier || state.mallId).toLowerCase();
        const displayName = state.displayName?.trim() || test.displayName || shopIdentifier;

        // Workspace owner, not the acting user: rows owned by auth.uid() are
        // invisible to a member's workspace-scoped list (RLS is
        // has_workspace_access(user_id)). Membership was verified in
        // cafe24-oauth-start before the state was HMAC-signed.
        const ownerId = state.ownerId ?? state.userId;

        if (state.confirm) {
            const admin = serviceClient();
            const { data: starter, error: starterError } = await admin.auth.admin.getUserById(state.userId);
            if (starterError || !starter.user?.email) throw new Error('requesting account not found');
            const confirmCode = newCode();
            const { error } = await admin.from('cafe24_oauth_pending').upsert({
                id: state.nonce,
                user_id: state.userId,
                owner_id: ownerId,
                shop_identifier: shopIdentifier,
                display_name: displayName,
                credentials: secrets,
                code: confirmCode,
                attempts: 0,
                expires_at: new Date(Date.now() + PENDING_TTL_MS).toISOString(),
            });
            if (error) throw new Error(`pending connection: ${error.message}`);
            return codePage(shopIdentifier, starter.user.email, confirmCode);
        }

        // Same write path as channel-connect: a reconnect keeps stored secrets such as webhook_secret.
        const upserted = await upsertChannelConnection(serviceClient() as unknown as ConnectionUpsertClient, {
            ownerId,
            platform: 'cafe24',
            shopIdentifier,
            displayName,
            secrets,
        });
        if (!upserted.ok) throw new Error(upserted.error?.message ?? `connection ${upserted.step} failed`);

        return htmlPage(
            '카페24 연결 완료',
            'First Crack 앱으로 돌아가면 채널이 활성화됩니다. 이 창을 닫아도 됩니다.',
            true,
        );
    } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        console.error('[cafe24-oauth-callback]', msg);
        if (!STATE_REJECT_RE.test(msg)) {
            await captureEdgeException(e, { function: 'cafe24-oauth-callback' });
        }
        return htmlPage('연결 실패', msg.slice(0, 400), false);
    }
});
