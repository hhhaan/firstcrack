import { parseLocationString } from '@shared/lib/locationStore';
import { z } from 'zod';

/** Empty keeps the stored location; otherwise it must be "lat, lng" within range. */
const isStorableLocation = (value: string) => {
    if (!value.trim()) return true;
    const coords = parseLocationString(value);
    return coords != null && Math.abs(coords.lat) <= 90 && Math.abs(coords.lng) <= 180;
};

export const buildAccountProfileSchema = (t: (key: string) => string) =>
    z.object({
        displayName: z.string().trim().min(1, t('settings.tabs.account.displayNameRequired')),
        businessName: z.string().trim(),
        businessRegNumber: z.string().trim(),
        location: z.string().refine(isStorableLocation),
    });

export type AccountProfileValues = z.infer<ReturnType<typeof buildAccountProfileSchema>>;
