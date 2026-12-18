/**
 * Parcel label sheet: the upload file a roastery feeds to its carrier's label program, and the
 * result file that comes back with tracking numbers.
 *
 * Carrier label programs map upload columns themselves, so one sheet with plain Korean headers
 * serves every carrier. The order number column is what ties the result file back to an order.
 */

export const SHIPPING_SHEET_HEADERS = [
    '주문번호',
    '받는분',
    '받는분 전화',
    '받는분 전화2',
    '우편번호',
    '주소',
    '상품명',
    '수량',
    '배송메모',
] as const;

export type SheetRecipient = {
    orderId: string;
    platformOrderId: string;
    name: string;
    phone: string;
    phone2: string;
    zipCode: string;
    address: string;
    message: string;
};

export type SheetOrderLine = { title: string; quantity: number; status: string };

/** One row per order; product names are joined so a parcel carries one label. */
export const buildShippingSheetRows = (
    recipients: SheetRecipient[],
    linesByOrder: ReadonlyMap<string, SheetOrderLine[]>,
): string[][] => [
    [...SHIPPING_SHEET_HEADERS],
    ...recipients.map((r) => {
        const lines = (linesByOrder.get(r.orderId) ?? []).filter((l) => l.status === 'active');
        const items = lines.map((l) => (l.quantity > 1 ? `${l.title} x${l.quantity}` : l.title)).join(', ');
        const quantity = lines.reduce((sum, l) => sum + l.quantity, 0);
        return [r.platformOrderId, r.name, r.phone, r.phone2, r.zipCode, r.address, items, String(quantity || 1), r.message];
    }),
];

const ORDER_HEADER_ALIASES = ['주문번호', '고객주문번호', '쇼핑몰주문번호', '주문 번호', '오더번호', 'orderno', 'orderid', 'order_id', 'order number'];
const TRACKING_HEADER_ALIASES = ['운송장번호', '송장번호', '운송장', '송장', '등기번호', 'trackingnumber', 'tracking_no', 'tracking'];

const normalizeHeader = (value: string) => value.replace(/\s+/g, '').toLowerCase();

const findColumn = (header: string[], aliases: string[]): number => {
    const normalized = header.map(normalizeHeader);
    for (const alias of aliases.map(normalizeHeader)) {
        const exact = normalized.indexOf(alias);
        if (exact >= 0) return exact;
    }
    for (const alias of aliases.map(normalizeHeader)) {
        const partial = normalized.findIndex((h) => h.includes(alias));
        if (partial >= 0) return partial;
    }
    return -1;
};

export type ResultEntry = { orderNumber: string; trackingNumber: string; rowNumber: number };

export type ResultParse =
    | { ok: true; entries: ResultEntry[]; skippedRows: number[] }
    | { ok: false; reason: 'no_header' | 'no_order_column' | 'no_tracking_column' };

/** Cell → text. Numbers come back from spreadsheets as floats; tracking numbers are integers. */
export const cellText = (value: unknown): string => {
    if (value == null) return '';
    if (typeof value === 'number') return Number.isInteger(value) ? value.toFixed(0) : String(value);
    return String(value).trim();
};

/**
 * Find the header row (within the first 10 rows), then read order number + tracking number pairs.
 * Rows without either value are skipped and reported by their 1-based row number.
 */
