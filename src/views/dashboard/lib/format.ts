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

type HolidayGreeting =
    | 'newYear'
    | 'coffeeDay'
    | 'halloween'
    | 'christmas'
    | 'newYearsEve'
    | 'lunarNewYear'
    | 'midAutumn'
    | 'tanabata'
    | 'thanksgiving';

const HOLIDAY_GREETINGS: Partial<Record<string, HolidayGreeting>> = {
    '1-1': 'newYear',
    '10-1': 'coffeeDay',
    '10-31': 'halloween',
    '12-25': 'christmas',
    '12-31': 'newYearsEve',
};

// Fixed dates because Intl's Chinese calendar returns different days across ICU versions (2027 and 2030).
// Extend before 2037. Seollal and Spring Festival fall on different days in 2027 and 2028.
const SEOLLAL =
    '2027-2-7 2028-1-27 2029-2-13 2030-2-3 2031-1-23 2032-2-11 2033-1-31 2034-2-19 2035-2-8 2036-1-28'.split(' ');
const SPRING_FESTIVAL =
    '2027-2-6 2028-1-26 2029-2-13 2030-2-3 2031-1-23 2032-2-11 2033-1-31 2034-2-19 2035-2-8 2036-1-28'.split(' ');
const MID_AUTUMN =
    '2027-9-15 2028-10-3 2029-9-22 2030-9-12 2031-10-1 2032-9-19 2033-9-8 2034-9-27 2035-9-16 2036-10-4'.split(' ');

const isThanksgiving = (date: Date): boolean =>
    date.getMonth() === 10 && date.getDay() === 4 && Math.ceil(date.getDate() / 7) === 4;

const getLocalHoliday = (now: Date): HolidayGreeting | undefined => {
    const monthDay = `${now.getMonth() + 1}-${now.getDate()}`;
    const date = `${now.getFullYear()}-${monthDay}`;
    switch (i18n.language) {
        case 'ko':
        case 'zh-CN':
            if ((i18n.language === 'ko' ? SEOLLAL : SPRING_FESTIVAL).includes(date)) return 'lunarNewYear';
            return MID_AUTUMN.includes(date) ? 'midAutumn' : undefined;
        case 'ja':
            return monthDay === '7-7' ? 'tanabata' : undefined;
        case 'en':
            return isThanksgiving(now) ? 'thanksgiving' : undefined;
        default:
            return undefined;
    }
};

export const getGreeting = (): 'morning' | 'afternoon' | 'evening' | HolidayGreeting => {
    const now = new Date();
    const holiday = getLocalHoliday(now) ?? HOLIDAY_GREETINGS[`${now.getMonth() + 1}-${now.getDate()}`];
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
