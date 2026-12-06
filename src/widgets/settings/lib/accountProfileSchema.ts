import { z } from 'zod';

export const buildAccountProfileSchema = (t: (key: string) => string) =>
    z.object({
        displayName: z.string().trim().min(1, t('settings.tabs.account.displayNameRequired')),
        businessName: z.string().trim(),
        businessRegNumber: z.string().trim(),
        location: z.string(),
    });

export type AccountProfileValues = z.infer<ReturnType<typeof buildAccountProfileSchema>>;
