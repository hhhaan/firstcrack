import type { ShippingQueueOrder } from '@entities/order';
import { describe, expect, it } from 'vitest';
import { buildCourierSheet } from './courierSheet';
import { parseCsv } from './csv';
import { carrierFromText, decodeTrackingFile, matchTracking, parseTrackingFile } from './trackingImport';

const order = (id: string, platformOrderId: string, withShipping = true): ShippingQueueOrder => ({
    id,
    platform: 'cafe24',
    platform_order_id: platformOrderId,
    buyer_name: '주문자',
    ordered_at: '2026-12-20T01:00:00Z',
    status: 'paid',
    fulfilled_at: null,
    order_lines: [
        { title: '에티오피아 200g', quantity: 2, status: 'active', product_id: 'p1' },
        { title: '취소된 품목', quantity: 1, status: 'cancelled', product_id: 'p2' },
    ],
    order_shipping: withShipping
        ? {
              order_id: id,
              user_id: 'u',
              recipient_name: '받는이',
              phone: null,
              mobile: '010-0000-0000',
              zipcode: '04524',
              address1: '서울',
              address2: '3층',
              message: null,
              updated_at: '',
          }
        : null,
});

describe('carrierFromText', () => {
    it.each([
        ['CJ대한통운', 'cj'],
        ['대한통운', 'cj'],
        ['한진택배', 'hanjin'],
        ['한진', 'hanjin'],
        ['우체국택배', 'post_office'],
        ['Lotte', 'lotte'],
        ['', null],
        ['모름', null],
    ])('%s → %s', (text, id) => {
        expect(carrierFromText(text)).toBe(id);
    });
});

describe('parseTrackingFile', () => {
    it('finds columns by Korean header names and strips dashes', () => {
        const res = parseTrackingFile(
            '\uFEFF받는분,주문번호,운송장번호,택배사\n홍,20261220-0000001,6012-3456-7890,한진택배\n',
        );
        expect(res).toEqual({
            ok: true,
            rows: [{ rowNumber: 2, orderNo: '20261220-0000001', trackingNumber: '601234567890', carrier: 'hanjin' }],
        });
    });

    it('rejects a file without the required columns', () => {
        expect(parseTrackingFile('a,b\n1,2')).toEqual({ ok: false, error: 'missing_columns' });
        expect(parseTrackingFile('주문번호,운송장번호')).toEqual({ ok: false, error: 'empty' });
    });
});

describe('decodeTrackingFile', () => {
    // `printf '주문번호,운송장번호,택배사\r\n20261220-0000001,601234567890,한진택배\r\n' | iconv -t cp949 | base64`
    const CP949 = 'wda5rrn4yKMsv+6828DlufjIoyzFw7nou+cNCjIwMjYxMjIwLTAwMDAwMDEsNjAxMjM0NTY3ODkwLMfRwfjFw7noDQo=';
    const bytes = (b64: string) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0)).buffer;

    it('reads a CP949 file saved by Excel or a courier program', () => {
        const res = parseTrackingFile(decodeTrackingFile(bytes(CP949)));
        expect(res).toEqual({
            ok: true,
            rows: [{ rowNumber: 2, orderNo: '20261220-0000001', trackingNumber: '601234567890', carrier: 'hanjin' }],
        });
    });

    it('reads UTF-8 with BOM unchanged', () => {
        const utf8 = new TextEncoder().encode('\uFEFF주문번호,운송장번호\n1,2\n').buffer;
        expect(parseTrackingFile(decodeTrackingFile(utf8))).toMatchObject({ ok: true, rows: [{ orderNo: '1' }] });
    });
});

describe('matchTracking', () => {
    it('sets aside numbers Excel rewrote in scientific notation', () => {
        const parsed = parseTrackingFile('주문번호,운송장번호\nA,6.01235E+11\n');
        if (!parsed.ok) throw new Error('parse failed');
        const res = matchTracking(parsed.rows, [order('1', 'A')], 'cj');
        expect(res.matched).toHaveLength(0);
        expect(res.mangled.map((r) => r.rowNumber)).toEqual([2]);
    });

    it('classifies matched, unknown, blank and duplicate rows', () => {
        const queue = [order('1', 'A'), order('2', 'B')];
        const res = matchTracking(
            [
                { rowNumber: 2, orderNo: 'A', trackingNumber: '111', carrier: null },
                { rowNumber: 3, orderNo: 'A', trackingNumber: '222', carrier: null },
                { rowNumber: 4, orderNo: 'Z', trackingNumber: '333', carrier: 'hanjin' },
                { rowNumber: 5, orderNo: 'B', trackingNumber: '', carrier: null },
            ],
            queue,
            'cj',
        );
        expect(res.matched).toEqual([{ order: queue[0], trackingNumber: '111', carrier: 'cj' }]);
        expect(res.duplicates.map((r) => r.rowNumber)).toEqual([3]);
        expect(res.unmatched.map((r) => r.orderNo)).toEqual(['Z']);
        expect(res.invalid.map((r) => r.rowNumber)).toEqual([5]);
    });

    it('handles a 5,000-order day without quadratic matching', () => {
        const queue = Array.from({ length: 5000 }, (_, i) => order(String(i), `O-${i}`));
        const rows = queue.map((o, i) => ({
            rowNumber: i + 2,
            orderNo: o.platform_order_id,
            trackingNumber: `T${i}`,
            carrier: null,
        }));
        const started = performance.now();
        const res = matchTracking(rows, queue, 'cj');
        expect(res.matched).toHaveLength(5000);
        expect(performance.now() - started).toBeLessThan(500);
    });
});

describe('buildCourierSheet', () => {
    it('writes one row per order with active lines only and counts missing recipients', () => {
        const sheet = buildCourierSheet([order('1', 'A'), order('2', 'B', false)]);
        const rows = parseCsv(sheet.csv);
        expect(rows[0][0]).toBe('주문번호');
        expect(rows[1]).toEqual([
            'A',
            '받는이',
            '',
            '010-0000-0000',
            '04524',
            '서울',
            '3층',
            '',
            '에티오피아 200g x2',
            '2',
            '주문자',
            '2026-12-20T01:00:00Z',
        ]);
        expect(rows[2][1]).toBe('주문자');
        expect(sheet.missingRecipient).toBe(1);
    });
});
