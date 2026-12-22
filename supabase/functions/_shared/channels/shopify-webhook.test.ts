import { describe, expect, it } from 'vitest';
import { classifyShopifyTopic, shopifyWebhookEventKey } from './shopify-webhook.ts';

describe('classifyShopifyTopic', () => {
    it('routes order topics', () => {
        expect(classifyShopifyTopic('orders/create')).toBe('order');
        expect(classifyShopifyTopic('ORDERS/Cancelled')).toBe('order');
    });

    it('routes app/uninstalled', () => {
        expect(classifyShopifyTopic('app/uninstalled')).toBe('uninstall');
    });

    it('fails closed on missing, GDPR, delete and unknown topics', () => {
        expect(classifyShopifyTopic(null)).toBe('ignore');
        expect(classifyShopifyTopic('')).toBe('ignore');
        expect(classifyShopifyTopic('orders/delete')).toBe('ignore');
        expect(classifyShopifyTopic('customers/redact')).toBe('ignore');
        expect(classifyShopifyTopic('shop/redact')).toBe('ignore');
        expect(classifyShopifyTopic('customers/data_request')).toBe('ignore');
        expect(classifyShopifyTopic('products/update')).toBe('ignore');
    });
});

describe('shopifyWebhookEventKey', () => {
    it('keeps the delivery id so retries of one delivery share a key', async () => {
        expect(await shopifyWebhookEventKey(' 0b5a-delivery ', '{}')).toBe('0b5a-delivery');
    });

    it('falls back to the body hash when the delivery id is missing', async () => {
        const a = await shopifyWebhookEventKey(null, '{"id":1}');
        expect(a).toMatch(/^shopify-body:[0-9a-f]{64}$/);
        expect(await shopifyWebhookEventKey('', '{"id":1}')).toBe(a);
        expect(await shopifyWebhookEventKey(null, '{"id":2}')).not.toBe(a);
    });
});
