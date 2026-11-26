/** A profile is always cut from a session: pick one, then name it. */
export type ProfileFormMode = 'session-list' | 'from-session';

export interface ProfileFormState {
    name: string;
    description: string;
    target_level: string;
    /** Green charge weight, kg. Blank = not set. */
    batch_size_kg: string;
    /** Weight lost in roasting, percent as typed (18 = 18%). Blank = not set. */
    loss_pct: string;
}

export { ROAST_LEVELS } from '@entities/profile';

export const INITIAL_PROFILE_FORM: ProfileFormState = {
    name: '',
    description: '',
    target_level: 'Medium',
    batch_size_kg: '',
    loss_pct: '',
};

/** Typed kg → column value. Non-positive or blank → null. */
export const parseBatchSizeKg = (value: string): number | null => {
    const n = Number.parseFloat(value);
    return Number.isFinite(n) && n > 0 ? n : null;
};

/** Typed loss percent → column value [0, 100). Out of range or blank → null. */
export const parseLossPct = (value: string): number | null => {
    if (value.trim() === '') return null;
    const n = Number.parseFloat(value);
    return Number.isFinite(n) && n >= 0 && n < 100 ? Math.round(n * 10) / 10 : null;
};
