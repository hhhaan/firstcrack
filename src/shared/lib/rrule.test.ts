import { describe, expect, it } from 'vitest';
import { buildRRule, expandRRuleInRange, formatDateLocal, parseRruleToInterval } from './rrule';

describe('buildRRule / parseRruleToInterval', () => {
    it('builds FREQ for each interval', () => {
        expect(buildRRule('daily')).toContain('FREQ=DAILY');
        expect(buildRRule('weekly')).toMatch(/FREQ=WEEKLY/);
        expect(buildRRule('weekly')).not.toContain('INTERVAL=2');
        expect(buildRRule('biweekly')).toContain('FREQ=WEEKLY');
        expect(buildRRule('biweekly')).toContain('INTERVAL=2');
        expect(buildRRule('monthly')).toContain('FREQ=MONTHLY');
    });

    it('applies count', () => {
        expect(buildRRule('weekly', { count: 4 })).toContain('COUNT=4');
    });

    it('round-trips parseRruleToInterval', () => {
        expect(parseRruleToInterval(buildRRule('daily'))).toBe('daily');
        expect(parseRruleToInterval(buildRRule('weekly'))).toBe('weekly');
        expect(parseRruleToInterval(buildRRule('biweekly'))).toBe('biweekly');
        expect(parseRruleToInterval(buildRRule('monthly'))).toBe('monthly');
        expect(parseRruleToInterval(null)).toBeNull();
        expect(parseRruleToInterval('FREQ=YEARLY')).toBeNull();
    });
});

describe('expandRRuleInRange dtstart anchor', () => {
    it('weekly occurrences fall on the same weekday as dtstart', () => {
        const dtstart = new Date('2026-01-05T00:00:00');
        const rangeStart = new Date('2026-06-01T00:00:00');
        const rangeEnd = new Date('2026-06-30T23:59:59');

        const dates = expandRRuleInRange('FREQ=WEEKLY', dtstart, rangeStart, rangeEnd);

        expect(dates.length).toBeGreaterThan(0);
        for (const d of dates) {
            expect(d.getDay()).toBe(dtstart.getDay());
        }
        expect(dates.map(formatDateLocal)).toContain('2026-06-01');
    });

    it('biweekly skips alternate weeks', () => {
        const dtstart = new Date('2026-01-05T00:00:00');
        const rangeStart = new Date('2026-06-01T00:00:00');
        const rangeEnd = new Date('2026-06-30T23:59:59');

        const dates = expandRRuleInRange('FREQ=WEEKLY;INTERVAL=2', dtstart, rangeStart, rangeEnd).map(formatDateLocal);

        expect(dates).toContain('2026-06-08');
        expect(dates).toContain('2026-06-22');
        expect(dates).not.toContain('2026-06-01');
        expect(dates).not.toContain('2026-06-15');
    });

    it('daily fills consecutive days in range', () => {
        const dtstart = new Date(2026, 6, 1);
        const rangeStart = new Date(2026, 6, 1);
        const rangeEnd = new Date(2026, 6, 3);
        const dates = expandRRuleInRange('FREQ=DAILY', dtstart, rangeStart, rangeEnd).map(formatDateLocal);
        expect(dates).toEqual(['2026-07-01', '2026-07-02', '2026-07-03']);
    });

    it('monthly keeps day-of-month', () => {
        const dtstart = new Date(2026, 0, 15);
        const rangeStart = new Date(2026, 0, 1);
        const rangeEnd = new Date(2026, 3, 30);
        const dates = expandRRuleInRange('FREQ=MONTHLY', dtstart, rangeStart, rangeEnd).map(formatDateLocal);
        expect(dates).toEqual(['2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15']);
    });
});
