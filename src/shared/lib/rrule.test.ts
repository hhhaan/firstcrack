import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
    buildRRule,
    expandRRuleInRange,
    formatDateLocal,
    mergeRecurrenceExceptions,
    parseRruleToInterval,
} from './rrule';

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

// rrule reads UTC fields; local-midnight inputs used to anchor UTC+ zones on the previous day
// and shift weeks across DST. Every local calendar result must be the same in every zone.
describe.each([
    ['Asia/Seoul', -540],
    ['America/New_York', 300],
    ['UTC', 0],
])('expandRRuleInRange in %s', (zone, januaryOffset) => {
    const originalTz = process.env.TZ;
    beforeAll(() => {
        process.env.TZ = zone;
    });
    afterAll(() => {
        if (originalTz === undefined) delete process.env.TZ;
        else process.env.TZ = originalTz;
    });

    const expand = (rrule: string, dtstart: string, from: string, to: string) =>
        expandRRuleInRange(
            rrule,
            new Date(`${dtstart}T00:00:00`),
            new Date(`${from}T00:00:00`),
            new Date(`${to}T23:59:59`),
        ).map(formatDateLocal);

    it('runs in the requested zone', () => {
        expect(new Date(2027, 0, 1).getTimezoneOffset()).toBe(januaryOffset);
    });

    it.each<[string, string, string, string, string, string[]]>([
        [
            'weekly',
            'FREQ=WEEKLY',
            '2026-01-05',
            '2026-06-01',
            '2026-06-30',
            ['2026-06-01', '2026-06-08', '2026-06-15', '2026-06-22', '2026-06-29'],
        ],
        [
            'weekly, dtstart in summer time',
            'FREQ=WEEKLY',
            '2026-07-06',
            '2026-11-23',
            '2026-12-14',
            ['2026-11-23', '2026-11-30', '2026-12-07', '2026-12-14'],
        ],
        [
            'weekly BYDAY=FR',
            'FREQ=WEEKLY;BYDAY=FR',
            '2026-01-05',
            '2026-06-01',
            '2026-06-30',
            ['2026-06-05', '2026-06-12', '2026-06-19', '2026-06-26'],
        ],
        [
            'weekly BYDAY=MO,TH',
            'FREQ=WEEKLY;BYDAY=MO,TH',
            '2026-01-05',
            '2026-06-01',
            '2026-06-14',
            ['2026-06-01', '2026-06-04', '2026-06-08', '2026-06-11'],
        ],
        ['biweekly', 'FREQ=WEEKLY;INTERVAL=2', '2026-01-05', '2026-06-01', '2026-06-30', ['2026-06-08', '2026-06-22']],
        [
            'biweekly, dtstart in summer time',
            'FREQ=WEEKLY;INTERVAL=2',
            '2026-07-06',
            '2026-11-23',
            '2026-12-31',
            ['2026-11-23', '2026-12-07', '2026-12-21'],
        ],
        [
            'daily across DST end',
            'FREQ=DAILY',
            '2026-10-30',
            '2026-10-30',
            '2026-11-03',
            ['2026-10-30', '2026-10-31', '2026-11-01', '2026-11-02', '2026-11-03'],
        ],
        [
            'daily across DST start',
            'FREQ=DAILY',
            '2027-03-12',
            '2027-03-12',
            '2027-03-16',
            ['2027-03-12', '2027-03-13', '2027-03-14', '2027-03-15', '2027-03-16'],
        ],
        [
            'monthly on the 15th',
            'FREQ=MONTHLY',
            '2026-01-15',
            '2026-01-01',
            '2026-04-30',
            ['2026-01-15', '2026-02-15', '2026-03-15', '2026-04-15'],
        ],
        [
            'monthly on the 1st',
            'FREQ=MONTHLY',
            '2027-01-01',
            '2027-01-01',
            '2027-12-31',
            [
                '2027-01-01',
                '2027-02-01',
                '2027-03-01',
                '2027-04-01',
                '2027-05-01',
                '2027-06-01',
                '2027-07-01',
                '2027-08-01',
                '2027-09-01',
                '2027-10-01',
                '2027-11-01',
                '2027-12-01',
            ],
        ],
        // RFC 5545: months without the day are skipped (not clamped).
        [
            'monthly on the 31st',
            'FREQ=MONTHLY',
            '2027-01-31',
            '2027-01-01',
            '2027-07-31',
            ['2027-01-31', '2027-03-31', '2027-05-31', '2027-07-31'],
        ],
        [
            'monthly on the 29th',
            'FREQ=MONTHLY',
            '2027-01-29',
            '2027-01-01',
            '2027-04-30',
            ['2027-01-29', '2027-03-29', '2027-04-29'],
        ],
        [
            'monthly COUNT=3 on the 31st',
            'FREQ=MONTHLY;COUNT=3',
            '2027-01-31',
            '2027-01-01',
            '2027-12-31',
            ['2027-01-31', '2027-03-31', '2027-05-31'],
        ],
        [
            'weekly COUNT=3',
            'FREQ=WEEKLY;COUNT=3',
            '2026-06-01',
            '2026-06-01',
            '2026-07-31',
            ['2026-06-01', '2026-06-08', '2026-06-15'],
        ],
        [
            'inclusive range bounds',
            'FREQ=WEEKLY',
            '2026-06-01',
            '2026-06-08',
            '2026-06-15',
            ['2026-06-08', '2026-06-15'],
        ],
        [
            'range before dtstart',
            'FREQ=WEEKLY',
            '2026-06-10',
            '2026-06-01',
            '2026-06-30',
            ['2026-06-10', '2026-06-17', '2026-06-24'],
        ],
        ['single-day hit', 'FREQ=MONTHLY', '2027-01-01', '2027-03-01', '2027-03-01', ['2027-03-01']],
        ['single-day miss', 'FREQ=MONTHLY', '2027-01-31', '2027-05-01', '2027-05-01', []],
    ])('%s', (_name, rrule, dtstart, from, to, expected) => {
        expect(expand(rrule, dtstart, from, to)).toEqual(expected);
    });

    it.each<[string, 'daily' | 'weekly' | 'monthly', string, string, string[]]>([
        ['daily', 'daily', '2027-03-15', '2027-03-12', ['2027-03-12', '2027-03-13', '2027-03-14', '2027-03-15']],
        ['weekly on an occurrence', 'weekly', '2026-06-15', '2026-06-01', ['2026-06-01', '2026-06-08', '2026-06-15']],
        ['weekly the day before', 'weekly', '2026-06-14', '2026-06-01', ['2026-06-01', '2026-06-08']],
        ['monthly on an occurrence', 'monthly', '2027-03-01', '2027-01-01', ['2027-01-01', '2027-02-01', '2027-03-01']],
        ['daily on the DST end day', 'daily', '2026-11-01', '2026-10-30', ['2026-10-30', '2026-10-31', '2026-11-01']],
    ])('buildRRule UNTIL is inclusive: %s', (_name, interval, until, dtstart, expected) => {
        const rrule = buildRRule(interval, { until: new Date(`${until}T00:00:00`) });
        expect(expand(rrule, dtstart, dtstart, '2027-12-31')).toEqual(expected);
    });
});

