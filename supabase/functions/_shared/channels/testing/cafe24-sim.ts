/**
 * In-memory Cafe24 Admin API simulator for adapter integration and load tests (vitest only).
 *
 * Models the parts First Crack calls: GET /orders (date window, offset paging, embed),
 * GET /orders/{id}, POST /orders/{id}/shipments, and a leaky-bucket rate limit that answers 429
 * with `X-Cafe24-Call-Remain`. The bucket size / leak rate / latency are ASSUMPTIONS, not values
 * confirmed against Cafe24 — pass the real numbers once known. The shipment request shape is the
 * one our adapter sends (`buildCafe24ShipmentPayload`); the simulator checks we send it
 * consistently, it does not prove Cafe24 accepts it.
 */

export interface Cafe24SimOptions {
    orders: number;
    /** Leaky bucket capacity (calls). Assumed 40. */
    bucket?: number;
    /** Calls drained per second. Assumed 2. */
    leakPerSec?: number;
    /** Server time per call, ms. */
    latencyMs?: number;
    /** Answer 400 to `embed=...receivers` (unknown embed). */
    rejectReceivers?: boolean;
    /** Every Nth order's first shipment POST fails with 500 (platform hiccup); retries succeed. */
    failFirstShipmentEvery?: number;
    orderDate?: string;
    /** Another app on the same mall drawing from the bucket, until `untilMs` after creation. */
    externalLoad?: { perSec: number; untilMs: number };
}

interface SimOrder {
    order_id: string;
    items: { order_item_code: string; product_no: number; variant_code: string; product_name: string; quantity: number }[];
    receiver: Record<string, string>;
    shipped: { tracking_no: string; shipping_company_code: string } | null;
}

export interface Cafe24SimStats {
    calls: number;
    throttled: number;
    shipmentsCreated: number;
    duplicateShipmentAttempts: number;
    rejectedPayloads: number;
    maxBucketLevel: number;
}

