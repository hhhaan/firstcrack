import { describe, expect, it } from 'vitest';
import { formatAmount, formatKrw, parseMoneyInput } from './format';

describe('money in a currency with cents (en → $)', () => {
    it('keeps the decimal part of a typed price', () => {
        expect(parseMoneyInput('8.75', 'en')).toBe(8.75);
        expect(parseMoneyInput('1,234.5', 'en')).toBe(1234.5);
    });

    it('shows up to two fraction digits', () => {
        expect(formatAmount(8.75, 'en')).toBe('8.75');
        expect(formatAmount(17.784, 'en')).toBe('17.78');
        expect(formatAmount(1200, 'en')).toBe('1,200');
        expect(formatKrw(8.75, 'en')).toBe('$8.75');
    });
});

describe('money in a whole-unit currency', () => {
    it('parses Korean input exactly as before, separators included', () => {
        expect(parseMoneyInput('12,000', 'ko')).toBe(12000);
        expect(parseMoneyInput('12000', 'ko')).toBe(12000);
        expect(parseMoneyInput('12.5', 'ko')).toBe(125);
        expect(parseMoneyInput('', 'ko')).toBe(0);
    });

    it('formats Korean and Japanese amounts as whole numbers', () => {
        expect(formatAmount(12000, 'ko')).toBe('12,000');
        expect(formatAmount(8.75, 'ko')).toBe('9');
        expect(formatAmount(8.75, 'ja')).toBe('9');
        expect(formatKrw(12000, 'ko')).toBe('₩12,000');
    });
});
