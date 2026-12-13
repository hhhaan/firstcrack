import { afterEach, describe, expect, it, vi } from 'vitest';
import { shopifyAdapter } from './shopify.ts';

afterEach(() => vi.unstubAllGlobals());

describe('Shopify Admin endpoint', () => {
    it.each(['demo', 'demo.myshopify.com', 'https://Demo.myshopify.com/'])('accepts %s', async (shop) => {
        const fetch = vi.fn().mockResolvedValue(
            new Response(
                JSON.stringify({
                    data: { shop: { name: 'Demo', myshopifyDomain: 'demo.myshopify.com' } },
                }),
            ),
        );
        vi.stubGlobal('fetch', fetch);
        await shopifyAdapter.testConnection({ shop, access_token: 'token' });
        expect(fetch).toHaveBeenCalledWith(
            expect.stringMatching(/^https:\/\/demo\.myshopify\.com\/admin\//),
            expect.objectContaining({ redirect: 'manual' }),
        );
    });

    it.each([
        'attacker.example',
        'demo.myshopify.com.attacker.example',
        '127.0.0.1',
        'demo.myshopify.com:443',
        'demo.myshopify.com@attacker.example',
        'demo.myshopify.com/path',
        'demo.myshopify.com?x=1',
        '-demo.myshopify.com',
    ])('rejects %s before sending credentials', async (shop) => {
        const fetch = vi.fn();
        vi.stubGlobal('fetch', fetch);
        await expect(shopifyAdapter.testConnection({ shop, access_token: 'token' })).rejects.toThrow('myshopify.com');
        expect(fetch).not.toHaveBeenCalled();
    });

    it('rejects redirects without forwarding the Admin token', async () => {
        const fetch = vi.fn().mockResolvedValue(
            new Response(null, {
                status: 302,
                headers: { Location: 'https://attacker.example' },
            }),
        );
        vi.stubGlobal('fetch', fetch);
        await expect(shopifyAdapter.testConnection({ shop: 'demo', access_token: 'token' })).rejects.toThrow('302');
        expect(fetch).toHaveBeenCalledOnce();
    });
});

describe('Shopify dispatch evidence', () => {
    const request = {
        platformOrderId: '1',
        lines: [{ platformLineId: 'line-1' }],
        carrierCode: 'UPS',
        trackingNumber: '1234',
    };
    const secrets = { shop: 'demo', access_token: 'token' };
    const noRotate = async () => {};

    function stubOrder(statuses: string[], displayFulfillmentStatus = 'UNFULFILLED', hasNextPage = false) {
        const fetch = vi
            .fn()
            .mockResolvedValueOnce(
                Response.json({
                    data: {
                        order: {
                            displayFulfillmentStatus,
                            fulfillmentOrders: {
                                edges: statuses.map((status, i) => ({ node: { id: `fo-${i}`, status } })),
                                pageInfo: { hasNextPage },
                            },
                        },
                    },
                }),
            )
            .mockResolvedValue(
                Response.json({
                    data: {
                        fulfillmentCreate: {
                            fulfillment: { id: 'f-1', order: { displayFulfillmentStatus: 'FULFILLED' } },
                            userErrors: [],
                        },
                    },
                }),
            );
        vi.stubGlobal('fetch', fetch);
        return fetch;
    }

    it('does not report an inaccessible order as already shipped', async () => {
        const fetch = vi.fn().mockResolvedValue(Response.json({ data: { order: null } }));
        vi.stubGlobal('fetch', fetch);
        expect(await shopifyAdapter.markShipped(secrets, request, noRotate)).toMatchObject({
            ok: false,
            alreadyShipped: false,
        });
        expect(fetch).toHaveBeenCalledOnce();
    });

    it.each(
        [[], ['ON_HOLD'], ['SCHEDULED'], ['INCOMPLETE'], ['CANCELLED'], ['CLOSED']].map((statuses) => ({ statuses })),
    )('does not infer shipment from fulfillment orders $statuses', async ({ statuses }) => {
        const fetch = stubOrder(statuses);
        expect(await shopifyAdapter.markShipped(secrets, request, noRotate)).toMatchObject({
            ok: false,
            alreadyShipped: false,
        });
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('refuses a partially blocked order before shipping its open subset', async () => {
        const fetch = stubOrder(['OPEN', 'ON_HOLD']);
        expect(await shopifyAdapter.markShipped(secrets, request, noRotate)).toMatchObject({
            ok: false,
            alreadyShipped: false,
        });
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('refuses a truncated fulfillment-order listing before shipping a subset', async () => {
        const fetch = stubOrder(['OPEN'], 'UNFULFILLED', true);
        expect(await shopifyAdapter.markShipped(secrets, request, noRotate)).toMatchObject({
            ok: false,
            alreadyShipped: false,
        });
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('uses the aggregate fulfilled status to confirm an already shipped order', async () => {
        const fetch = stubOrder(['CLOSED'], 'FULFILLED');
        expect(await shopifyAdapter.markShipped(secrets, request, noRotate)).toEqual({
            ok: true,
            alreadyShipped: true,
        });
        expect(fetch).toHaveBeenCalledOnce();
    });

    it('ships open and in-progress fulfillment orders after completed or cancelled ones', async () => {
        const fetch = stubOrder(['CLOSED', 'CANCELLED', 'OPEN', 'IN_PROGRESS']);
        expect(await shopifyAdapter.markShipped(secrets, request, noRotate)).toMatchObject({
            ok: true,
            alreadyShipped: false,
        });
        expect(fetch).toHaveBeenCalledTimes(2);
        expect(JSON.parse(fetch.mock.calls[1][1].body).variables.fulfillment.lineItemsByFulfillmentOrder).toEqual([
            { fulfillmentOrderId: 'fo-2' },
            { fulfillmentOrderId: 'fo-3' },
        ]);
    });

    it('keeps the local order unshipped if the successful mutation fulfilled only a visible subset', async () => {
        const fetch = stubOrder(['OPEN']);
        fetch.mockResolvedValueOnce(
            Response.json({
                data: {
                    fulfillmentCreate: {
                        fulfillment: { id: 'f-1', order: { displayFulfillmentStatus: 'PARTIALLY_FULFILLED' } },
                        userErrors: [],
                    },
                },
            }),
        );
        expect(await shopifyAdapter.markShipped(secrets, request, noRotate)).toMatchObject({
            ok: false,
            alreadyShipped: false,
        });
    });

    it.each(['Fulfillment order cannot be fulfilled', 'Fulfillment order is not closed'])(
        'keeps mutation errors as failures: %s',
        async (message) => {
            const fetch = stubOrder(['OPEN']);
            fetch.mockResolvedValueOnce(
                Response.json({ data: { fulfillmentCreate: { fulfillment: null, userErrors: [{ message }] } } }),
            );
            expect(await shopifyAdapter.markShipped(secrets, request, noRotate)).toEqual({
                ok: false,
                alreadyShipped: false,
                error: message,
            });
        },
    );
});
