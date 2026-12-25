export const sanitizeDecimal = (v: string) => v.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1');

/** Money field text while typing: "15500" → "15,500". `sanitizeDecimal` reads it back. */
export const groupDecimal = (v: string): string => {
    const [whole, fraction] = sanitizeDecimal(v).split('.');
    const grouped = whole.replace(/\B(?=(\d{3})+$)/g, ',');
    return fraction === undefined ? grouped : `${grouped}.${fraction}`;
};

/** Grams → "12.40", with a real minus sign. Pair with a kg unit. */
export const formatKg = (grams: number): string => {
    const text = (Math.abs(grams) / 1000).toFixed(2);
    return grams < 0 && Number(text) !== 0 ? `−${text}` : text;
};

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

export const formatAmount = (value: number, lang?: string): string => {
    if (!Number.isFinite(value)) return '';
    const locale = lang?.split('-')[0] || undefined;
    return Math.round(value).toLocaleString(locale);
};

/** ko→₩, ja→¥, zh→¥, else→$ (USD fallback). */
export const currencySymbol = (lang?: string): string => {
    const l = lang?.toLowerCase() ?? '';
    if (l.startsWith('ko')) return '₩';
    if (l.startsWith('ja')) return '¥';
    if (l.startsWith('zh')) return '¥';
    return '$';
};
