import { useSyncExternalStore } from 'react';
import { createDevicePreference } from './device-preference';
import { settingsDelete, settingsGet } from './settings-store';

export const PRICING_FIXED_OVERHEADS_KEY = 'pricing.fixedOverheads';

export type StoredFixedOverhead = {
    id: string;
    name: string;
    amountPerKg: number;
};

const isItem = (v: unknown): v is StoredFixedOverhead => {
    if (!v || typeof v !== 'object') return false;
    const o = v as Record<string, unknown>;
    return (
        typeof o.id === 'string' &&
        typeof o.name === 'string' &&
        typeof o.amountPerKg === 'number' &&
        Number.isFinite(o.amountPerKg)
    );
};

const normalize = (raw: unknown): StoredFixedOverhead[] => {
    if (!Array.isArray(raw)) return [];
    return raw.filter(isItem).map((i) => ({
        id: i.id,
        name: i.name,
        amountPerKg: Math.max(0, i.amountPerKg),
    }));
};

const ignoreChanges = () => () => {};
type OverheadPreference = ReturnType<typeof createDevicePreference<StoredFixedOverhead[]>>;

const EMPTY: StoredFixedOverhead[] = [];
/** Shown until the workspace is known. Never stored. */
const unresolved: OverheadPreference = {
    get: () => EMPTY,
    update: () => {},
    useValue: () => useSyncExternalStore(ignoreChanges, () => EMPTY),
};
const keyOf = (ownerId: string) => `${PRICING_FIXED_OVERHEADS_KEY}.${ownerId}`;
const browserKeyOf = (key: string) => `fc_${key}`;
/** Older versions kept one list for the whole device, first under the bare key. */
const LEGACY_BROWSER_KEYS = [browserKeyOf(PRICING_FIXED_OVERHEADS_KEY), PRICING_FIXED_OVERHEADS_KEY];

const readLegacyLocal = (): StoredFixedOverhead[] => {
    try {
        const raw = LEGACY_BROWSER_KEYS.map((key) => localStorage.getItem(key)).find((value) => value !== null);
        return raw ? normalize(JSON.parse(raw)) : [];
    } catch {
        // Expected local storage/locale failure; the fallback covers it.
        return [];
    }
};
const removeLocal = (keys: string[]) => {
    try {
        for (const key of keys) localStorage.removeItem(key);
    } catch {
        /* No browser storage. */
    }
};
const hasLocal = (key: string) => {
    try {
        return localStorage.getItem(key) !== null;
    } catch {
        return false;
    }
};

const preferences = new Map<string, OverheadPreference>();
let legacyClaimed = false;

/** The first workspace opened after the update takes over the device-wide list, then the old keys go. */
const claimLegacy = async (ownerId: string, preference: OverheadPreference, hadOwn: boolean) => {
    const before = preference.get();
    const [own, legacy] = await Promise.all([
        settingsGet<unknown>(keyOf(ownerId)),
        settingsGet<unknown>(PRICING_FIXED_OVERHEADS_KEY),
    ]);
    const edited = preference.get() !== before;
    if (!hadOwn && own == null && !edited) {
        if (legacy != null) preference.update(normalize(legacy));
        else if (before.length > 0) preference.update(before);
    }
    if (legacy != null) await settingsDelete(PRICING_FIXED_OVERHEADS_KEY);
    removeLocal(LEGACY_BROWSER_KEYS);
};

const preferenceOf = (ownerId: string): OverheadPreference => {
    if (!ownerId) return unresolved;
    const known = preferences.get(ownerId);
    if (known) return known;
    const hadOwn = hasLocal(browserKeyOf(keyOf(ownerId)));
    const preference = createDevicePreference(
        keyOf(ownerId),
        legacyClaimed || hadOwn ? EMPTY : readLegacyLocal(),
        normalize,
    );
    preferences.set(ownerId, preference);
    if (!legacyClaimed) {
        legacyClaimed = true;
        void claimLegacy(ownerId, preference, hadOwn);
    }
    return preference;
};

export const useFixedOverheads = (ownerId: string) => preferenceOf(ownerId).useValue();
export const getFixedOverheads = (ownerId: string) => preferenceOf(ownerId).get();
export const setFixedOverheads = (ownerId: string, rows: StoredFixedOverhead[]) => preferenceOf(ownerId).update(rows);
/** Account deletion. An unclaimed device-wide list may be this account's, so it goes too. */
export const forgetFixedOverheads = async (ownerId: string) => {
    preferences.delete(ownerId);
    removeLocal([browserKeyOf(keyOf(ownerId)), ...LEGACY_BROWSER_KEYS]);
    await settingsDelete(keyOf(ownerId));
    await settingsDelete(PRICING_FIXED_OVERHEADS_KEY);
};
