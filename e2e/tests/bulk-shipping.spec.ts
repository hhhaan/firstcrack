import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Route } from '@playwright/test';
import en from '../../src/shared/i18n/locales/en.json' with { type: 'json' };
import { expect, test } from '../fixtures/app';
import { E2E_USER } from '../fixtures/constants';

/**
 * Bulk shipping against a simulated Cafe24 mall.
 *
 * UI (real app) → mocked PostgREST rows → `order-dispatch-bulk` emulated in the test process with the
 * real bulk loop + real Cafe24 adapter → `cafe24-sim` (in-memory mall). Orders are produced by the real
 * adapter syncing the simulated mall, so the courier sheet shows what a real sync would store.
 * The sim's rate limit and payload contract are assumptions — see cafe24-sim.ts.
 */

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const channels = path.join(root, 'supabase/functions/_shared/channels');
// Runtime-only imports: the Edge modules reference Deno/npm: specifiers the e2e typecheck does not know.
const load = (file: string) => import(pathToFileURL(path.join(channels, file)).href);

const ORDER_COUNT = 30;

type Row = Record<string, unknown>;

function reply(route: Route, body: unknown, headers: Record<string, string> = {}) {
    return route.fulfill({
        status: 200,
        contentType: 'application/json',
        headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Expose-Headers': 'Content-Range', ...headers },
        body: JSON.stringify(body),
    });
}

