import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fakeSupabase, type Tables } from '../_shared/fake-supabase';

const state = vi.hoisted(() => ({
    client: null as unknown,
    handler: null as null | ((req: Request) => Promise<Response>),
    loadSecrets: vi.fn(),
    markShipped: vi.fn(),
}));

vi.mock('../_shared/auth.ts', () => ({
    corsHeaders: {},
    jsonResponse: (body: unknown, status = 200) => new Response(JSON.stringify(body), { status }),
    getAuthenticatedUser: async () => ({ id: 'owner' }),
    resolveWorkspaceOwner: async (_req: Request, requested: string, user: string) =>
        requested === user ? requested : null,
    serviceClient: () => state.client,
}));
vi.mock('../_shared/sentry.ts', () => ({
    captureEdgeException: async () => {},
    respondServerError: () => new Response('{"error":"server"}', { status: 500 }),
    serveWithSentry: (_name: string, handler: (req: Request) => Promise<Response>) => {
        state.handler = handler;
    },
}));
vi.mock('../_shared/channels/run-lock.ts', () => ({
    acquireDispatchRunLock: async () => ({ ok: true, runId: 'run' }),
    releaseRunLock: async () => {},
}));
vi.mock('../_shared/channels/secrets-session.ts', () => ({ loadSecretsSession: state.loadSecrets }));
vi.mock('../_shared/channels/adapters.ts', () => ({
    getAdapter: () => ({
        capabilities: { outboundDispatch: true },
        refreshAuth: async () => null,
        markShipped: state.markShipped,
    }),
}));

let tables: Tables;
const dispatch = async () => {
    const res = await state.handler?.(
        new Request('http://x', {
            method: 'POST',
            body: JSON.stringify({ orderId: 'order', carrier: 'cj', trackingNumber: '123456789012' }),
        }),
    );
    return { status: res?.status, body: await res?.json() };
};

beforeEach(async () => {
    await import('./index.ts');
    state.loadSecrets.mockReset().mockResolvedValue({ current: () => ({}), rotate: async () => {} });
    state.markShipped.mockReset().mockResolvedValue({ ok: true });
    tables = {
        orders: [
            {
                id: 'order',
                user_id: 'owner',
                connection_id: 'conn',
                platform: 'shopify',
                platform_order_id: 'p-1',
                status: 'paid',
                fulfilled_at: null,
                order_lines: [
                    { id: 'l1', user_id: 'owner', platform_line_id: 'mine', status: 'active' },
                    { id: 'l2', user_id: 'attacker', platform_line_id: 'planted', status: 'active' },
                ],
            },
        ],
        sales_channel_connections: [
            { id: 'conn', user_id: 'owner', platform: 'shopify', auto_fulfill_on_shipped: false },
        ],
        order_dispatches: [],
    };
    state.client = fakeSupabase(tables);
});

describe('order-dispatch ownership', () => {
    it('ships through the own connection and sends only own lines', async () => {
        expect((await dispatch()).status).toBe(200);
        expect(state.markShipped.mock.calls[0][1]).toMatchObject({ lines: [{ platformLineId: 'mine' }] });
    });

    it.each([
        ['another owner', { user_id: 'victim' }],
        ['another platform', { platform: 'cafe24' }],
    ])('refuses a connection of %s before reading its secrets', async (_name, change) => {
        Object.assign(tables.sales_channel_connections[0], change);
        expect(await dispatch()).toEqual({ status: 403, body: { error: 'Forbidden' } });
        expect(state.loadSecrets).not.toHaveBeenCalled();
        expect(state.markShipped).not.toHaveBeenCalled();
        expect(tables.order_dispatches).toHaveLength(0);
    });
});
