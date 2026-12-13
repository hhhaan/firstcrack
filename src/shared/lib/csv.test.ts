import { describe, expect, it } from 'vitest';
import { escapeCsvField, escapeCsvText } from './csv';

describe('escapeCsvField', () => {
    it('leaves numeric cells untouched, including negatives', () => {
        expect(escapeCsvField('-1.5')).toBe('-1.5');
        expect(escapeCsvField('180')).toBe('180');
    });
});

describe('escapeCsvText', () => {
    it.each(['=', '+', '-', '@', '\t'])('prefixes a quote when text starts with %j', (trigger) => {
        expect(escapeCsvText(`${trigger}SUM(A1)`)).toBe(`'${trigger}SUM(A1)`);
    });

    it('prefixes a leading carriage return and still quotes it', () => {
        expect(escapeCsvText('\rcmd')).toBe(`"'\rcmd"`);
    });

    it('keeps CSV quoting after the prefix', () => {
        expect(escapeCsvText('=HYPERLINK("http://x","a,b")')).toBe(`"'=HYPERLINK(""http://x"",""a,b"")"`);
        expect(escapeCsvText('-a\nb')).toBe(`"'-a\nb"`);
    });

    it('leaves normal text unchanged', () => {
        expect(escapeCsvText('Colombia, Pink Bourbon')).toBe('"Colombia, Pink Bourbon"');
        expect(escapeCsvText('Ethiopia')).toBe('Ethiopia');
        expect(escapeCsvText('')).toBe('');
    });
});