test('ships a simulated Cafe24 day: courier sheet → tracking upload → shipped and fulfilled', async ({
    authedPage: page,
}, testInfo) => {
    const { createCafe24Sim } = await load('testing/cafe24-sim.ts');
    const { cafe24Adapter } = await load('cafe24.ts');
    const { runConnectionDispatch } = await load('bulk-dispatch.ts');
    const { platformCarrierCode } = await load('carriers.ts');

    const sim = createCafe24Sim({ orders: ORDER_COUNT, latencyMs: 5, bucket: 1000, leakPerSec: 1000 });
    const realFetch = globalThis.fetch;
    globalThis.fetch = ((input: Parameters<typeof fetch>[0], init?: RequestInit) =>
        new URL(input instanceof Request ? input.url : String(input)).hostname.endsWith('.cafe24api.com')
            ? sim.fetch(input, init)
            : realFetch(input, init)) as typeof fetch;
    const secrets = { mall_id: 'simmall', access_token: 'sim-token' };

    try {
        // 1. Sync the simulated mall with the real adapter and store rows as order-sync would.
        const synced = await cafe24Adapter.fetchOrdersSince(secrets, { since: '2026-12-19T00:00:00Z' }, async () => {});
        const orders: Row[] = [];
        const shipping = new Map<string, Row>();
        const dispatches = new Map<string, Row>();
        synced.orders.forEach((o: Row & { lines: Row[]; shipping: Row; platformOrderId: string }, i: number) => {
            const id = `00000000-0000-4000-8000-${String(i).padStart(12, '0')}`;
            orders.push({
                id,
                user_id: E2E_USER.id,
                connection_id: 'conn-1',
                platform: 'cafe24',
                platform_order_id: o.platformOrderId,
                buyer_name: o.buyerName,
                status: o.status,
                ordered_at: o.orderedAt,
                fulfilled_at: null,
                currency: 'KRW',
                total_amount: o.totalAmount,
                raw: o.raw,
                order_lines: o.lines.map((l, n) => ({
                    id: `${id.slice(0, -2)}${String(n).padStart(2, '0')}`,
                    order_id: id,
                    user_id: E2E_USER.id,
                    platform_line_id: l.platformLineId,
                    platform_product_id: l.platformProductId,
                    platform_variant_id: l.platformVariantId,
                    product_id: 'prod-1',
                    title: l.title,
                    quantity: l.quantity,
                    unit_price: l.unitPrice,
                    status: l.status,
                })),
            });
            const s = o.shipping as Record<string, string | null>;
            shipping.set(id, {
                order_id: id,
                user_id: E2E_USER.id,
                recipient_name: s.recipientName,
                phone: s.phone,
                mobile: s.mobile,
                zipcode: s.zipcode,
                address1: s.address1,
                address2: s.address2,
                message: s.message,
                updated_at: '',
            });
        });
        expect(orders).toHaveLength(ORDER_COUNT);

        // 2. Workspace on the enterprise plan (order integration) and the order tables.
        await page.route('**/rest/v1/profiles*', (route) =>
            reply(route, { id: E2E_USER.id, plan: 'enterprise', business_name: 'Sim Roastery', email: E2E_USER.email }),
        );
        await page.route('**/rest/v1/rpc/get_roasting_requirements', (route) =>
            reply(route, { products: [], beans: [] }),
        );
        await page.route('**/rest/v1/order_dispatches*', (route) => reply(route, [...dispatches.values()]));
        await page.route('**/rest/v1/orders*', (route) => {
            if (route.request().method() === 'OPTIONS') return route.fulfill({ status: 204 });
            const url = new URL(route.request().url());
            const select = url.searchParams.get('select') ?? '';
            if (select.includes('order_shipping')) {
                const queue = orders
                    .filter((o) => ['paid', 'preparing'].includes(String(o.status)))
                    .map((o) => ({
                        ...o,
                        order_shipping: shipping.get(String(o.id)) ?? null,
                        order_dispatches: dispatches.get(String(o.id)) ?? null,
                    }));
                const offset = Number(url.searchParams.get('offset') ?? 0);
                return reply(route, queue.slice(offset, offset + 1000));
            }
            const page20 = orders.slice(0, 20);
            return reply(route, page20, { 'Content-Range': `0-${page20.length - 1}/${orders.length}` });
        });

        // 3. order-dispatch-bulk, emulated with the real loop + real adapter against the sim.
        const bulkCalls: Row[] = [];
        await page.route('**/functions/v1/order-dispatch-bulk', async (route) => {
            if (route.request().method() === 'OPTIONS') {
                return route.fulfill({
                    status: 204,
                    headers: { 'Access-Control-Allow-Origin': '*', 'Access-Control-Allow-Headers': '*' },
                });
            }
            const body = route.request().postDataJSON() as {
                items: { orderId: string; carrier: string; trackingNumber: string }[];
                autoFulfill: boolean;
            };
            bulkCalls.push(body);
            const results = await runConnectionDispatch({
                items: body.items.map((it) => {
                    const o = orders.find((x) => x.id === it.orderId) as Row & { order_lines: Row[] };
                    return {
                        order: {
                            id: it.orderId,
                            user_id: E2E_USER.id,
                            platform_order_id: String(o.platform_order_id),
                            connection_id: 'conn-1',
                            status: String(o.status),
                            lines: o.order_lines.map((l) => ({
                                platform_line_id: String(l.platform_line_id),
                                status: String(l.status),
                            })),
                        },
                        carrier: it.carrier,
                        carrierCode: platformCarrierCode(it.carrier, 'cafe24'),
                        trackingNumber: it.trackingNumber,
                        existing: null,
                    };
                }),
                markShipped: (r: unknown) => cafe24Adapter.markShipped(secrets, r, async () => {}),
                deadline: Date.now() + 100_000,
                store: {
                    prepare: async (item: { order: { id: string }; carrier: string; trackingNumber: string }) => {
                        dispatches.set(item.order.id, {
                            id: `d-${item.order.id}`,
                            order_id: item.order.id,
                            user_id: E2E_USER.id,
                            connection_id: 'conn-1',
                            carrier: item.carrier,
                            tracking_number: item.trackingNumber,
                            status: 'pending',
                            attempt_count: 1,
                            last_error: null,
                            line_results: null,
                            requested_at: new Date().toISOString(),
                            sent_at: null,
                            confirmed_at: null,
                            updated_at: new Date().toISOString(),
                        });
                        return `d-${item.order.id}`;
                    },
                    markSent: async (_d: string, orderId: string, status: string, shippedStatus: string) => {
                        Object.assign(dispatches.get(orderId) as Row, { status, sent_at: new Date().toISOString() });
                        Object.assign(orders.find((o) => o.id === orderId) as Row, { status: shippedStatus });
                    },
                    markFailed: async (d: string, error: string) => {
                        Object.assign(dispatches.get(d.slice(2)) as Row, { status: 'failed', last_error: error });
                    },
                },
            });
            const withFulfil = results.map((r: { orderId: string; status: string }) => {
                if (!body.autoFulfill || r.status !== 'sent') return r;
                Object.assign(orders.find((o) => o.id === r.orderId) as Row, {
                    fulfilled_at: new Date().toISOString(),
                });
                return { ...r, fulfill: { ok: true } };
            });
            return reply(route, { results: withFulfil });
        });

        await page.reload();
        await page.getByTestId('nav-orders').click();
        await page.getByRole('button', { name: en.orders.ship.cta }).click();
        const dialog = page.getByRole('dialog');
        await expect(dialog.getByText(en.orders.ship.queue.replace('{{n}}', String(ORDER_COUNT)))).toBeVisible();

        // 4. Courier sheet: one row per order, recipient columns filled from Cafe24 receivers.
        const [download] = await Promise.all([
            page.waitForEvent('download'),
            dialog.getByRole('button', { name: en.orders.ship.export }).click(),
        ]);
        const sheet = readFileSync(await download.path(), 'utf8').replace(/^\uFEFF/, '');
        const lines = sheet.trim().split('\r\n');
        expect(lines[0].split(',').slice(0, 6)).toEqual([
            '주문번호',
            '받는분',
            '받는분전화',
            '받는분휴대폰',
            '우편번호',
            '주소',
        ]);
        expect(lines).toHaveLength(ORDER_COUNT + 1);
        expect(lines[1]).toContain('서울특별시 중구 세종대로 110');
        await page.screenshot({ path: testInfo.outputPath('1-queue-exported.png') });

        // 5. Tracking file as a Korean courier program returns it: CP949, its own column order.
        const tracking = [
            '운송장번호,받는분,주문번호,택배사',
            ...lines.slice(1).map((l, i) => {
                const [orderNo, name] = l.split(',');
                return `6012-${String(1000 + i)}-${String(5000 + i)},${name},${orderNo},CJ대한통운`;
            }),
        ].join('\r\n');
        const cp949 = execFileSync('iconv', ['-f', 'utf-8', '-t', 'cp949'], { input: tracking });
        await dialog
            .locator('input[type="file"]')
            .setInputFiles({ name: 'cj-tracking.csv', mimeType: 'text/csv', buffer: cp949 });
        await expect(dialog.getByText(en.orders.ship.matched.replace('{{n}}', String(ORDER_COUNT)))).toBeVisible();
        await page.screenshot({ path: testInfo.outputPath('2-tracking-matched.png') });

        // 6. Mark shipped + fulfil.
        await dialog.getByRole('button', { name: en.orders.ship.submit.replace('{{n}}', String(ORDER_COUNT)) }).click();
        await expect(
            dialog.getByText(
                en.orders.ship.resultSent
                    .replace('{{n}}', String(ORDER_COUNT))
                    .replace('{{fulfilled}}', String(ORDER_COUNT)),
            ),
        ).toBeVisible();
        // The matched count stays as submitted (the queue refetch must not turn it into "no match").
        await expect(dialog.getByText(en.orders.ship.matched.replace('{{n}}', String(ORDER_COUNT)))).toBeVisible();
        await expect(dialog.getByText(en.orders.ship.unmatched.split(':')[0])).toHaveCount(0);
        await page.screenshot({ path: testInfo.outputPath('3-shipped.png') });

        expect(sim.stats.shipmentsCreated).toBe(ORDER_COUNT);
        expect(sim.stats.rejectedPayloads).toBe(0);
        expect(sim.stats.duplicateShipmentAttempts).toBe(0);
        for (const id of sim.orderIds()) {
            const shipped = sim.shipped(id);
            expect(shipped?.shipping_company_code).toBe('0006');
            expect(shipped?.tracking_no).toMatch(/^6012\d{8}$/);
        }
        expect(bulkCalls).toHaveLength(1);
        expect(bulkCalls[0].autoFulfill).toBe(true);
    } finally {
        globalThis.fetch = realFetch;
    }
});
