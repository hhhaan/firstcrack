import { describe, expect, it } from 'vitest';
import { csvCell, parseCsv, toCsv, UTF8_BOM } from './csv';

describe('csv', () => {
    it('round-trips quotes, commas and newlines', () => {
        const rows = [
            ['주문번호', '메모'],
            ['A-1', '문 앞, "벨" 누르지\n마세요'],
        ];
        const text = toCsv(rows);
        expect(text.startsWith(UTF8_BOM)).toBe(true);
        expect(parseCsv(text)).toEqual(rows);
    });

    it('neutralizes spreadsheet formulas', () => {
        expect(csvCell('=HYPERLINK("x")')).toBe(`"'=HYPERLINK(""x"")"`);
        expect(csvCell('+821000')).toBe("'+821000");
        expect(csvCell('010-1234')).toBe('010-1234');
    });

    it('drops blank lines and handles CRLF', () => {
        expect(parseCsv('a,b\r\n\r\n1,2\r\n')).toEqual([
            ['a', 'b'],
            ['1', '2'],
        ]);
    });
});
