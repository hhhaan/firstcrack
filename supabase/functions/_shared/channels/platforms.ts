/**
 * The one list of connected sales channels on the server, and what each can do.
 * Pure TS — no Deno / npm imports, so vitest and the client parity test can read it.
 *
 * Adding a channel: add it here, write its adapter (types.ts `ChannelAdapter`) and register it in
 * adapters.ts, add its column to carriers.ts, its status map, its connect and webhook handling,
 * and a migration for the `platform` CHECK constraints. The client list in
 * `src/shared/lib/sales-channels.ts` must match (platforms.test.ts checks it).
 */

export const PLATFORM_FEATURES = {
    naver: { webhooks: false, outboundDispatch: true, labelSheet: true, multiTracking: false },
    cafe24: { webhooks: true, outboundDispatch: true, labelSheet: true, multiTracking: false },
    shopify: { webhooks: true, outboundDispatch: true, labelSheet: true, multiTracking: true },
} as const satisfies Record<string, PlatformFeatures>;

export interface PlatformFeatures {
    /** Push ingest through `order-webhook`. */
    webhooks: boolean;
    /** Mark shipped through `order-dispatch`. */
    outboundDispatch: boolean;
    /** Recipients readable for the parcel label sheet (adapter has `fetchRecipients`). */
    labelSheet: boolean;
    /**
     * Several tracking numbers on one shipment (a split-box order). Shopify takes
     * `FulfillmentTrackingInput.numbers`; Smart Store takes one per product order and Cafe24 one
     * per shipment, so only the main box reaches those.
     */
    multiTracking: boolean;
}

export type Platform = keyof typeof PLATFORM_FEATURES;

export const PLATFORMS = Object.keys(PLATFORM_FEATURES) as Platform[];

export const isPlatform = (value: string): value is Platform => Object.prototype.hasOwnProperty.call(PLATFORM_FEATURES, value);
