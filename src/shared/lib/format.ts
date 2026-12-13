/** Local month boundary as an absolute timestamp; offset 1 is the next month's exclusive bound. */
export const localMonthStartIso = (ym: string, offset = 0): string => {
    const match = /^(\d{4})-(0[1-9]|1[0-2])$/.exec(ym);
    if (!match || match[1] === '0000') throw new RangeError('Invalid calendar month');
    const boundary = new Date(0);
    // setFullYear avoids Date's special 1900 offset for years below 100.
    boundary.setFullYear(Number(match[1]), Number(match[2]) - 1 + offset, 1);
    boundary.setHours(0, 0, 0, 0);
    return boundary.toISOString();
};

export const sanitizeDecimal = (v: string) => v.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');

/** Live elapsed clock: floor fractional seconds. 90.6 → "1:30" */
export const formatElapsed = (secs: number): string => {
    const m = Math.floor(secs / 60);
    const s = Math.floor(secs % 60);
    return `${m}:${String(s).padStart(2, '0')}`;
};

/** History BBP sits before Charge; prefix minus instead of breaking m:ss math. */
export const formatSignedElapsed = (secs: number): string => `${secs < 0 ? '-' : ''}${formatElapsed(Math.abs(secs))}`;

/** Recorded duration: round fractional seconds; null → "—". 90.6 → "1:31" */
export const formatDuration = (seconds: number | null): string => {
    if (seconds == null) return '—';
    const total = Math.round(seconds);
    const m = Math.floor(total / 60);
    const s = total % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
};

/** Format ISO → "YY-MM-DD" in the local calendar day (or '—' on null). */
export const formatDateShort = (iso: string | null, timeZone?: string): string => {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return '—';
    const parts = new Intl.DateTimeFormat('en-CA', {
        timeZone,
        year: 'numeric',
        month: '2-digit',
        day: '2-digit',
    }).formatToParts(d);
    const year = parts.find((p) => p.type === 'year')?.value ?? '';
    const month = parts.find((p) => p.type === 'month')?.value ?? '';
    const day = parts.find((p) => p.type === 'day')?.value ?? '';
    return `${year.slice(-2)}-${month}-${day}`;
};

export const formatDateTimeShort = (iso: string | null, timeZone?: string): string => {
    const date = formatDateShort(iso, timeZone);
    if (!iso || date === '—') return '—';
    const time = new Intl.DateTimeFormat('en-GB', {
        timeZone,
        hour: '2-digit',
        minute: '2-digit',
        hourCycle: 'h23',
    }).format(new Date(iso));
    return `${date} ${time}`;
};

export const pctChange = (current: number, previous: number): string => {
    if (previous === 0) return '—';
    const diff = ((current - previous) / previous) * 100;
    return `${diff >= 0 ? '+' : ''}${Math.round(diff)}%`;
};
