import type { RoastTimeDay } from '@entities/roast';
import { describe, expect, it } from 'vitest';
import { buildRoastTimeStats, goalProgress } from './roast-time-stats';

const HOUR = 3600;
// Thursday. Its week starts on Monday 2026-12-21.
const today = new Date(2026, 11, 24, 15);
const day = (key: string, hours: number, batches = 1): RoastTimeDay => ({
    day: key,
    seconds: hours * HOUR,
    batches,
    grams: batches * 1000,
});
const cell = (stats: ReturnType<typeof buildRoastTimeStats>, key: string) =>
    stats.weeks.flat().find((item) => item.day === key);

describe('buildRoastTimeStats', () => {
    it('adds up the lifetime, the month and the best day', () => {
        const stats = buildRoastTimeStats(
            [day('2024-03-01', 4, 20), day('2026-11-30', 3, 9), day('2026-12-01', 2, 6), day('2026-12-24', 1, 3)],
            today,
            null,
        );
        expect(stats.totalSeconds).toBe(10 * HOUR);
        expect(stats.totalBatches).toBe(38);
        expect(stats.totalGrams).toBe(38_000);
        expect(stats.month).toEqual({ seconds: 3 * HOUR, batches: 9 });
        expect(stats.best).toEqual({ day: '2024-03-01', seconds: 4 * HOUR, batches: 20, previousSeconds: null });
    });

    it('has nothing new on a first visit, without a change and after a deletion', () => {
        for (const lastSeen of [
            null,
            { seconds: 30 * HOUR, day: '2026-12-20' },
            { seconds: 31 * HOUR, day: '2026-12-20' },
        ]) {
            const stats = buildRoastTimeStats([day('2026-12-21', 30)], today, lastSeen);
            expect(stats.previousSeconds).toBe(stats.totalSeconds);
            expect(stats.lastSeenDay).toBeNull();
            expect(stats.reachedGoalHours).toBeNull();
            expect(stats.weeks.flat().some((item) => item.fresh)).toBe(false);
        }
    });

    it('marks the days, goal and record since the last visit', () => {
        const stats = buildRoastTimeStats(
            [day('2026-12-14', 12), day('2026-12-21', 10), day('2026-12-23', 14)],
            today,
            { seconds: 22 * HOUR, day: '2026-12-21' },
        );
        expect(stats.previousSeconds).toBe(22 * HOUR);
        expect(stats.reachedGoalHours).toBe(25);
        expect(cell(stats, '2026-12-23')).toMatchObject({ fresh: true, goalHours: 25, inGoal: true });
        // Nothing was added to the day of the visit.
        expect(cell(stats, '2026-12-21')?.fresh).toBe(false);
        expect(stats.best).toMatchObject({ day: '2026-12-23', seconds: 14 * HOUR, previousSeconds: 12 * HOUR });
    });

    it('marks the day of the last visit when it grew afterwards', () => {
        const stats = buildRoastTimeStats([day('2026-12-24', 3)], today, { seconds: HOUR, day: '2026-12-24' });
        expect(cell(stats, '2026-12-24')?.fresh).toBe(true);
    });

    it('counts weeks in a row and lets the current week be empty', () => {
        const days = [day('2026-11-23', 1), day('2026-12-08', 1), day('2026-12-20', 1)];
        expect(buildRoastTimeStats(days, today, null).streakWeeks).toBe(2);
        expect(buildRoastTimeStats([...days, day('2026-12-21', 1)], today, null).streakWeeks).toBe(3);
        expect(buildRoastTimeStats([day('2026-12-08', 1)], today, null).streakWeeks).toBe(0);
    });

    it('expects the next goal at the pace of the last four weeks', () => {
        // 14 h in 28 days is half an hour a day. 11 h remain.
        const stats = buildRoastTimeStats([day('2026-01-05', 100), day('2026-12-10', 14)], today, null);
        expect(stats.nextGoalDay).toBe('2027-01-15');
        expect(buildRoastTimeStats([day('2026-01-05', 100)], today, null).nextGoalDay).toBeNull();
    });

    it('draws 53 Monday-first weeks and leaves out the future', () => {
        const { weeks } = buildRoastTimeStats([], today, null);
        expect(weeks).toHaveLength(53);
        expect(weeks[0][0].day).toBe('2025-12-22');
        expect(weeks[52].map((item) => item.day)).toEqual(['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24']);
    });

    it('colors days against the usual day of the workspace', () => {
        const stats = buildRoastTimeStats(
            [day('2026-12-01', 1), day('2026-12-02', 2), day('2026-12-03', 3), day('2026-12-04', 4)],
            today,
            null,
        );
        const levels = ['01', '02', '03', '04', '05'].map((d) => cell(stats, `2026-12-${d}`)?.level);
        expect(levels).toEqual([1, 2, 3, 4, 0]);
    });
});

describe('goalProgress', () => {
    it('starts the next goal on an exact total, unless the count is resting on it', () => {
        expect(goalProgress(25 * HOUR)).toMatchObject({ startHours: 25, goalHours: 50 });
        const resting = goalProgress(25 * HOUR, true);
        expect(resting).toMatchObject({ startHours: 0, goalHours: 25, remainingSeconds: 0 });
        expect(resting.ratioOf(25 * HOUR)).toBe(1);
        expect(goalProgress(0, true)).toMatchObject({ startHours: 0, goalHours: 25 });
    });
});
