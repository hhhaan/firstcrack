import { format } from 'date-fns';
import { Frequency, RRule } from 'rrule';

/**
 * Recurrence interval types mapped to RFC 5545 FREQ values.
 */
export type RecurrenceInterval = 'daily' | 'weekly' | 'biweekly' | 'monthly';

/**
 * Map RecurrenceInterval to RRule Frequency.
 */
const intervalToFreq: Record<RecurrenceInterval, Frequency> = {
    daily: Frequency.DAILY,
    weekly: Frequency.WEEKLY,
    biweekly: Frequency.WEEKLY,
    monthly: Frequency.MONTHLY,
};

/**
 * Build an RFC 5545 RRULE string from simplified UI parameters.
 *
 * @param interval - The recurrence interval (daily, weekly, biweekly, monthly)
 * @param options - Optional: until date or count limit
 * @returns RFC 5545 RRULE string
 */
export function buildRRule(interval: RecurrenceInterval, options?: { until?: Date; count?: number }): string {
    const rruleOptions: Partial<RRuleOptions> = {
        freq: intervalToFreq[interval],
    };

    if (interval === 'biweekly') {
        rruleOptions.interval = 2;
    }

    if (options?.count && options.count > 0) {
        rruleOptions.count = options.count;
    } else if (options?.until) {
        // UNTIL in RRULE is exclusive — set to end of day for inclusive behavior
        const until = new Date(options.until);
        until.setHours(23, 59, 59, 999);
        rruleOptions.until = until;
    }

    // Convert to RFC 5545 string via RRule helper
    // optionsToString returns "RULE:FREQ=..." — strip the "RULE:" prefix
    return RRule.optionsToString(rruleOptions).replace(/^RULE:/, '');
}

/**
 * Expand an RRULE string for dates within a specific range.
 * This is the rendering-time variant — used instead of expanding everything at creation.
 *
 * @param rruleStr - RFC 5545 RRULE string
 * @param dtstart - Recurrence start date
 * @param rangeStart - Range lower bound (inclusive)
 * @param rangeEnd - Range upper bound (inclusive)
 * @returns Array of Date objects within the range
 */
export function expandRRuleInRange(rruleStr: string, dtstart: Date, rangeStart: Date, rangeEnd: Date): Date[] {
    const dtstartLocal = new Date(dtstart);
    dtstartLocal.setHours(0, 0, 0, 0);

    // Clamp rangeStart to dtstart (no point expanding before the rule starts)
    const from = dtstartLocal > rangeStart ? dtstartLocal : new Date(rangeStart);
    from.setHours(0, 0, 0, 0);

    const to = new Date(rangeEnd);
    to.setHours(23, 59, 59, 999);

    const rule = rruleWithDtstart(rruleStr, dtstartLocal);
    return rule.between(from, to, true).map((d) => {
        const local = new Date(d);
        local.setHours(0, 0, 0, 0);
        return local;
    });
}

/**
 * Format a Date to yyyy-MM-dd in local timezone.
 */
export function formatDateLocal(d: Date): string {
    return format(d, 'yyyy-MM-dd');
}

/** Parse an RRULE string back to a RecurrenceInterval label (UI pre-fill). */
export function parseRruleToInterval(rrule: string | null): RecurrenceInterval | null {
    if (!rrule) return null;
    if (rrule.includes('FREQ=DAILY')) return 'daily';
    if (rrule.includes('FREQ=WEEKLY') && rrule.includes('INTERVAL=2')) return 'biweekly';
    if (rrule.includes('FREQ=WEEKLY')) return 'weekly';
    if (rrule.includes('FREQ=MONTHLY')) return 'monthly';
    return null;
}

// ── Internal types ────────────────────────────────────────────────────────────

const rruleWithDtstart = (rruleStr: string, dtstart: Date): RRule => {
    const parsed = RRule.parseString(rruleStr);
    return new RRule({ ...parsed, dtstart });
};

interface RRuleOptions {
    freq: Frequency;
    interval: number;
    count: number;
    until: Date;
    dtstart: Date;
}
