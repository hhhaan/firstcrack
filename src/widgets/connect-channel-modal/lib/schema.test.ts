import { describe, expect, it } from 'vitest';
import { buildConnectChannelSchema, emptyConnectChannelForm } from './schema';

const t = (key: string) => key;

const issuePaths = (result: { success: boolean; error?: { issues: { path: (string | number)[] }[] } }) =>
    result.error?.issues.map((i) => i.path.join('.')) ?? [];

describe('buildConnectChannelSchema', () => {
    it('naver requires client id and secret', () => {
        const schema = buildConnectChannelSchema('naver', t);
        const empty = schema.safeParse(emptyConnectChannelForm);
        expect(empty.success).toBe(false);
        expect(issuePaths(empty)).toEqual(['clientId', 'clientSecret']);
        expect(empty.error?.issues[0]?.message).toBe('orders.channel.errRequired');

        const ok = schema.safeParse({ ...emptyConnectChannelForm, clientId: ' id ', clientSecret: 'secret' });
        expect(ok.success).toBe(true);
        expect(ok.data?.clientId).toBe('id');
    });

    it('shopify requires shop and access token, webhook secret optional', () => {
        const schema = buildConnectChannelSchema('shopify', t);
        expect(issuePaths(schema.safeParse(emptyConnectChannelForm))).toEqual(['shop', 'accessToken']);
        expect(
            schema.safeParse({ ...emptyConnectChannelForm, shop: 'a.myshopify.com', accessToken: 'tok' }).success,
        ).toBe(true);
    });

    it('cafe24 requires only the mall id', () => {
        const schema = buildConnectChannelSchema('cafe24', t);
        expect(issuePaths(schema.safeParse(emptyConnectChannelForm))).toEqual(['mallId']);
        expect(schema.safeParse({ ...emptyConnectChannelForm, mallId: 'yourmall' }).success).toBe(true);
    });

    it('rejects whitespace-only required values', () => {
        const schema = buildConnectChannelSchema('cafe24', t);
        expect(issuePaths(schema.safeParse({ ...emptyConnectChannelForm, mallId: '   ' }))).toEqual(['mallId']);
    });
});
