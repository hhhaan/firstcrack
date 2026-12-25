import { i18n } from '@shared/i18n';

export const formatDate = (iso: string | Date | null | undefined): string => {
    if (!iso) return '—';
    const d = new Date(iso);
    return d.toLocaleDateString(localeForDate(), { month: 'short', day: 'numeric' });
};

export const formatMonth = (iso: string | Date | null | undefined): string => {
    if (!iso) return '—';
    const d = new Date(iso);
    return d.toLocaleDateString(localeForDate(), { month: 'short' });
};

export const formatWeight = (grams: number): string => {
    if (grams >= 1000) {
        return `${(grams / 1000).toFixed(1)}kg`;
    }
    return `${Math.round(grams)}g`;
};

type HolidayGreeting = 'newYear' | 'coffeeDay' | 'halloween' | 'christmas' | 'newYearsEve';

const HOLIDAY_GREETINGS: Partial<Record<string, HolidayGreeting>> = {
    '1-1': 'newYear',
    '10-1': 'coffeeDay',
    '10-31': 'halloween',
    '12-25': 'christmas',
    '12-31': 'newYearsEve',
};

export const getGreeting = (): 'morning' | 'afternoon' | 'evening' | HolidayGreeting => {
    const now = new Date();
    const holiday = HOLIDAY_GREETINGS[`${now.getMonth() + 1}-${now.getDate()}`];
    if (holiday) return holiday;
    const h = now.getHours();
    if (h < 12) return 'morning';
    if (h < 18) return 'afternoon';
    return 'evening';
};

export const localeForDate = (): string => {
    switch (i18n.language) {
        case 'ko':
            return 'en-US';
        case 'zh-CN':
            return 'zh-CN';
        case 'ja':
            return 'ja-JP';
        default:
            return 'en-US';
    }
};
