import { describe, expect, it } from 'vitest';
import { type ConnectionUpsertClient, upsertChannelConnection } from './connection-upsert.ts';

type Op = { table: string; kind: 'select' | 'update' | 'insert' | 'upsert'; values?: Record<string, unknown> };
type Reply = { data: unknown; error: { message: string } | null };

function mockAdmin(replies: Partial<Record<string, Reply>>): { admin: ConnectionUpsertClient; ops: Op[] } {
    const ops: Op[] = [];
    const reply = (op: Op): Reply => replies[`${op.table}:${op.kind}`] ?? { data: null, error: null };
    const filter = (op: Op) => {
        const builder = {
            eq: () => builder,
            maybeSingle: () => Promise.resolve(reply(op)),
            // biome-ignore lint/suspicious/noThenProperty: mimics a PostgREST thenable builder
            then: (resolve: (r: Reply) => unknown) => Promise.resolve(reply(op)).then(resolve),
        };
        return builder;
    };
    const admin = {
        from: (table: string) => ({
            select: () => {
                const op: Op = { table, kind: 'select' };
                ops.push(op);
                return filter(op);
            },
            update: (values: Record<string, unknown>) => {
                const op: Op = { table, kind: 'update', values };
                ops.push(op);
                return filter(op);
            },
            insert: (values: Record<string, unknown>) => {
                const op: Op = { table, kind: 'insert', values };
                ops.push(op);
                return { select: () => ({ single: () => Promise.resolve(reply(op)) }) };
            },
            upsert: (values: Record<string, unknown>) => {
                const op: Op = { table, kind: 'upsert', values };
                ops.push(op);
                return Promise.resolve(reply(op));
            },
        }),
    } as unknown as ConnectionUpsertClient;
    return { admin, ops };
}

const args = {
    ownerId: 'owner',
    platform: 'cafe24' as const,
    shopIdentifier: 'demo',
    displayName: 'Demo',
    secrets: { access_token: 'new-token', refresh_token: 'new-refresh' },
    now: '2026-12-20T00:00:00Z',
};

describe('upsertChannelConnection', () => {
    it('keeps stored secrets such as webhook_secret on reconnect', async () => {
        const { admin, ops } = mockAdmin({
            'sales_channel_connections:select': { data: { id: 'conn' }, error: null },
            'sales_channel_secrets:select': {
                data: { credentials: { access_token: 'old', webhook_secret: 'hook' } },
                error: null,
            },
        });
        expect(await upsertChannelConnection(admin, args)).toEqual({ ok: true, connectionId: 'conn' });
        const stored = ops.find((op) => op.kind === 'upsert');
        expect(stored?.values).toEqual({
            connection_id: 'conn',
            credentials: { access_token: 'new-token', refresh_token: 'new-refresh', webhook_secret: 'hook' },
            updated_at: args.now,
        });
        expect(ops.find((op) => op.kind === 'update')?.values).toMatchObject({ status: 'active', last_error: null });
    });

    it('keeps a stored secret when the reconnect sends it as undefined', async () => {
        const { admin, ops } = mockAdmin({
            'sales_channel_connections:select': { data: { id: 'conn' }, error: null },
            'sales_channel_secrets:select': {
                data: { credentials: { access_token: 'old', shop_no: 7 } },
                error: null,
            },
        });
        await upsertChannelConnection(admin, { ...args, secrets: { ...args.secrets, shop_no: undefined } });
        expect(ops.find((op) => op.kind === 'upsert')?.values?.credentials).toEqual({
            access_token: 'new-token',
            refresh_token: 'new-refresh',
            shop_no: 7,
        });
    });

    it('creates a connection when none exists', async () => {
        const { admin, ops } = mockAdmin({
            'sales_channel_connections:insert': { data: { id: 'new' }, error: null },
        });
        expect(await upsertChannelConnection(admin, args)).toEqual({ ok: true, connectionId: 'new' });
        expect(ops.find((op) => op.kind === 'upsert')?.values?.credentials).toEqual(args.secrets);
    });

    it.each([
        ['sales_channel_connections:select', 'load-connection'],
        ['sales_channel_secrets:select', 'load-secrets'],
    ])('stops before writing when %s fails', async (key, step) => {
        const { admin, ops } = mockAdmin({
            'sales_channel_connections:select': { data: { id: 'conn' }, error: null },
            [key]: { data: null, error: { message: 'boom' } },
        });
        expect(await upsertChannelConnection(admin, args)).toEqual({ ok: false, step, error: { message: 'boom' } });
        expect(ops.every((op) => op.kind === 'select')).toBe(true);
    });

    it('reports a failed secrets write', async () => {
        const { admin } = mockAdmin({
            'sales_channel_connections:insert': { data: { id: 'new' }, error: null },
            'sales_channel_secrets:upsert': { data: null, error: { message: 'denied' } },
        });
        expect(await upsertChannelConnection(admin, args)).toMatchObject({ ok: false, step: 'store-secrets' });
    });
});
