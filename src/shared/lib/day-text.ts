export const dayText = (day: Date, language: string): string =>
    new Intl.DateTimeFormat(language, { month: 'long', day: 'numeric' }).format(day);

export const eventDayText = (iso: string, language: string, now = new Date()): string => {
    const day = new Date(iso);
    const year = day.getFullYear() === now.getFullYear() ? undefined : 'numeric';
    return new Intl.DateTimeFormat(language, { year, month: 'short', day: 'numeric' }).format(day);
};
