import { describe, expect, it } from 'vitest';
import {
    buildShippingSheetRows,
    cellText,
    decodeCsvBytes,
    MAX_TRACKING_PER_ORDER,
    matchKeyOf,
    matchResultEntries,
    parseCsv,
    parseMatchKey,
    parseResultRows,
} from './sheet';

describe('buildShippingSheetRows', () => {
    it('writes the match key first and lists active lines in one row per order', () => {
        const rows = buildShippingSheetRows(
            [
                {
                    orderId: 'o1',
                    platform: 'naver',
                    platformOrderId: '2026121812345678',
                    name: '받는분',
                    phone: '010',
                    phone2: '',
                    zipCode: '04524',
                    address: '서울 1',
                    message: '문 앞',
                },
            ],
            new Map([
                [
                    'o1',
                    [
                        { title: '원두', quantity: 2, status: 'active' },
                        { title: '취소품', quantity: 1, status: 'cancelled' },
                    ],
                ],
            ]),
        );
        expect(rows[0].slice(0, 2)).toEqual(['매칭키', '주문번호']);
        expect(rows[1].slice(0, 2)).toEqual(['NV-2026121812345678', '2026121812345678']);
        expect(rows[1]).toContain('원두 x2');
        expect(rows[1].join('|')).not.toContain('취소품');
    });
});

describe('match key', () => {
    it('round-trips each sales channel', () => {
        for (const platform of ['naver', 'cafe24', 'shopify']) {
            expect(parseMatchKey(matchKeyOf(platform, '20261218-0000012'))).toEqual({
                platform,
                orderNumber: '20261218-0000012',
            });
        }
    });

    it('keeps a bare order number without a channel', () => {
        expect(parseMatchKey('20261218-0000012')).toEqual({ platform: null, orderNumber: '20261218-0000012' });
    });
});

describe('parseResultRows', () => {
    it('prefers the match key column and skips a title row', () => {
        const parsed = parseResultRows([
            ['운송장 출력 결과'],
            ['주문번호', '매칭키', '운송장번호'],
            ['111', 'C24-111', '1234-5678-9012'],
            ['222', 'SH-222', ''],
            ['', '', ''],
        ]);
        expect(parsed).toEqual({
            ok: true,
            entries: [{ platform: 'cafe24', orderNumber: '111', trackingNumber: '123456789012', rowNumber: 3 }],
            skippedRows: [4],
        });
    });

    it('reads the key from an order number column too', () => {
        const parsed = parseResultRows([
            ['고객주문번호', '송장번호'],
            ['NV-2026', '999'],
        ]);
        expect(parsed.ok && parsed.entries[0]).toMatchObject({ platform: 'naver', orderNumber: '2026' });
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
        { id: 'n1', platform: 'naver', platform_order_id: 'A1' },
        { id: 'c1', platform: 'cafe24', platform_order_id: 'A1' },
        { id: 's2', platform: 'shopify', platform_order_id: 'B2' },
    ];
    const entry = (platform: string | null, orderNumber: string, trackingNumber: string, rowNumber: number) => ({
        platform,
        orderNumber,
        trackingNumber,
        rowNumber,
    });

    it('tells equal order numbers of two channels apart by key', () => {
        const result = matchResultEntries([entry('naver', 'A1', '111', 2), entry('cafe24', 'A1', '222', 3)], orders);
        expect(result.matched.map((m) => [m.orderId, m.trackingNumber])).toEqual([
            ['n1', '111'],
            ['c1', '222'],
        ]);
        expect(result.multiBox).toEqual([]);
    });

    it('skips a bare order number that two channels share', () => {
        const result = matchResultEntries([entry(null, 'A1', '111', 2), entry(null, 'B2', '333', 3)], orders);
        expect(result.ambiguous).toEqual(['A1']);
        expect(result.matched.map((m) => m.orderId)).toEqual(['s2']);
    });

    it('groups the boxes of one order and dedupes a re-printed label', () => {
        const result = matchResultEntries(
            [
                entry('naver', 'A1', '111', 2),
                entry('naver', 'A1', '111', 3),
                entry('shopify', 'B2', '444', 4),
                entry('shopify', 'B2', '555', 5),
                entry('cafe24', 'ZZ', '666', 6),
            ],
            orders,
        );
        expect(result.matched).toEqual([
            {
                orderId: 'n1',
                platform: 'naver',
                platformOrderId: 'A1',
                trackingNumber: '111',
                trackingNumbers: ['111'],
                rowNumber: 2,
            },
            {
                orderId: 's2',
                platform: 'shopify',
                platformOrderId: 'B2',
                trackingNumber: '444',
                trackingNumbers: ['444', '555'],
                rowNumber: 4,
            },
        ]);
        expect(result.multiBox).toEqual([{ matchKey: 'SH-B2', platform: 'shopify', count: 2 }]);
        expect(result.unknown.map((e) => e.orderNumber)).toEqual(['ZZ']);
    });

    it('holds back an order with more boxes than the limit', () => {
        const rows = Array.from({ length: MAX_TRACKING_PER_ORDER + 1 }, (_, i) => entry('naver', 'A1', `9${i}`, i + 2));
        const result = matchResultEntries(rows, orders);
        expect(result.matched).toEqual([]);
        expect(result.tooMany).toEqual(['NV-A1']);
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
