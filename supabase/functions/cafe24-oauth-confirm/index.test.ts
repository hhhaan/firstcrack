import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase, type Tables } from '../_shared/fake-supabase';

const state = vi.hoisted(() => ({
    client: null as unknown,
    user: 'starter',
    access: true,
    handlers: {} as Record<string, (req: Request) => Promise<Response>>,
}));

vi.mock('../_shared/auth.ts', () => ({
    corsHeaders: {},
    jsonResponse: (body: unknown, status = 200) => new Response(JSON.stringify(body), { status }),
    getAuthenticatedUser: async () => ({ id: state.user }),
    resolveWorkspaceOwner: async (_req: Request, requested: string) => (state.access ? requested : null),
    serviceClient: () => state.client,
}));
vi.mock('../_shared/sentry.ts', () => ({
    captureEdgeException: async () => {},
    respondServerError: () => new Response('{"error":"server"}', { status: 500 }),
    serveWithSentry: (name: string, handler: (req: Request) => Promise<Response>) => {
        state.handlers[name] = handler;
    },
}));
vi.mock('../_shared/channels/cafe24.ts', () => ({
    cafe24Adapter: { testConnection: async () => ({ shopIdentifier: 'victim-mall', displayName: 'Victim Mall' }) },
}));

let tables: Tables;
let pending: Record<string, unknown> | null;

const post = async (name: string, body: unknown) => {
    const res = await state.handlers[name](new Request('http://x', { method: 'POST', body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
};

/** Starts as `starter` and lets another browser approve. Returns what each side sees. */
const approve = async () => {
    const { body } = await post('cafe24-oauth-start', { mallId: 'victim-mall', workspaceOwnerId: 'owner', confirm: true });
    const oauthState = new URL(body.authorizeUrl).searchParams.get('state') ?? '';
    const page = await state.handlers['cafe24-oauth-callback'](
        new Request(`http://x/?code=grant&state=${encodeURIComponent(oauthState)}`),
    );
    return { confirmId: body.confirmId as string, page: await page.text() };
};

beforeEach(async () => {
    vi.stubGlobal('Deno', { env: { get: () => 'https://project.example.test' } });
    vi.stubGlobal('fetch', async () => Response.json({ access_token: 'access', refresh_token: 'refresh' }));
    await import('../cafe24-oauth-start/index.ts');
    await import('../cafe24-oauth-callback/index.ts');
    await import('./index.ts');
    state.user = 'starter';
    state.access = true;
    pending = null;
    tables = { sales_channel_connections: [], sales_channel_secrets: [] };
    // Mirrors claim_cafe24_oauth_pending; supabase/tests/cafe24_oauth_pending.sql covers the real one.
    const fake = fakeSupabase(tables, (_name, args) => {
        if (!pending || pending.id !== args.p_id || pending.user_id !== args.p_user_id) return { result: 'expired' };
        if (pending.code !== args.p_code) return { result: 'wrong_code' };
        const row = pending;
        pending = null;
        return { ...row, result: 'ok' };
    });
    state.client = {
        ...fake,
        from: (table: string) =>
            Object.assign(fake.from(table), {
                upsert: async (row: Record<string, unknown>) => {
                    if (table === 'cafe24_oauth_pending') pending = row;
                    else tables[table].push(row);
                    return { data: null, error: null };
                },
            }),
        auth: { admin: { getUserById: async () => ({ data: { user: { email: 'starter@example.test' } }, error: null }) } },
    };
});
afterEach(() => vi.unstubAllGlobals());

describe('Cafe24 connection confirm', () => {
    it('connects only after the starter types the code from the approving browser', async () => {
        const { confirmId, page } = await approve();
        const code = /\b\d{6}\b/.exec(page)?.[0];
        expect(page).toContain('starter@example.test');
        expect(page).toContain('victim-mall');
        expect(tables.sales_channel_connections).toHaveLength(0);

        const wrong = code === '000000' ? '000001' : '000000';
        expect((await post('cafe24-oauth-confirm', { confirmId, code: wrong })).body).toEqual({ result: 'wrong_code' });
        expect(tables.sales_channel_connections).toHaveLength(0);

        expect((await post('cafe24-oauth-confirm', { confirmId, code })).body).toEqual({ result: 'connected' });
        expect(tables.sales_channel_connections).toMatchObject([
            { user_id: 'owner', platform: 'cafe24', shop_identifier: 'victim-mall' },
        ]);
        expect(tables.sales_channel_secrets).toMatchObject([{ credentials: { access_token: 'access' } }]);
        expect((await post('cafe24-oauth-confirm', { confirmId, code })).body).toEqual({ result: 'expired' });
    });

    it('refuses another user and a starter who left the workspace', async () => {
        const { confirmId, page } = await approve();
        const code = /\b\d{6}\b/.exec(page)?.[0];
        state.user = 'other';
        expect((await post('cafe24-oauth-confirm', { confirmId, code })).body).toEqual({ result: 'expired' });
        state.user = 'starter';
        state.access = false;
        expect((await post('cafe24-oauth-confirm', { confirmId, code })).status).toBe(403);
        expect(tables.sales_channel_connections).toHaveLength(0);
    });

    it('rejects a malformed request', async () => {
        expect((await post('cafe24-oauth-confirm', { confirmId: 'x', code: '123456' })).status).toBe(400);
    });

    it('refuses an app version without the confirm step, and a state it signed earlier', async () => {
        const start = await post('cafe24-oauth-start', { mallId: 'victim-mall', workspaceOwnerId: 'owner' });
        expect(start.body.error).toContain('Update First Crack');
        expect(start.body.authorizeUrl).toBeUndefined();

        const { signCafe24OAuthState } = await import('../_shared/channels/cafe24-oauth.ts');
        const old = await signCafe24OAuthState({
            userId: 'starter',
            ownerId: 'owner',
            mallId: 'victim-mall',
            nonce: 'n',
            exp: Date.now() + 60_000,
        });
        const page = await state.handlers['cafe24-oauth-callback'](
            new Request(`http://x/?code=grant&state=${encodeURIComponent(old)}`),
        );
        expect(page.status).toBe(400);
        expect(tables.sales_channel_connections).toHaveLength(0);
        expect(pending).toBeNull();
    });
});
