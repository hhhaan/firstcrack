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

export const getGreeting = (): 'morning' | 'afternoon' | 'evening' | 'christmas' | 'newYear' => {
    const now = new Date();
    if (now.getMonth() === 11 && now.getDate() === 25) return 'christmas';
    if (now.getMonth() === 0 && now.getDate() === 1) return 'newYear';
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
