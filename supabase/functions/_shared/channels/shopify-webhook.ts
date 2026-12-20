/**
 * Shopify webhook topic routing. Pure TS — no Deno globals.
 *
 * A valid HMAC only proves the request came from Shopify; it says nothing about
 * *what* was delivered. Without a topic check every signed payload (GDPR
 * requests, product updates, app lifecycle) is parsed as an order.
 * Fail closed: anything not explicitly listed is ignored.
 */
import { sha256Hex } from '../crypto.ts';

export type ShopifyTopicKind = 'order' | 'uninstall' | 'ignore';

/** Topics whose payload is a full Order object. */
const ORDER_TOPICS = new Set([
    'orders/create',
    'orders/updated',
    'orders/paid',
    'orders/partially_fulfilled',
    'orders/fulfilled',
    'orders/cancelled',
    'orders/edited',
]);

/**
 * `orders/delete` carries only `{ id }` and GDPR topics carry no order at all —
 * both must be acknowledged (200) without touching the order tables.
 */
export function classifyShopifyTopic(topic: string | null): ShopifyTopicKind {
    const normalized = (topic ?? '').trim().toLowerCase();
    if (!normalized) return 'ignore';
    if (normalized === 'app/uninstalled') return 'uninstall';
    if (ORDER_TOPICS.has(normalized)) return 'order';
    return 'ignore';
}

/**
 * Idempotency key for `order_sync_runs.external_event_id`. X-Shopify-Webhook-Id is stable across
 * delivery retries; a delivery without it falls back to the body hash so a retry still dedupes.
 */
export async function shopifyWebhookEventKey(webhookId: string | null, rawBody: string): Promise<string> {
    const id = webhookId?.trim();
    return id || `shopify-body:${await sha256Hex(rawBody)}`;
}
