import type { ShippingQueueOrder } from '@entities/order';
import { CARRIER_OPTIONS, type ClientCarrierId } from '@shared/lib/carriers';
import { parseCsv } from './csv';

const ORDER_HEADERS = [
    '주문번호',
    '주문 번호',
    '고객주문번호',
    '쇼핑몰주문번호',
    'order_id',
    'order id',
    'order no',
    'orderno',
];
const TRACKING_HEADERS = [
    '운송장번호',
    '운송장 번호',
    '송장번호',
    '송장 번호',
    'tracking',
    'tracking_no',
    'tracking number',
];
const CARRIER_HEADERS = ['택배사', '배송사', 'carrier', 'courier'];

const norm = (s: string) => s.trim().toLowerCase().replace(/\s+/g, ' ');

function findColumn(header: string[], names: string[]): number {
    const wanted = names.map(norm);
    return header.findIndex((h) => wanted.includes(norm(h)));
}

/** '한진택배' / 'CJ Logistics' / 'cj' → carrier id; unknown text → null. */
export function carrierFromText(text: string): ClientCarrierId | null {
    const t = norm(text).replace(/\s/g, '');
    if (!t) return null;
    for (const c of CARRIER_OPTIONS) {
        const candidates = [c.id, c.labelKo, c.labelEn].map((v) => norm(v).replace(/\s/g, ''));
        if (candidates.some((v) => v === t || (t.length >= 2 && (v.startsWith(t) || t.startsWith(v))))) return c.id;
    }
    if (t.includes('대한통운') || t.startsWith('cj')) return 'cj';
    return null;
}

export interface TrackingRow {
    rowNumber: number;
    orderNo: string;
    trackingNumber: string;
    carrier: ClientCarrierId | null;
    /** Excel turned a long number into `6.01235E+11` — the digits are lost and cannot be matched. */
    mangled?: boolean;
}

/**
 * Korean courier programs and Excel's plain "CSV" save CP949 (EUC-KR), not UTF-8. Decode as strict
 * UTF-8 first and fall back to EUC-KR, so headers like 주문번호 are readable either way.
 */
export function decodeTrackingFile(bytes: ArrayBuffer): string {
    try {
        return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
    } catch {
        return new TextDecoder('euc-kr').decode(bytes);
    }
}

const SCIENTIFIC = /^\d+(\.\d+)?e\+\d+$/i;

export type ParseTrackingResult = { ok: true; rows: TrackingRow[] } | { ok: false; error: 'missing_columns' | 'empty' };

export function parseTrackingFile(text: string): ParseTrackingResult {
    const table = parseCsv(text);
    if (table.length < 2) return { ok: false, error: 'empty' };
    const header = table[0];
    const orderCol = findColumn(header, ORDER_HEADERS);
    const trackingCol = findColumn(header, TRACKING_HEADERS);
    const carrierCol = findColumn(header, CARRIER_HEADERS);
    if (orderCol < 0 || trackingCol < 0) return { ok: false, error: 'missing_columns' };

    const rows: TrackingRow[] = [];
    table.slice(1).forEach((r, i) => {
        const orderNo = (r[orderCol] ?? '').trim().replace(/^'/, '');
        const trackingNumber = (r[trackingCol] ?? '').replace(/[\s-]/g, '');
        if (!orderNo && !trackingNumber) return;
        const mangled = SCIENTIFIC.test(orderNo) || SCIENTIFIC.test(trackingNumber);
        rows.push({
            rowNumber: i + 2,
            orderNo,
            trackingNumber,
            carrier: carrierCol >= 0 ? carrierFromText(r[carrierCol] ?? '') : null,
            ...(mangled ? { mangled: true } : {}),
        });
    });
    return { ok: true, rows };
}

export interface MatchedShipment {
    order: ShippingQueueOrder;
    trackingNumber: string;
    carrier: ClientCarrierId;
}

export interface TrackingMatch {
    matched: MatchedShipment[];
    /** Order number not in the awaiting-shipment queue (already shipped, cancelled, typo). */
    unmatched: TrackingRow[];
    /** Row without a tracking number. */
    invalid: TrackingRow[];
    /** Number shown as `1.23E+11` by Excel — re-export with the column formatted as text. */
    mangled: TrackingRow[];
    /** Same order number more than once — the first row wins, the rest are listed here. */
    duplicates: TrackingRow[];
}

export function matchTracking(
    rows: TrackingRow[],
    queue: ShippingQueueOrder[],
    defaultCarrier: ClientCarrierId,
): TrackingMatch {
    const byOrderNo = new Map(queue.map((o) => [o.platform_order_id, o]));
    const seen = new Set<string>();
    const result: TrackingMatch = { matched: [], unmatched: [], invalid: [], mangled: [], duplicates: [] };
    for (const row of rows) {
        if (row.mangled) {
            result.mangled.push(row);
            continue;
        }
        if (!row.trackingNumber || !row.orderNo) {
            result.invalid.push(row);
            continue;
        }
        if (seen.has(row.orderNo)) {
            result.duplicates.push(row);
            continue;
        }
        seen.add(row.orderNo);
        const order = byOrderNo.get(row.orderNo);
        if (!order) {
            result.unmatched.push(row);
            continue;
        }
        result.matched.push({ order, trackingNumber: row.trackingNumber, carrier: row.carrier ?? defaultCarrier });
    }
    return result;
}
