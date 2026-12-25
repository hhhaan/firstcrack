import type { RoastTimeDay } from '@entities/roast';
import { addDays, format, parseISO, startOfWeek, subWeeks } from 'date-fns';

const GRASS_WEEKS = 53;

/** The total this device last showed for a workspace. */
export type LastSeenRoastTime = { seconds: number; day: string };

export type GrassLevel = 0 | 1 | 2 | 3 | 4;
export type GrassDay = {
    day: string;
    seconds: number;
    batches: number;
    level: GrassLevel;
    /** Roasted since the last visit. */
    fresh: boolean;
    inMonth: boolean;
};

export type RoastTimeStats = {
    totalSeconds: number;
    totalBatches: number;
    totalGrams: number;
    /** Where the count starts. Equals `totalSeconds` when nothing is new. */
    previousSeconds: number;
    lastSeenDay: string | null;
    streakWeeks: number;
    month: { seconds: number; batches: number };
    /** `previousSeconds` is the record it beat since the last visit, null when it is not new. */
    best: { day: string; seconds: number; batches: number; previousSeconds: number | null } | null;
    /** Monday-first weeks, oldest first. Days after today are left out. */
    weeks: GrassDay[][];
};

const dayKey = (date: Date) => format(date, 'yyyy-MM-dd');

export const wholeMinutes = (seconds: number) => Math.floor(seconds / 60);

/** Share of roasting days at or below this one, in quarters. The busiest day is always darkest. */
const levelOf = (seconds: number, sorted: number[]): GrassLevel => {
    if (seconds <= 0) return 0;
    const atOrBelow = sorted.filter((value) => value <= seconds).length;
    return Math.ceil((atOrBelow / sorted.length) * 4) as GrassLevel;
};

const streakOf = (days: RoastTimeDay[], today: Date) => {
    const weekStart = (date: Date) => startOfWeek(date, { weekStartsOn: 1 });
    const roasted = new Set(days.map((day) => dayKey(weekStart(parseISO(day.day)))));
    let week = weekStart(today);
    // This week is not over yet, so it only adds to the streak.
    if (!roasted.has(dayKey(week))) week = subWeeks(week, 1);
    let count = 0;
    while (roasted.has(dayKey(week))) {
        count += 1;
        week = subWeeks(week, 1);
    }
    return count;
};

/** Days that explain the new time: everything after the last visit, plus that day when it grew too. */
const freshDaysOf = (days: RoastTimeDay[], lastSeen: LastSeenRoastTime, gained: number) => {
    const after = days.filter((day) => day.day > lastSeen.day);
    const fresh = new Set(after.map((day) => day.day));
    if (after.reduce((sum, day) => sum + day.seconds, 0) < gained) fresh.add(lastSeen.day);
    return fresh;
};

export const buildRoastTimeStats = (
    input: RoastTimeDay[],
    today: Date,
    lastSeen: LastSeenRoastTime | null,
): RoastTimeStats => {
    const days = [...input].sort((a, b) => a.day.localeCompare(b.day));
    const todayKey = dayKey(today);
    const monthKey = todayKey.slice(0, 7);

    let totalSeconds = 0;
    let totalBatches = 0;
    let totalGrams = 0;
    const month = { seconds: 0, batches: 0 };
    let best: RoastTimeStats['best'] = null;
    for (const day of days) {
        totalSeconds += day.seconds;
        totalBatches += day.batches;
        totalGrams += day.grams;
        if (day.day.startsWith(monthKey)) {
            month.seconds += day.seconds;
            month.batches += day.batches;
        }
        if (day.seconds > (best?.seconds ?? 0)) {
            best = { day: day.day, seconds: day.seconds, batches: day.batches, previousSeconds: null };
        }
    }

    // A first visit has nothing to compare with. A deleted roast lowers the total, which is not news.
    const seen = lastSeen && wholeMinutes(totalSeconds) > wholeMinutes(lastSeen.seconds) ? lastSeen : null;
    const previousSeconds = seen ? seen.seconds : totalSeconds;
    const fresh = seen ? freshDaysOf(days, seen, totalSeconds - previousSeconds) : new Set<string>();
    if (best && fresh.has(best.day)) {
        const older = days.filter((day) => !fresh.has(day.day)).map((day) => day.seconds);
        best = { ...best, previousSeconds: Math.max(0, ...older) || null };
    }

    const byDay = new Map(days.map((day) => [day.day, day]));
    const firstDay = subWeeks(startOfWeek(today, { weekStartsOn: 1 }), GRASS_WEEKS - 1);
    const firstKey = dayKey(firstDay);
    const sorted = days.filter((day) => day.day >= firstKey && day.seconds > 0).map((day) => day.seconds);
    const weeks = Array.from({ length: GRASS_WEEKS }, (_, week) =>
        Array.from({ length: 7 }, (_, weekday) => dayKey(addDays(firstDay, week * 7 + weekday)))
            .filter((key) => key <= todayKey)
            .map((key): GrassDay => {
                const seconds = byDay.get(key)?.seconds ?? 0;
                return {
                    day: key,
                    seconds,
                    batches: byDay.get(key)?.batches ?? 0,
                    level: levelOf(seconds, sorted),
                    fresh: fresh.has(key) && seconds > 0,
                    inMonth: key.startsWith(monthKey) && seconds > 0,
                };
            }),
    );

    return {
        totalSeconds,
        totalBatches,
        totalGrams,
        previousSeconds,
        lastSeenDay: seen?.day ?? null,
        streakWeeks: streakOf(days, today),
        month,
        best,
        weeks,
    };
};
