import type { RoastTimeDay } from '@entities/roast';
import { addDays, differenceInCalendarDays, format, parseISO, startOfWeek, subWeeks } from 'date-fns';

/** One goal is 25 hours. The bar has ten cells, 2.5 hours each. */
const GOAL_HOURS = 25;
const GOAL_SECONDS = GOAL_HOURS * 3600;
const GRASS_WEEKS = 53;
const PACE_DAYS = 28;
const MIN_PACE_DAYS = 7;
const MAX_ETA_DAYS = 365;

/** The total this device last showed for a workspace. */
export type LastSeenRoastTime = { seconds: number; day: string };

export type GrassLevel = 0 | 1 | 2 | 3 | 4;
export type GrassDay = {
    day: string;
    seconds: number;
    batches: number;
    level: GrassLevel;
    /** Highest goal the running total reached on this day. */
    goalHours: number | null;
    /** Roasted since the last visit. */
    fresh: boolean;
    inMonth: boolean;
    inGoal: boolean;
};

export type RoastTimeStats = {
    totalSeconds: number;
    totalBatches: number;
    totalGrams: number;
    /** Where the count starts. Equals `totalSeconds` when nothing is new. */
    previousSeconds: number;
    lastSeenDay: string | null;
    /** The latest goal passed since the last visit. */
    reachedGoalHours: number | null;
    streakWeeks: number;
    month: { seconds: number; batches: number };
    /** `previousSeconds` is the record it beat since the last visit, null when it is not new. */
    best: { day: string; seconds: number; previousSeconds: number | null } | null;
    /** Expected day of the next goal at the last four weeks' pace. */
    nextGoalDay: string | null;
    /** Monday-first weeks, oldest first. Days after today are left out. */
    weeks: GrassDay[][];
};

const dayKey = (date: Date) => format(date, 'yyyy-MM-dd');
const goalsIn = (seconds: number) => Math.floor(seconds / GOAL_SECONDS);

export const wholeMinutes = (seconds: number) => Math.floor(seconds / 60);

/**
 * Goal the given total sits in. A total exactly on a goal starts the next one. With `holdFull`
 * it still shows the finished one, so the count can stop on a full bar.
 */
export const goalProgress = (seconds: number, holdFull = false) => {
    const full = holdFull && seconds > 0 && seconds % GOAL_SECONDS === 0;
    const index = goalsIn(seconds) - (full ? 1 : 0);
    return {
        startSeconds: index * GOAL_SECONDS,
        startHours: index * GOAL_HOURS,
        goalHours: (index + 1) * GOAL_HOURS,
        remainingSeconds: (index + 1) * GOAL_SECONDS - seconds,
        /** Fill of the bar, 0 to 1. */
        ratioOf: (total: number) => Math.min(1, Math.max(0, total / GOAL_SECONDS - index)),
    };
};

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

const nextGoalDayOf = (days: RoastTimeDay[], today: Date, remainingSeconds: number) => {
    if (days.length === 0) return null;
    const sinceFirst = differenceInCalendarDays(today, parseISO(days[0].day)) + 1;
    const span = Math.min(PACE_DAYS, Math.max(MIN_PACE_DAYS, sinceFirst));
    const from = dayKey(addDays(today, 1 - span));
    const recent = days.filter((day) => day.day >= from).reduce((sum, day) => sum + day.seconds, 0);
    if (recent <= 0) return null;
    const wait = Math.ceil(remainingSeconds / (recent / span));
    return wait <= MAX_ETA_DAYS ? dayKey(addDays(today, wait)) : null;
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
    const goalByDay = new Map<string, number>();
    for (const day of days) {
        const goalsBefore = goalsIn(totalSeconds);
        totalSeconds += day.seconds;
        totalBatches += day.batches;
        totalGrams += day.grams;
        if (goalsIn(totalSeconds) > goalsBefore) goalByDay.set(day.day, goalsIn(totalSeconds) * GOAL_HOURS);
        if (day.day.startsWith(monthKey)) {
            month.seconds += day.seconds;
            month.batches += day.batches;
        }
        if (day.seconds > (best?.seconds ?? 0)) {
            best = { day: day.day, seconds: day.seconds, previousSeconds: null };
        }
    }

    // A first visit has nothing to compare with. A deleted roast lowers the total, which is not news.
    const seen = lastSeen && wholeMinutes(totalSeconds) > wholeMinutes(lastSeen.seconds) ? lastSeen : null;
    const previousSeconds = seen ? seen.seconds : totalSeconds;
    const fresh = seen ? freshDaysOf(days, seen, totalSeconds - previousSeconds) : new Set<string>();
    const goal = goalProgress(totalSeconds);
    if (best && fresh.has(best.day)) {
        const older = days.filter((day) => !fresh.has(day.day)).map((day) => day.seconds);
        best = { ...best, previousSeconds: Math.max(0, ...older) || null };
    }

    const byDay = new Map(days.map((day) => [day.day, day]));
    const firstDay = subWeeks(startOfWeek(today, { weekStartsOn: 1 }), GRASS_WEEKS - 1);
    const firstKey = dayKey(firstDay);
    const sorted = days.filter((day) => day.day >= firstKey && day.seconds > 0).map((day) => day.seconds);
    // The goal in progress starts on the day the previous one was reached.
    const goalStartDay = [...goalByDay.keys()].pop() ?? '';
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
                    goalHours: goalByDay.get(key) ?? null,
                    fresh: fresh.has(key) && seconds > 0,
                    inMonth: key.startsWith(monthKey) && seconds > 0,
                    inGoal: key >= goalStartDay && seconds > 0,
                };
            }),
    );

    return {
        totalSeconds,
        totalBatches,
        totalGrams,
        previousSeconds,
        lastSeenDay: seen?.day ?? null,
        reachedGoalHours: goalsIn(totalSeconds) > goalsIn(previousSeconds) ? goal.startHours : null,
        streakWeeks: streakOf(days, today),
        month,
        best,
        nextGoalDay: nextGoalDayOf(days, today, goal.remainingSeconds),
        weeks,
    };
};
