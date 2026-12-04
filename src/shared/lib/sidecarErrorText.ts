import { i18n } from '@shared/i18n';

const HANGUL = /[\uac00-\ud7a3]/;
/**
 * The sidecar writes its error messages in Korean only. Outside Korean, a Korean message gives way
 * to `fallback` in the user's language.
 * ponytail: generic fallback loses the detail; per-message codes if non-Korean users need it.
 */
export const sidecarErrorText = (error: unknown, fallback: string): string => {
    const message = typeof error === 'string' ? error : error instanceof Error ? error.message : '';
    if (!message) return fallback;
    // Before i18n starts the language is unknown; keep the original text.
    const lng = i18n.language;
    return lng && !lng.startsWith('ko') && HANGUL.test(message) ? fallback : message;
};
