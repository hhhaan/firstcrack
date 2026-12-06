import type { ChannelPlatform } from '@entities/sales-channel';
import { z } from 'zod';

const trimmed = z.string().trim();

const connectChannelFormShape = z.object({
    displayName: trimmed,
    clientId: trimmed,
    clientSecret: trimmed,
    shop: trimmed,
    accessToken: trimmed,
    webhookSecret: trimmed,
    mallId: trimmed,
});

export type ConnectChannelForm = z.infer<typeof connectChannelFormShape>;

/** Cafe24 is OAuth: only the mall id is typed in, never a token. */
const REQUIRED_FIELDS: Record<ChannelPlatform, readonly (keyof ConnectChannelForm)[]> = {
    naver: ['clientId', 'clientSecret'],
    shopify: ['shop', 'accessToken'],
    cafe24: ['mallId'],
};

export const emptyConnectChannelForm: ConnectChannelForm = {
    displayName: '',
    clientId: '',
    clientSecret: '',
    shop: '',
    accessToken: '',
    webhookSecret: '',
    mallId: '',
};

/** Parsed output is trimmed; blank fields of other platforms are ignored. */
export const buildConnectChannelSchema = (platform: ChannelPlatform, t: (key: string) => string) =>
    connectChannelFormShape.superRefine((values, ctx) => {
        for (const field of REQUIRED_FIELDS[platform]) {
            if (!values[field]) {
                ctx.addIssue({ code: z.ZodIssueCode.custom, path: [field], message: t('orders.channel.errRequired') });
            }
        }
    });
