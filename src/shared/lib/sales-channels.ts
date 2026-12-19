/**
 * The one list of connected sales channels in the app. Every screen that lists channels, and every
 * per-channel rule, reads from here. Must match the server list in
 * `supabase/functions/_shared/channels/platforms.ts` (platforms.test.ts checks it).
 * No imports, so the server test can read this file too.
 */
export const SALES_CHANNELS = {
    naver: { matchKeyPrefix: 'NV', labelSheet: true, multiTracking: false },
    cafe24: { matchKeyPrefix: 'C24', labelSheet: true, multiTracking: false },
    shopify: { matchKeyPrefix: 'SH', labelSheet: true, multiTracking: true },
} as const satisfies Record<string, SalesChannelInfo>;

export interface SalesChannelInfo {
    /** Label sheet match key prefix (`NV-<order number>`); letters keep carrier programs from rounding. */
    matchKeyPrefix: string;
    /** Recipients readable for the parcel label sheet. */
    labelSheet: boolean;
    /** Several tracking numbers on one shipment (split boxes); otherwise only the main box reaches the channel. */
    multiTracking: boolean;
}

export type ChannelPlatform = keyof typeof SALES_CHANNELS;

export const CHANNEL_PLATFORMS = Object.keys(SALES_CHANNELS) as ChannelPlatform[];

export const isChannelPlatform = (value: string): value is ChannelPlatform => Object.prototype.hasOwnProperty.call(SALES_CHANNELS, value);

/** Info for a known channel; `undefined` for `manual` or an unknown value. */
export const salesChannelInfo = (platform: string): SalesChannelInfo | undefined =>
    isChannelPlatform(platform) ? SALES_CHANNELS[platform] : undefined;
