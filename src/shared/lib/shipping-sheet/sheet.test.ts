import { describe, expect, it } from 'vitest';
import { buildShippingSheetRows, cellText, decodeCsvBytes, matchResultEntries, parseCsv, parseResultRows } from './sheet';

describe('buildShippingSheetRows', () => {
    it('lists active lines and keeps order numbers as text', () => {
        const rows = buildShippingSheetRows(
            [{ orderId: 'o1', platformOrderId: '2026121812345678', name: '받는분', phone: '010', phone2: '', zipCode: '04524', address: '서울 1', message: '문 앞' }],
            new Map([
                ['o1', [
                    { title: '원두', quantity: 2, status: 'active' },
                    { title: '취소품', quantity: 1, status: 'cancelled' },
                ]],
            ]),
        );
        expect(rows[0][0]).toBe('주문번호');
        expect(rows[1][0]).toBe('2026121812345678');
        expect(rows[1]).toContain('원두 x2');
        expect(rows[1].join('|')).not.toContain('취소품');
    });
});

describe('parseResultRows', () => {
    it('finds the header below a title row and strips dashes from tracking numbers', () => {
        const parsed = parseResultRows([
            ['운송장 출력 결과'],
            ['메모', '주문번호', '운송장번호'],
            ['', 'A1', '1234-5678-9012'],
            ['', 'A2', ''],
            ['', '', ''],
        ]);
        expect(parsed).toEqual({
            ok: true,
            entries: [{ orderNumber: 'A1', trackingNumber: '123456789012', rowNumber: 3 }],
            skippedRows: [4],
        });
    });

    it('reads integer cells without exponent notation', () => {
        expect(cellText(123456789012)).toBe('123456789012');
    });

    it('reports a missing order column', () => {
        expect(parseResultRows([['송장번호'], ['1']])).toEqual({ ok: false, reason: 'no_order_column' });
    });

    it('reports a file with no known header', () => {
        expect(parseResultRows([['a', 'b']])).toEqual({ ok: false, reason: 'no_header' });
    });
});

describe('matchResultEntries', () => {
    const orders = [
        { id: 'o1', platform_order_id: 'A1' },
        { id: 'o2', platform_order_id: 'A2' },
    ];

    it('matches by order number, dedupes repeats and skips conflicts', () => {
        const result = matchResultEntries(
            [
                { orderNumber: 'A1', trackingNumber: '111', rowNumber: 2 },
                { orderNumber: 'A1', trackingNumber: '111', rowNumber: 3 },
                { orderNumber: 'A2', trackingNumber: '222', rowNumber: 4 },
                { orderNumber: 'A2', trackingNumber: '333', rowNumber: 5 },
                { orderNumber: 'ZZ', trackingNumber: '444', rowNumber: 6 },
            ],
            orders,
        );
        expect(result.matched).toEqual([{ orderId: 'o1', platformOrderId: 'A1', trackingNumber: '111', rowNumber: 2 }]);
        expect(result.conflicting).toEqual(['A2']);
        expect(result.unknown.map((e) => e.orderNumber)).toEqual(['ZZ']);
    });
});

describe('csv', () => {
    it('parses quoted fields and strips the BOM', () => {
        expect(parseCsv('\uFEFF주문번호,송장번호\r\n"A,1","12""3"\n')).toEqual([
            ['주문번호', '송장번호'],
            ['A,1', '12"3'],
        ]);
    });

    it('falls back to EUC-KR', () => {
        expect(decodeCsvBytes(new Uint8Array([0xc1, 0xd6, 0xb9, 0xae]))).toBe('주문');
    });
});