export const parseResultRows = (rows: unknown[][]): ResultParse => {
    // A title row like "운송장 출력 결과" can match one alias, so prefer a row that has both columns.
    const candidates = rows.slice(0, 10).map((row) => {
        const header = row.map(cellText);
        return [findColumn(header, ORDER_HEADER_ALIASES) >= 0, findColumn(header, TRACKING_HEADER_ALIASES) >= 0];
    });
    const both = candidates.findIndex(([order, tracking]) => order && tracking);
    const headerIndex = both >= 0 ? both : candidates.findIndex(([order, tracking]) => order || tracking);
    if (headerIndex < 0) return { ok: false, reason: 'no_header' };
    const header = rows[headerIndex].map(cellText);
    const orderCol = findColumn(header, ORDER_HEADER_ALIASES);
    const trackingCol = findColumn(header, TRACKING_HEADER_ALIASES);
    if (orderCol < 0) return { ok: false, reason: 'no_order_column' };
    if (trackingCol < 0 || trackingCol === orderCol) return { ok: false, reason: 'no_tracking_column' };

    const entries: ResultEntry[] = [];
    const skippedRows: number[] = [];
    rows.slice(headerIndex + 1).forEach((row, i) => {
        const rowNumber = headerIndex + i + 2;
        const orderNumber = cellText(row[orderCol]);
        // Carrier programs print tracking numbers with dashes (1234-5678-9012); platforms want digits.
        const trackingNumber = cellText(row[trackingCol]).replace(/[\s-]/g, '');
        if (!orderNumber && !trackingNumber) return;
        if (!orderNumber || !trackingNumber) skippedRows.push(rowNumber);
        else entries.push({ orderNumber, trackingNumber, rowNumber });
    });
    return { ok: true, entries, skippedRows };
};

export type MatchableOrder = { id: string; platform_order_id: string };

export type ResultMatch = {
    matched: { orderId: string; platformOrderId: string; trackingNumber: string; rowNumber: number }[];
    unknown: ResultEntry[];
    /** Same order listed twice with different tracking numbers — never dispatched automatically. */
    conflicting: string[];
};

/** Match result rows to orders by the platform order number written into the upload sheet. */
export const matchResultEntries = (entries: ResultEntry[], orders: MatchableOrder[]): ResultMatch => {
    const byNumber = new Map(orders.map((o) => [o.platform_order_id, o]));
    const tracking = new Map<string, Set<string>>();
    for (const e of entries) {
        const set = tracking.get(e.orderNumber) ?? new Set<string>();
        set.add(e.trackingNumber);
        tracking.set(e.orderNumber, set);
    }
    const conflicting = [...tracking].filter(([, set]) => set.size > 1).map(([number]) => number);
    const seen = new Set<string>();
    const matched: ResultMatch['matched'] = [];
    const unknown: ResultEntry[] = [];
    for (const e of entries) {
        const order = byNumber.get(e.orderNumber);
        if (!order) {
            unknown.push(e);
            continue;
        }
        if (conflicting.includes(e.orderNumber) || seen.has(e.orderNumber)) continue;
        seen.add(e.orderNumber);
        matched.push({ orderId: order.id, platformOrderId: e.orderNumber, trackingNumber: e.trackingNumber, rowNumber: e.rowNumber });
    }
    return { matched, unknown, conflicting };
};

/** Minimal RFC 4180 CSV reader (quoted fields, doubled quotes, CRLF). */
export const parseCsv = (text: string): string[][] => {
    const rows: string[][] = [];
    let row: string[] = [];
    let field = '';
    let quoted = false;
    const src = text.replace(/^\uFEFF/, '');
    for (let i = 0; i < src.length; i++) {
        const ch = src[i];
        if (quoted) {
            if (ch === '"' && src[i + 1] === '"') {
                field += '"';
                i++;
            } else if (ch === '"') quoted = false;
            else field += ch;
        } else if (ch === '"') quoted = true;
        else if (ch === ',') {
            row.push(field);
            field = '';
        } else if (ch === '\n' || ch === '\r') {
            if (ch === '\r' && src[i + 1] === '\n') i++;
            row.push(field);
            rows.push(row);
            row = [];
            field = '';
        } else field += ch;
    }
    if (field || row.length) {
        row.push(field);
        rows.push(row);
    }
    return rows;
};

/** Korean carrier programs often save CSV in EUC-KR; fall back when UTF-8 decoding breaks. */
export const decodeCsvBytes = (bytes: Uint8Array): string => {
    const utf8 = new TextDecoder('utf-8').decode(bytes);
    if (!utf8.includes('\uFFFD')) return utf8;
    try {
        return new TextDecoder('euc-kr').decode(bytes);
    } catch {
        return utf8;
    }
};
