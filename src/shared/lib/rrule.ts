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
    // rrule reads UTC fields, so expand in "floating" UTC: each local calendar date becomes
    // UTC midnight of the same y/m/d. Passing local midnight directly anchors UTC+ zones on
    // the previous day (monthly rules skip/duplicate days) and shifts weeks across DST.
    const dtstartUtc = toFloatingUtc(dtstart);

    // Clamp rangeStart to dtstart (no point expanding before the rule starts)
    const rangeStartUtc = toFloatingUtc(rangeStart);
    const from = dtstartUtc > rangeStartUtc ? dtstartUtc : rangeStartUtc;
    const to = toFloatingUtc(rangeEnd, 23, 59, 59, 999);

    const rule = rruleWithDtstart(rruleStr, dtstartUtc);
    return rule.between(from, to, true).map((d) => new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
}

/**
 * Exception row from roast_plan_batches for a recurring rule.
 */
export interface RecurrenceException {
    original_date: string; // The original recurrence date (ISO date string)
    scheduled_date: string; // Actual date (may differ from original if moved)
    exception_type: 'modified' | 'cancelled';
    // Overrides: if 'modified', these fields replace the master's values
    batch_size_kg?: number;
    target_roasted_kg?: number;
    bean_id?: string | null;
    bean_name?: string;
    machine_id?: string | null;
    roast_profile_id?: string | null;
    notes?: string;
    status?: string;
    [key: string]: unknown;
}

/**
 * Merged recurrence instance — combines master rule data with any exception overrides.
 */
export interface RecurrenceInstance {
    date: string; // ISO date string (yyyy-MM-dd)
    originalDate: string; // The original recurrence date
    exceptionType: 'normal' | 'modified' | 'cancelled';
    exception?: RecurrenceException; // Only present if modified or cancelled
}

/**
 * Merge expanded recurrence dates with exception rows.
 * - cancelled → excluded from result
 * - modified → instance data is overridden by the exception row
 * - no exception → normal instance
 *
 * @param expandedDates - Array of Date objects from expandRRuleInRange
 * @param exceptions - Array of exception rows from DB
 * @returns Merged instances (cancelled ones filtered out)
 */
export function mergeRecurrenceExceptions(
    expandedDates: Date[],
    exceptions: RecurrenceException[],
): RecurrenceInstance[] {
    // Build exception map keyed by original_date
    const exceptionMap = new Map<string, RecurrenceException>();
    for (const ex of exceptions) {
        exceptionMap.set(ex.original_date, ex);
    }

    const result: RecurrenceInstance[] = [];

    for (const date of expandedDates) {
        const dateStr = formatDateLocal(date);
        const ex = exceptionMap.get(dateStr);

        if (ex?.exception_type === 'cancelled') {
            // Skip cancelled instances
            continue;
        }

        result.push({
            date: dateStr,
            originalDate: dateStr,
            exceptionType: ex?.exception_type === 'modified' ? 'modified' : 'normal',
            exception: ex?.exception_type === 'modified' ? ex : undefined,
        });
    }

    // Also include exceptions whose original_date falls outside the expanded range
    // but has a scheduled_date that's been moved to a different date
    for (const ex of exceptions) {
        if (ex.exception_type === 'modified') {
            const matched = result.find((r) => r.originalDate === ex.original_date);
            if (!matched) {
                // This is a moved instance — include it with the scheduled_date
                result.push({
                    date: ex.scheduled_date,
                    originalDate: ex.original_date,
                    exceptionType: 'modified',
                    exception: ex,
                });
            }
        }
    }

    // Sort by date
    result.sort((a, b) => a.date.localeCompare(b.date));

    return result;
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

/** Local calendar date of `d` as a UTC instant on the same y/m/d (rrule's floating time). */
const toFloatingUtc = (d: Date, h = 0, m = 0, s = 0, ms = 0): Date =>
    new Date(Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), h, m, s, ms));

const rruleWithDtstart = (rruleStr: string, dtstart: Date): RRule => {
    const parsed = RRule.parseString(rruleStr);
    // UNTIL is an absolute instant; keep "occurrences up to its local date" in floating time.
    if (parsed.until) parsed.until = toFloatingUtc(parsed.until, 23, 59, 59, 999);
    return new RRule({ ...parsed, dtstart });
};

interface RRuleOptions {
    freq: Frequency;
    interval: number;
    count: number;
    until: Date;
    dtstart: Date;
}
