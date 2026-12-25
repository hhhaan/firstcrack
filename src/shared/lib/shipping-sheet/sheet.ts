/**
 * Parcel label sheet: the upload file a roastery feeds to its carrier's label program, and the
 * result file that comes back with tracking numbers.
 *
 * Carrier label programs map upload columns themselves, so one sheet with plain Korean headers
 * serves every carrier. The match key column (sales channel + order number, e.g. `NV-2026…`) is
 * what ties the result file back to an order: the prefix keeps two channels' equal order numbers
 * apart, and the letters stop a carrier program from reading a long number as a float and
 * rounding its last digits.
 */

const KEY_PREFIX: Record<string, string> = { naver: 'NV', cafe24: 'C24', shopify: 'SH' };
const PREFIX_PLATFORM = Object.fromEntries(Object.entries(KEY_PREFIX).map(([platform, prefix]) => [prefix, platform]));

export const matchKeyOf = (platform: string, platformOrderId: string): string =>
    KEY_PREFIX[platform] ? `${KEY_PREFIX[platform]}-${platformOrderId}` : platformOrderId;

/** `NV-123` → naver/123. A bare order number keeps `platform: null` and is matched across channels. */
export const parseMatchKey = (value: string): { platform: string | null; orderNumber: string } => {
    const m = /^([A-Za-z0-9]+)-(.+)$/.exec(value.trim());
    const platform = m ? PREFIX_PLATFORM[m[1].toUpperCase()] : undefined;
    return platform ? { platform, orderNumber: m![2].trim() } : { platform: null, orderNumber: value.trim() };
};

export const SHIPPING_SHEET_HEADERS = [
    '매칭키',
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
    platform: string;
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
        return [
            matchKeyOf(r.platform, r.platformOrderId),
            r.platformOrderId,
            r.name,
            r.phone,
            r.phone2,
            r.zipCode,
            r.address,
            items,
            String(quantity || 1),
            r.message,
        ];
    }),
];

const KEY_HEADER_ALIASES = ['매칭키', 'matchkey', 'match_key'];
const ORDER_HEADER_ALIASES = [
    '주문번호',
    '고객주문번호',
    '쇼핑몰주문번호',
    '주문 번호',
    '오더번호',
    'orderno',
    'orderid',
    'order_id',
    'order number',
];
const TRACKING_HEADER_ALIASES = [
    '운송장번호',
    '송장번호',
    '운송장',
    '송장',
    '등기번호',
    'trackingnumber',
    'tracking_no',
    'tracking',
];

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

export type ResultEntry = { platform: string | null; orderNumber: string; trackingNumber: string; rowNumber: number };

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
    const columnsOf = (row: unknown[]) => {
        const header = row.map(cellText);
        const key = findColumn(header, KEY_HEADER_ALIASES);
        return {
            key,
            order: key >= 0 ? key : findColumn(header, ORDER_HEADER_ALIASES),
            tracking: findColumn(header, TRACKING_HEADER_ALIASES),
        };
    };
    const candidates = rows.slice(0, 10).map(columnsOf);
    const both = candidates.findIndex((c) => c.order >= 0 && c.tracking >= 0);
    const headerIndex = both >= 0 ? both : candidates.findIndex((c) => c.order >= 0 || c.tracking >= 0);
    if (headerIndex < 0) return { ok: false, reason: 'no_header' };
    const { order: orderCol, tracking: trackingCol } = candidates[headerIndex];
    if (orderCol < 0) return { ok: false, reason: 'no_order_column' };
    if (trackingCol < 0 || trackingCol === orderCol) return { ok: false, reason: 'no_tracking_column' };

    const entries: ResultEntry[] = [];
    const skippedRows: number[] = [];
    rows.slice(headerIndex + 1).forEach((row, i) => {
        const rowNumber = headerIndex + i + 2;
        const { platform, orderNumber } = parseMatchKey(cellText(row[orderCol]));
        // Carrier programs print tracking numbers with dashes (1234-5678-9012); platforms want digits.
        const trackingNumber = cellText(row[trackingCol]).replace(/[\s-]/g, '');
        if (!orderNumber && !trackingNumber) return;
        if (!orderNumber || !trackingNumber) skippedRows.push(rowNumber);
        else entries.push({ platform, orderNumber, trackingNumber, rowNumber });
    });
    return { ok: true, entries, skippedRows };
};

export type MatchableOrder = { id: string; platform: string; platform_order_id: string };

/** Most boxes one order can carry; `order-dispatch` refuses more. */
export const MAX_TRACKING_PER_ORDER = 20;

/**
 * Sales channels that take several tracking numbers on one shipment. Shopify's fulfillment
 * carries a list. Smart Store and Cafe24 take one tracking number per product line, so the first
 * box goes to the channel and the rest are kept in the app only.
 */
export const MULTI_TRACKING_PLATFORMS: ReadonlySet<string> = new Set(['shopify']);

export type ResultMatch = {
    /** One entry per order. `trackingNumbers` keeps the file's row order; the first is the main one. */
    matched: {
        orderId: string;
        platform: string;
        platformOrderId: string;
        trackingNumber: string;
        trackingNumbers: string[];
        rowNumber: number;
    }[];
    unknown: ResultEntry[];
    /** Orders shipped in several boxes: one row per box, each with its own tracking number. */
    multiBox: { matchKey: string; platform: string; count: number }[];
    /** Orders with more boxes than `MAX_TRACKING_PER_ORDER`; never dispatched automatically. */
    tooMany: string[];
    /** Bare order numbers (no match key) that exist in more than one sales channel. */
    ambiguous: string[];
};

/** Match result rows to orders by match key, or by bare order number when it names one order. */
export const matchResultEntries = (entries: ResultEntry[], orders: MatchableOrder[]): ResultMatch => {
    const unknown: ResultEntry[] = [];
    const ambiguous = new Set<string>();
    const byOrder = new Map<string, { order: MatchableOrder; numbers: string[]; rowNumber: number }>();
    for (const e of entries) {
        const candidates = orders.filter(
            (o) => o.platform_order_id === e.orderNumber && (e.platform == null || o.platform === e.platform),
        );
        if (candidates.length > 1) {
            ambiguous.add(e.orderNumber);
            continue;
        }
        if (!candidates.length) {
            unknown.push(e);
            continue;
        }
        const order = candidates[0];
        const group = byOrder.get(order.id) ?? { order, numbers: [], rowNumber: e.rowNumber };
        // The same box listed twice (a re-printed label) is one box.
        if (!group.numbers.includes(e.trackingNumber)) group.numbers.push(e.trackingNumber);
        byOrder.set(order.id, group);
    }
    const matched: ResultMatch['matched'] = [];
    const multiBox: ResultMatch['multiBox'] = [];
    const tooMany: string[] = [];
    for (const { order, numbers, rowNumber } of byOrder.values()) {
        const matchKey = matchKeyOf(order.platform, order.platform_order_id);
        if (numbers.length > MAX_TRACKING_PER_ORDER) {
            tooMany.push(matchKey);
            continue;
        }
        if (numbers.length > 1) multiBox.push({ matchKey, platform: order.platform, count: numbers.length });
        matched.push({
            orderId: order.id,
            platform: order.platform,
            platformOrderId: order.platform_order_id,
            trackingNumber: numbers[0],
            trackingNumbers: numbers,
            rowNumber,
        });
    }
    return { matched, unknown, multiBox, tooMany, ambiguous: [...ambiguous] };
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
