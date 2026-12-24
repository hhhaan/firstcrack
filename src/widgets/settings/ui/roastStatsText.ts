import { wholeMinutes } from '@features/roast-time-stats';
import { parseISO } from 'date-fns';
import type { TFunction } from 'i18next';

const K = 'settings.tabs.stats';

export const splitTime = (seconds: number) => {
    const minutes = wholeMinutes(seconds);
    return { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
};

/** "4시간 52분", "52분", "4시간". */
export const roastTimeText = (t: TFunction, seconds: number, language: string): string => {
    const { hours, minutes } = splitTime(seconds);
    const h = `${hours.toLocaleString(language)}${t(`${K}.hourUnit`)}`;
    const m = `${minutes}${t(`${K}.minuteUnit`)}`;
    if (hours === 0) return m;
    return minutes === 0 ? h : `${h} ${m}`;
};

/** "11월 18일". The year appears once it is not this year, unless `year` is off. */
export const statsDayText = (
    day: string,
    language: string,
    { weekday = false, year = true }: { weekday?: boolean; year?: boolean } = {},
): string => {
    const date = parseISO(day);
    return new Intl.DateTimeFormat(language, {
        year: year && date.getFullYear() !== new Date().getFullYear() ? 'numeric' : undefined,
        month: 'short',
        day: 'numeric',
        weekday: weekday ? 'short' : undefined,
    }).format(date);
};
