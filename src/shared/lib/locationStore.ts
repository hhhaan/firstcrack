import { settingsDelete, settingsGet, settingsSet } from './settings-store';

/** Older versions stored one location for the whole device. */
const LEGACY_KEY = 'roastery.location';
const keyOf = (userId: string) => `${LEGACY_KEY}.${userId}`;

export interface RoasteryLocation {
    lat: number;
    lng: number;
}

export const parseLocationString = (str: string): RoasteryLocation | null => {
    const [rawLat, rawLng] = str.split(',');
    const lat = parseFloat(rawLat?.trim());
    const lng = parseFloat(rawLng?.trim());
    return !Number.isNaN(lat) && !Number.isNaN(lng) ? { lat, lng } : null;
};

export const locationStore = {
    /** The first account to read after the update takes over the device-wide location. */
    get: async (userId: string): Promise<RoasteryLocation | undefined> => {
        if (!userId) return undefined;
        const own = await settingsGet<RoasteryLocation>(keyOf(userId));
        if (own) return own;
        const legacy = await settingsGet<RoasteryLocation>(LEGACY_KEY);
        if (!legacy) return undefined;
        try {
            await settingsSet(keyOf(userId), legacy, { throwOnError: true });
        } catch {
            // settings-store reports it. Keep the old key so the next read tries again.
            return legacy;
        }
        await settingsDelete(LEGACY_KEY);
        return legacy;
    },
    set: async (userId: string, loc: RoasteryLocation) => {
        await settingsSet(keyOf(userId), loc);
    },
    /** Account deletion. An unclaimed device-wide value may be this account's, so it goes too. */
    forget: async (userId: string) => {
        await settingsDelete(keyOf(userId));
        await settingsDelete(LEGACY_KEY);
    },
};