describe('mergeRecurrenceExceptions', () => {
    const week = [new Date(2026, 6, 6), new Date(2026, 6, 13), new Date(2026, 6, 20)];

    it('drops cancelled originals', () => {
        const instances = mergeRecurrenceExceptions(week, [
            { original_date: '2026-07-13', scheduled_date: '2026-07-13', exception_type: 'cancelled' },
        ]);
        expect(instances.map((i) => i.date)).toEqual(['2026-07-06', '2026-07-20']);
    });

    it('includes moved modified outside expanded range', () => {
        const instances = mergeRecurrenceExceptions(
            [new Date(2026, 6, 6)],
            [
                {
                    original_date: '2026-07-13',
                    scheduled_date: '2026-07-14',
                    exception_type: 'modified',
                    bean_name: 'Moved',
                },
            ],
        );
        const moved = instances.find((i) => i.originalDate === '2026-07-13');
        expect(moved?.date).toBe('2026-07-14');
        expect(moved?.exceptionType).toBe('modified');
        expect(moved?.exception?.bean_name).toBe('Moved');
    });

    it('keeps a modified exception whose original date the rule no longer produces', () => {
        // e.g. 2027-05-01 stored for a 31st rule before UTC+ expansion was fixed
        const instances = mergeRecurrenceExceptions(
            [new Date(2027, 4, 31)],
            [
                { original_date: '2027-05-01', scheduled_date: '2027-05-01', exception_type: 'modified' },
                { original_date: '2027-07-01', scheduled_date: '2027-07-01', exception_type: 'cancelled' },
            ],
        );
        expect(instances.map((i) => [i.date, i.originalDate, i.exceptionType])).toEqual([
            ['2027-05-01', '2027-05-01', 'modified'],
            ['2027-05-31', '2027-05-31', 'normal'],
        ]);
    });
});

describe('expandRRuleInRange with stored data from another member', () => {
    const start = new Date(2026, 11, 1);
    const end = new Date(2026, 11, 31, 23, 59);
    const count = (rule: string, dtstart = start, from = start, to = end) =>
        expandRRuleInRange(rule, dtstart, from, to).length;

    it.each([
        'FREQ=SECONDLY',
        'RRULE:FREQ=HOURLY',
        'FREQ=YEARLY',
        'FREQ=DAILY;BYHOUR=1,2,3',
        'FREQ=DAILY;BYMINUTE=1',
        'FREQ=DAILY;BYSECOND=1',
        'FREQ=DAILY;INTERVAL=0',
        'FREQ=DAILY;INTERVAL=7;BYDAY=TU',
        'FREQ=WEEKLY;BYMONTHDAY=99',
        `FREQ=DAILY${';INTERVAL=1'.repeat(100)}`,
        'not a rule',
        '',
    ])('has no occurrences for %s', (rule) => {
        expect(count(rule)).toBe(0);
    });

    it('accepts what every app version writes', () => {
        expect(count('RRULE:FREQ=DAILY;INTERVAL=1')).toBe(31);
        expect(count('FREQ=DAILY;COUNT=5')).toBe(5);
        expect(count('RRULE:FREQ=WEEKLY;INTERVAL=2')).toBe(3);
        expect(count('FREQ=WEEKLY;BYDAY=MO,WE')).toBe(9);
        expect(count(buildRRule('monthly'))).toBe(1);
    });

    it('returns nothing for an unusable date or a reversed range', () => {
        expect(count('FREQ=DAILY', new Date('-infinity'))).toBe(0);
        expect(count('FREQ=DAILY', start, end, start)).toBe(0);
    });

    it('keeps the series of a rule that started long ago', () => {
        const days = (rule: string, dtstart: Date) =>
            expandRRuleInRange(rule, dtstart, start, end).map((d) => d.getDate());
        // 2020-01-06 is a Monday; 361 weeks later is 2026-12-07.
        expect(days('FREQ=WEEKLY;INTERVAL=19', new Date(2020, 0, 6))).toEqual([7]);
        expect(days('FREQ=MONTHLY;INTERVAL=5', new Date(2020, 0, 31))).toEqual([]);
        expect(days('FREQ=MONTHLY', new Date(2020, 0, 31))).toEqual([31]);
        expect(days('FREQ=MONTHLY', new Date(2020, 1, 29))).toEqual([29]);
    });
});
