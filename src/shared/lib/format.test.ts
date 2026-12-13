import { describe, expect, it } from 'vitest';
import {
    currencySymbol,
    formatAmount,
    formatDateShort,
    formatDateTimeShort,
    formatDuration,
    formatElapsed,
    formatSignedElapsed,
    pctChange,
    sanitizeDecimal,
} from './format';

describe('sanitizeDecimal', () => {
    it('strips non-digits and keeps a single decimal point', () => {
        expect(sanitizeDecimal('12.3.4abc')).toBe('12.34');
        expect(sanitizeDecimal('1,2a3')).toBe('123');
        expect(sanitizeDecimal('')).toBe('');
    });
});

describe('formatElapsed', () => {
    it('formats seconds as m:ss with floored seconds', () => {
        expect(formatElapsed(0)).toBe('0:00');
        expect(formatElapsed(65)).toBe('1:05');
        expect(formatElapsed(90.6)).toBe('1:30');
        expect(formatElapsed(125.9)).toBe('2:05');
    });
});

describe('formatSignedElapsed', () => {
    it('prefixes minus for times before Charge', () => {
        expect(formatSignedElapsed(-180)).toBe('-3:00');
        expect(formatSignedElapsed(-90)).toBe('-1:30');
        expect(formatSignedElapsed(90.6)).toBe('1:30');
    });
});

describe('formatDuration', () => {
    it('returns em dash for null and rounds fractional seconds', () => {
        expect(formatDuration(null)).toBe('—');
        expect(formatDuration(0)).toBe('0:00');
        expect(formatDuration(65.4)).toBe('1:05');
        expect(formatDuration(65.6)).toBe('1:06');
        expect(formatDuration(90.6)).toBe('1:31');
        expect(formatDuration(59.6)).toBe('1:00');
        expect(formatDuration(119.6)).toBe('2:00');
    });
});

describe('formatDateShort', () => {
    it('formats noon-UTC ISO to YY-MM-DD or em dash', () => {
        expect(formatDateShort(null)).toBe('—');
        expect(formatDateShort('2024-03-15T12:00:00.000Z', 'UTC')).toBe('24-03-15');
    });

    // #496: history used UTC ISO prefix (26-09-18) while dashboard used local KST (Sep 19).
    it('uses the local calendar day on a late-evening UTC timestamp in Asia/Seoul', () => {
        // 2026-09-19 02:02 KST — same session as the dashboard/history mismatch.
        const iso = '2026-09-18T17:02:00.000Z';
        expect(formatDateShort(iso, 'Asia/Seoul')).toBe('26-09-19');
    });
});

describe('formatDateTimeShort', () => {
    it('includes local hours and minutes without seconds', () => {
        expect(formatDateTimeShort('2026-10-21T14:35:59')).toBe('26-10-21 14:35');
    });

    it('uses the same timezone for the date and time, including midnight', () => {
        expect(formatDateTimeShort('2026-09-18T17:02:59Z', 'Asia/Seoul')).toBe('26-09-19 02:02');
        expect(formatDateTimeShort('2026-09-18T15:00:00Z', 'Asia/Seoul')).toBe('26-09-19 00:00');
        expect(formatDateTimeShort('2026-09-18T17:02:59Z', 'UTC')).toBe('26-09-18 17:02');
    });

    it('returns an em dash for missing or invalid dates', () => {
        expect(formatDateTimeShort(null)).toBe('—');
        expect(formatDateTimeShort('')).toBe('—');
        expect(formatDateTimeShort('invalid')).toBe('—');
    });
});

describe('pctChange', () => {
    it('formats signed percent and dashes when previous is zero', () => {
        expect(pctChange(110, 100)).toBe('+10%');
        expect(pctChange(90, 100)).toBe('-10%');
        expect(pctChange(50, 0)).toBe('—');
        expect(pctChange(100, 100)).toBe('+0%');
    });
});

describe('formatAmount', () => {
    it('rounds and groups amounts with the language locale', () => {
        expect(formatAmount(1234.6, 'ko-KR')).toBe('1,235');
        expect(formatAmount(-1234.6, 'en-US')).toBe('-1,235');
        expect(formatAmount(1234.6, 'de-DE')).toBe('1.235');
        expect(formatAmount(0, 'ja-JP')).toBe('0');
    });

    it('hides non-finite amounts', () => {
        expect(formatAmount(Number.NaN, 'en')).toBe('');
        expect(formatAmount(Number.POSITIVE_INFINITY, 'en')).toBe('');
        expect(formatAmount(Number.NEGATIVE_INFINITY, 'en')).toBe('');
    });
});

describe('currencySymbol', () => {
    it('uses the locale currency symbol with a dollar fallback', () => {
        expect(currencySymbol('KO-KR')).toBe('₩');
        expect(currencySymbol('ja-JP')).toBe('¥');
        expect(currencySymbol('zh-CN')).toBe('¥');
        expect(currencySymbol('en-US')).toBe('$');
        expect(currencySymbol('de-DE')).toBe('$');
        expect(currencySymbol()).toBe('$');
    });
});
