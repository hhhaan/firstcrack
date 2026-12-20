/**
 * End-to-end simulation of a high-volume Cafe24 shipping day against `testing/cafe24-sim.ts`:
 * real adapter (`cafe24Adapter`), real bulk loop (`runConnectionDispatch`), real client driver
 * (`runBulkDispatch`), virtual time. Only the database and the Edge runtime are replaced.
 *
 * Default size keeps CI fast. Full day: CAFE24_SIM_ORDERS=2500 pnpm test cafe24-simulation
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runBulkDispatch } from '../../../../src/features/ship-orders/model/runBulkDispatch.ts';
import { type BulkDispatchItem, type BulkDispatchStore, type BulkItemResult, runConnectionDispatch } from './bulk-dispatch.ts';
import { cafe24Adapter } from './cafe24.ts';
import { platformCarrierCode } from './carriers.ts';
import { createCafe24Sim } from './testing/cafe24-sim.ts';
import type { CanonicalOrder, ChannelSecrets } from './types.ts';

const ORDERS = Number(process.env.CAFE24_SIM_ORDERS ?? 400);
const secrets: ChannelSecrets = { mall_id: 'simmall', access_token: 'sim-token' };
const noRotate = async () => {};
/** Same budget as order-dispatch-bulk. */
const EF_BUDGET_MS = 100_000;

async function drive<T>(promise: Promise<T>): Promise<T> {
    let done = false;
    let value: T | undefined;
    let error: unknown;
    promise.then(
        (v) => {
            done = true;
            value = v;
        },
        (e) => {
            done = true;
            error = e;
        },
    );
    while (!done) await vi.advanceTimersByTimeAsync(50);
    if (error) throw error;
    return value as T;
}

/** In-memory stand-in for order_dispatches + orders writes (2 ms per write). */
function memoryStore() {
    const rows = new Map<string, { status: string; tracking: string; attempts: number; lineResults: unknown }>();
    const orderStatus = new Map<string, string>();
    const wait = () => new Promise((r) => setTimeout(r, 2));
    const store: BulkDispatchStore = {
        async prepare(item) {
            await wait();
            const prev = rows.get(item.order.id);
            rows.set(item.order.id, {
                status: 'pending',
                tracking: item.trackingNumber,
                attempts: (prev?.attempts ?? 0) + 1,
                lineResults: prev?.lineResults ?? null,
            });
            return item.order.id;
        },
        async markSent(id, orderId, status, shipped, lineResults) {
            await wait();
            rows.set(id, { ...(rows.get(id) ?? { tracking: '', attempts: 1 }), status, lineResults });
            orderStatus.set(orderId, shipped);
        },
        async markFailed(id, _err, lineResults) {
            await wait();
            rows.set(id, { ...(rows.get(id) ?? { tracking: '', attempts: 1 }), status: 'failed', lineResults });
        },
    };
    return { store, rows, orderStatus };
}