export function createCafe24Sim(opts: Cafe24SimOptions) {
    const bucket = opts.bucket ?? 40;
    const leak = opts.leakPerSec ?? 2;
    const latency = opts.latencyMs ?? 250;
    const orderDate = opts.orderDate ?? '2026-12-20T09:00:00+09:00';
    const orders = new Map<string, SimOrder>();
    for (let i = 0; i < opts.orders; i++) {
        const id = `20261220-${String(i + 1).padStart(7, '0')}`;
        const multi = i % 5 === 0;
        orders.set(id, {
            order_id: id,
            items: [
                { order_item_code: `${id}-01`, product_no: 101, variant_code: 'P0000ABC000A', product_name: '에티오피아 200g', quantity: 2 },
                ...(multi
                    ? [{ order_item_code: `${id}-02`, product_no: 102, variant_code: 'P0000ABD000A', product_name: '디카페인 1kg', quantity: 1 }]
                    : []),
            ],
            receiver: {
                name: `수령인${i}`,
                phone: '',
                cellphone: `010-0000-${String(i % 10000).padStart(4, '0')}`,
                zipcode: '04524',
                address1: '서울특별시 중구 세종대로 110',
                address2: `${(i % 30) + 1}층`,
                shipping_message: i % 3 === 0 ? '문 앞에 놓아주세요' : '',
            },
            shipped: null,
        });
    }

    const stats: Cafe24SimStats = {
        calls: 0,
        throttled: 0,
        shipmentsCreated: 0,
        duplicateShipmentAttempts: 0,
        rejectedPayloads: 0,
        maxBucketLevel: 0,
    };
    let level = 0;
    let levelAt = Date.now();
    const createdAt = Date.now();
    const failedOnce = new Set<string>();

    const json = (status: number, body: unknown, headers: Record<string, string> = {}) =>
        new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });
    const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

    function admit(): Response | null {
        const now = Date.now();
        const elapsedSec = (now - levelAt) / 1000;
        const ext = opts.externalLoad;
        const extSec = ext ? Math.max(0, Math.min(now, createdAt + ext.untilMs) - levelAt) / 1000 : 0;
        level = Math.min(bucket, Math.max(0, level - elapsedSec * leak + extSec * (ext?.perSec ?? 0)));
        levelAt = now;
        if (level + 1 > bucket) {
            stats.throttled++;
            const remainSec = (level + 1 - bucket) / leak;
            return json(429, { error: { code: 429, message: 'Too Many Requests' } }, {
                'x-cafe24-call-remain': remainSec.toFixed(2),
                'x-api-call-limit': `${Math.ceil(level)}/${bucket}`,
            });
        }
        level += 1;
        stats.maxBucketLevel = Math.max(stats.maxBucketLevel, level);
        return null;
    }

    function orderPayload(o: SimOrder, embed: string) {
        const shippingStatus = o.shipped ? 'M' : 'F';
        return {
            order_id: o.order_id,
            order_date: orderDate,
            payment_date: orderDate,
            paid: 'T',
            canceled: 'F',
            shipping_status: shippingStatus,
            billing_name: `주문자-${o.order_id.slice(-4)}`,
            currency: 'KRW',
            actual_order_amount: { order_price_amount: '36000.00' },
            ...(embed.includes('items')
                ? { items: o.items.map((it) => ({ ...it, product_price: '18000.00' })) }
                : {}),
            ...(embed.includes('receivers') ? { receivers: [o.receiver] } : {}),
        };
    }

    async function handle(input: URL | string | Request, init?: RequestInit): Promise<Response> {
        const url = new URL(input instanceof Request ? input.url : String(input));
        if (!url.hostname.endsWith('.cafe24api.com')) throw new Error(`cafe24 sim: unexpected host ${url.host}`);
        stats.calls++;
        const throttled = admit();
        if (throttled) return throttled;
        await sleep(latency);

        const path = url.pathname.replace(/^\/api\/v2\/admin/, '');
        const method = (init?.method ?? 'GET').toUpperCase();
        const embed = url.searchParams.get('embed') ?? '';
        if (embed.includes('receivers') && opts.rejectReceivers) {
            return json(400, { error: { code: 400, message: 'Invalid embed: receivers' } });
        }

        if (method === 'GET' && path === '/orders') {
            if (url.searchParams.get('date_type') !== 'order_date') return json(200, { orders: [] });
            const offset = Number(url.searchParams.get('offset') ?? 0);
            const limit = Number(url.searchParams.get('limit') ?? 10);
            const page = [...orders.values()].slice(offset, offset + limit).map((o) => orderPayload(o, embed));
            return json(200, { orders: page });
        }

        const detail = /^\/orders\/([^/]+)$/.exec(path);
        if (method === 'GET' && detail) {
            const o = orders.get(decodeURIComponent(detail[1]));
            return o ? json(200, { order: orderPayload(o, embed) }) : json(404, { error: { code: 404, message: 'No order' } });
        }

        const ship = /^\/orders\/([^/]+)\/shipments$/.exec(path);
        if (method === 'POST' && ship) {
            const o = orders.get(decodeURIComponent(ship[1]));
            if (!o) return json(404, { error: { code: 404, message: 'No order' } });
            const n = opts.failFirstShipmentEvery;
            if (n && Number(o.order_id.slice(-7)) % n === 0 && !failedOnce.has(o.order_id)) {
                failedOnce.add(o.order_id);
                return json(500, { error: { code: 500, message: 'Internal error' } });
            }
            const req = (JSON.parse(String(init?.body ?? '{}')) as { request?: Record<string, unknown> }).request;
            const itemCodes = Array.isArray(req?.order_item_code) ? (req?.order_item_code as string[]) : [];
            const valid =
                req?.order_id === o.order_id &&
                typeof req.tracking_no === 'string' &&
                /^\d{4}$/.test(String(req.shipping_company_code)) &&
                req.status === 'shipping' &&
                itemCodes.length > 0 &&
                itemCodes.every((c) => o.items.some((it) => it.order_item_code === c));
            if (!valid) {
                stats.rejectedPayloads++;
                return json(422, { error: { code: 422, message: 'Invalid request' } });
            }
            if (o.shipped) {
                stats.duplicateShipmentAttempts++;
                return json(422, { error: { code: 422, message: 'This order has already been shipped.' } });
            }
            o.shipped = { tracking_no: String(req.tracking_no), shipping_company_code: String(req.shipping_company_code) };
            stats.shipmentsCreated++;
            return json(201, { shipments: [{ order_id: o.order_id, tracking_no: req.tracking_no }] });
        }

        return json(404, { error: { code: 404, message: `sim: no route ${method} ${path}` } });
    }

    return {
        fetch: handle,
        stats,
        orderIds: () => [...orders.keys()],
        shipped: (id: string) => orders.get(id)?.shipped ?? null,
    };
}
