import { afterEach, describe, expect, it, vi } from 'vitest';
import { shopifyAdapter } from './shopify.ts';

afterEach(() => vi.unstubAllGlobals());

const secrets = { shop: 'demo', access_token: 'token' };
const cursor = { since: '2026-12-13T00:00:00.000Z' };
const noRotate = async () => {};
const line = (id: number) => ({
    node: {
        id: `gid://shopify/LineItem/${id}`,
        name: `Beans ${id}`,
        quantity: 2,
        sku: `sku-${id}`,
        originalUnitPriceSet: { shopMoney: { amount: '20' } },
        product: { id: `gid://shopify/Product/${id}` },
        variant: { id: `gid://shopify/ProductVariant/${id}` },
    },
});
const lines = (start: number, count: number, hasNextPage = false, endCursor: string | null = null) => ({
    edges: Array.from({ length: count }, (_, i) => line(start + i)),
    pageInfo: { hasNextPage, endCursor },
});
const order = (id: number, lineItems: unknown, displayFulfillmentStatus = 'FULFILLED') => ({
    id: `gid://shopify/Order/${id}`,
    name: `#${id}`,
    createdAt: cursor.since,
    updatedAt: cursor.since,
    displayFinancialStatus: 'PAID',
    displayFulfillmentStatus,
    lineItems,
});
const ordersResponse = (nodes: unknown[]) =>
    Response.json({
        data: {
            orders: {
                edges: nodes.map((node) => ({ node })),
                pageInfo: { hasNextPage: false, endCursor: 'orders-end' },
            },
        },
    });
const lineResponse = (lineItems: unknown, updatedAt = cursor.since) =>
    Response.json({ data: { order: { lineItems, updatedAt } } });
const run = () => shopifyAdapter.fetchOrdersSince(secrets, cursor, noRotate);

describe('Shopify complete order lines', () => {
    it('uses the nested page without another request for orders with at most 50 lines', async () => {
        const fetch = vi.fn().mockResolvedValue(ordersResponse([order(1, lines(1, 50), 'PARTIALLY_FULFILLED')]));
        vi.stubGlobal('fetch', fetch);
        const result = await run();
        expect(result.orders[0].lines).toHaveLength(50);
        expect(result.orders[0].status).toBe('preparing');
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('reads every line page before returning a shipped order and advancing the cursor', async () => {
        const fetch = vi
            .fn()
            .mockResolvedValueOnce(ordersResponse([order(1, lines(1, 50, true, 'line-50'))]))
            .mockResolvedValueOnce(lineResponse(lines(51, 50, true, 'line-100')))
            .mockResolvedValueOnce(lineResponse(lines(101, 1)));
        vi.stubGlobal('fetch', fetch);
        const result = await run();
        expect(result.orders[0].lines).toHaveLength(101);
        expect(result.orders[0].lines[100]).toMatchObject({
            platformLineId: '101',
            platformProductId: '101',
            quantity: 2,
            unitPrice: 20,
        });
        expect(result.nextCursor.since).not.toBe(cursor.since);
        const requests = fetch.mock.calls.map(([, init]) => JSON.parse(init.body));
        expect(requests[1].variables).toEqual({ id: 'gid://shopify/Order/1', after: 'line-50' });
        expect(requests[2].variables).toEqual({ id: 'gid://shopify/Order/1', after: 'line-100' });
    });

    it('keeps line cursors scoped to their own order', async () => {
        const fetch = vi
            .fn()
            .mockResolvedValueOnce(
                ordersResponse([order(1, lines(1, 50, true, 'a')), order(2, lines(101, 50, true, 'a'))]),
            )
            .mockResolvedValueOnce(lineResponse(lines(51, 1)))
            .mockResolvedValueOnce(lineResponse(lines(151, 1)));
        vi.stubGlobal('fetch', fetch);
        const result = await run();
        expect(result.orders.map((o) => o.lines.length)).toEqual([51, 51]);
        expect(JSON.parse(fetch.mock.calls[2][1].body).variables).toEqual({ id: 'gid://shopify/Order/2', after: 'a' });
    });

    it.each(['network', 'graphql', 'missing order', 'missing lines'])(
        'rejects %s on a later page without returning partial orders or a next cursor',
        async (failure) => {
            const fetch = vi.fn().mockResolvedValueOnce(ordersResponse([order(1, lines(1, 50, true, 'a'))]));
            if (failure === 'network') fetch.mockRejectedValueOnce(new Error('connection lost'));
            else
                fetch.mockResolvedValueOnce(
                    Response.json(
                        failure === 'graphql'
                            ? { errors: [{ message: 'unavailable' }] }
                            : { data: { order: failure === 'missing order' ? null : { updatedAt: cursor.since } } },
                    ),
                );
            vi.stubGlobal('fetch', fetch);
            await expect(run()).rejects.toThrow();
        },
    );

    it('retries an order edited while its later lines were being read', async () => {
        const fetch = vi
            .fn()
            .mockResolvedValueOnce(ordersResponse([order(1, lines(1, 50, true, 'a'))]))
            .mockResolvedValueOnce(lineResponse(lines(51, 1), '2026-12-13T00:01:00.000Z'));
        vi.stubGlobal('fetch', fetch);
        await expect(run()).rejects.toThrow('order changed');
    });

    it.each(['missing cursor', 'repeated cursor', 'duplicate line', 'missing line id'])(
        'rejects %s instead of publishing an ambiguous order snapshot',
        async (failure) => {
            const initial = lines(1, 50, true, failure === 'missing cursor' ? null : 'a');
            const next = failure === 'duplicate line' ? lines(50, 1) : lines(51, 1, failure === 'repeated cursor', 'a');
            if (failure === 'missing line id') delete (next.edges[0].node as { id?: string }).id;
            const fetch = vi
                .fn()
                .mockResolvedValueOnce(ordersResponse([order(1, initial)]))
                .mockResolvedValueOnce(lineResponse(next));
            vi.stubGlobal('fetch', fetch);
            await expect(run()).rejects.toThrow();
            expect(fetch.mock.calls.length).toBeLessThanOrEqual(2);
        },
    );

    it.each(['missing lines', 'missing page info', 'duplicate line', 'empty continuing page'])(
        'rejects an invalid initial page: %s',
        async (failure) => {
            const page = lines(
                1,
                failure === 'empty continuing page' ? 0 : 2,
                failure === 'empty continuing page',
                'a',
            );
            if (failure === 'duplicate line') page.edges[1] = page.edges[0];
            if (failure === 'missing page info') delete (page as { pageInfo?: unknown }).pageInfo;
            const fetch = vi
                .fn()
                .mockResolvedValue(ordersResponse([order(1, failure === 'missing lines' ? undefined : page)]));
            vi.stubGlobal('fetch', fetch);
            await expect(run()).rejects.toThrow();
            expect(fetch).toHaveBeenCalledOnce();
        },
    );
});