describe(`Cafe24 shipping day simulation (${ORDERS} orders)`, () => {
    beforeEach(() => {
        vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'] });
        vi.setSystemTime(new Date('2026-12-20T12:00:00Z'));
    });
    afterEach(() => {
        vi.unstubAllGlobals();
        vi.useRealTimers();
    });

    async function syncAll(sim: ReturnType<typeof createCafe24Sim>) {
        vi.stubGlobal('fetch', sim.fetch);
        const started = Date.now();
        const res = await drive(cafe24Adapter.fetchOrdersSince(secrets, { since: '2026-12-19T00:00:00Z' }, noRotate));
        return { ...res, ms: Date.now() - started };
    }

    function itemsFor(orders: CanonicalOrder[], existing = new Map<string, BulkDispatchItem['existing']>()) {
        return new Map(
            orders.map((o, i) => [
                o.platformOrderId,
                {
                    order: {
                        id: o.platformOrderId,
                        user_id: 'owner',
                        platform_order_id: o.platformOrderId,
                        connection_id: 'conn',
                        status: o.status,
                        lines: o.lines.map((l) => ({ platform_line_id: l.platformLineId, status: l.status })),
                    },
                    carrier: 'cj',
                    carrierCode: platformCarrierCode('cj', 'cafe24'),
                    trackingNumber: String(600000000000 + i),
                    existing: existing.get(o.platformOrderId) ?? null,
                } satisfies BulkDispatchItem,
            ]),
        );
    }

    /** Emulates one order-dispatch-bulk invocation (lock + DB replaced, budget and loop real). */
    function endpoint(byId: Map<string, BulkDispatchItem>, store: BulkDispatchStore, calls: { n: number }) {
        return async (chunk: { orderId: string }[]): Promise<BulkItemResult[]> => {
            calls.n++;
            return runConnectionDispatch({
                items: chunk.map((c) => byId.get(c.orderId) as BulkDispatchItem),
                markShipped: (r) => cafe24Adapter.markShipped(secrets, r, noRotate),
                store,
                deadline: Date.now() + EF_BUDGET_MS,
            });
        };
    }

    it('syncs every order with recipient data and no PII in raw', async () => {
        const sim = createCafe24Sim({ orders: ORDERS });
        const res = await syncAll(sim);
        expect(res.orders).toHaveLength(ORDERS);
        expect(res.orders.every((o) => o.shipping?.address1 && o.shipping.mobile)).toBe(true);
        expect(res.orders.some((o) => JSON.stringify(o.raw).includes('receivers'))).toBe(false);
        expect(res.orders.filter((o) => o.lines.length === 2)).toHaveLength(Math.ceil(ORDERS / 5));
        console.info(
            `[sim] sync ${ORDERS} orders: ${(res.ms / 1000).toFixed(1)}s virtual, ${sim.stats.calls} calls, ${sim.stats.throttled} throttled`,
        );
    });

    it('keeps syncing without recipients when Cafe24 rejects embed=receivers', async () => {
        const sim = createCafe24Sim({ orders: 120, rejectReceivers: true });
        const res = await syncAll(sim);
        expect(res.orders).toHaveLength(120);
        expect(res.orders.every((o) => o.shipping == null)).toBe(true);
    });

    it('ships the whole day exactly once through the bulk endpoint', async () => {
        const sim = createCafe24Sim({ orders: ORDERS });
        const { orders } = await syncAll(sim);
        const byId = itemsFor(orders);
        const { store, orderStatus } = memoryStore();
        const calls = { n: 0 };
        const progress: number[] = [];
        const started = Date.now();
        const throttledBefore = sim.stats.throttled;

        const results = await drive(
            runBulkDispatch({
                items: [...byId.values()].map((i) => ({ orderId: i.order.id, carrier: 'cj', trackingNumber: i.trackingNumber })),
                autoFulfill: false,
                chunkSize: 200,
                send: endpoint(byId, store, calls),
                onProgress: (p) => progress.push(p.done),
            }),
        );
        const ms = Date.now() - started;
        const by = (s: string) => results.filter((r) => r.status === s);
        console.info(
            `[sim] dispatch ${ORDERS} orders: ${(ms / 60000).toFixed(1)} min virtual, ${calls.n} EF calls, ` +
                `${sim.stats.throttled - throttledBefore} throttled responses, sent=${by('sent').length} ` +
                `failed=${by('failed').length} deferred=${by('deferred').length}` +
                (by('failed').length ? ` first failure: ${by('failed')[0].error}` : ''),
        );

        expect(by('failed')).toEqual([]);
        expect(by('sent')).toHaveLength(ORDERS);
        expect(sim.stats.shipmentsCreated).toBe(ORDERS);
        expect(sim.stats.duplicateShipmentAttempts).toBe(0);
        expect(sim.stats.rejectedPayloads).toBe(0);
        expect([...orderStatus.values()].every((s) => s === 'shipped')).toBe(true);
        expect(progress.at(-1)).toBe(ORDERS);
        for (const id of sim.orderIds()) expect(sim.shipped(id)?.shipping_company_code).toBe('0006');
    });

    it('recovers from platform 500s on a re-run without double shipping', async () => {
        const sim = createCafe24Sim({ orders: 150, failFirstShipmentEvery: 10 });
        const { orders } = await syncAll(sim);
        const byId = itemsFor(orders);
        const { store, rows } = memoryStore();
        const calls = { n: 0 };
        const send = endpoint(byId, store, calls);
        const items = [...byId.values()].map((i) => ({ orderId: i.order.id, carrier: 'cj', trackingNumber: i.trackingNumber }));

        const first = await drive(runBulkDispatch({ items, autoFulfill: false, chunkSize: 200, send }));
        const failed = first.filter((r) => r.status === 'failed');
        expect(failed.length).toBe(15);

        // User presses "send" again for the failures (dispatch rows are reused).
        for (const f of failed) {
            const item = byId.get(f.orderId) as BulkDispatchItem;
            const row = rows.get(f.orderId);
            byId.set(f.orderId, {
                ...item,
                existing: { id: f.orderId, status: 'failed', attempt_count: row?.attempts ?? 1, line_results: row?.lineResults ?? null },
            });
        }
        const retry = await drive(
            runBulkDispatch({ items: items.filter((i) => failed.some((f) => f.orderId === i.orderId)), autoFulfill: false, chunkSize: 200, send }),
        );
        expect(retry.filter((r) => r.status !== 'sent')).toEqual([]);
        expect(sim.stats.shipmentsCreated).toBe(150);
        expect(sim.stats.duplicateShipmentAttempts).toBe(0);
    });

    it('rides out another app saturating the rate limit, then finishes', async () => {
        // 1.9 of the assumed 2 calls/s taken by a neighbour for 3 minutes: our waits exceed the
        // adapter's retry ceiling, so orders come back deferred and are re-sent after backoff.
        const sim = createCafe24Sim({ orders: 200, externalLoad: { perSec: 1.9, untilMs: 180_000 } });
        const { orders } = await syncAll(sim);
        const byId = itemsFor(orders);
        const { store } = memoryStore();
        const items = [...byId.values()].map((i) => ({ orderId: i.order.id, carrier: 'cj', trackingNumber: i.trackingNumber }));
        const started = Date.now();
        const res = await drive(
            runBulkDispatch({ items, autoFulfill: false, chunkSize: 200, send: endpoint(byId, store, { n: 0 }) }),
        );
        console.info(`[sim] saturated mall: 200 orders in ${((Date.now() - started) / 60000).toFixed(1)} min virtual`);
        expect(res.filter((r) => r.status === 'failed')).toEqual([]);
        expect(res.every((r) => r.status === 'sent')).toBe(true);
        expect(sim.stats.shipmentsCreated).toBe(200);
    });

    it('treats a replay of already shipped orders as success, not as a new shipment', async () => {
        const sim = createCafe24Sim({ orders: 30 });
        const { orders } = await syncAll(sim);
        const byId = itemsFor(orders);
        const { store } = memoryStore();
        const send = endpoint(byId, store, { n: 0 });
        const items = [...byId.values()].map((i) => ({ orderId: i.order.id, carrier: 'cj', trackingNumber: i.trackingNumber }));
        await drive(runBulkDispatch({ items, autoFulfill: false, chunkSize: 200, send }));
        const replay = await drive(runBulkDispatch({ items, autoFulfill: false, chunkSize: 200, send }));
        expect(replay.every((r) => r.status === 'already_shipped')).toBe(true);
        expect(sim.stats.shipmentsCreated).toBe(30);
    });
});
