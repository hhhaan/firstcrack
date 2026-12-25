import { wholeMinutes } from '@features/roast-time-stats';
import { eventDayText } from '@shared/lib/day-text';
import type { TFunction } from 'i18next';

const K = 'settings.tabs.stats';

export const splitTime = (seconds: number) => {
    const minutes = wholeMinutes(seconds);
    return { hours: Math.floor(minutes / 60), minutes: minutes % 60 };
};

export const roastTimeText = (t: TFunction, seconds: number, language: string): string => {
    const { hours, minutes } = splitTime(seconds);
    const h = `${hours.toLocaleString(language)}${t(`${K}.hourUnit`)}`;
    const m = `${minutes}${t(`${K}.minuteUnit`)}`;
    if (hours === 0) return m;
    return minutes === 0 ? h : `${h} ${m}`;
};

export const statsDayText = (day: string, language: string, weekday?: 'short'): string =>
    eventDayText(`${day}T00:00:00`, language, weekday);
