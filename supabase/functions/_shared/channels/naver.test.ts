import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { naverAdapter } from './naver.ts';

vi.mock('npm:bcryptjs@2.4.3', () => ({ default: { hash: vi.fn() } }));

const NOW = '2026-12-14T00:00:00.000Z';
const cursor = { since: '2026-12-13T00:00:00.000Z' };
const secrets = {
    client_id: 'client',
    client_secret: 'secret',
    access_token: 'token',
    token_expires_at: Date.parse(NOW) + 3 * 60 * 60 * 1000,
};
const noRotate = async () => {};
const detail = {
    order: { orderId: 'order-1', orderDate: cursor.since },
    productOrder: {
        productOrderId: 'line-1',
        productOrderStatus: 'PAYED',
        productId: 'product-1',
        productName: 'Beans',
        quantity: 4,
        unitPrice: 2000,
        totalPaymentAmount: 8000,
    },
};

beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(NOW));
    vi.spyOn(console, 'error').mockImplementation(() => {});
});

afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
    vi.useRealTimers();
});

function stubFetch(details: () => Response | Promise<Response>) {
    vi.stubGlobal('fetch', async (input: URL | string) => {
        if (String(input).endsWith('/query')) return details();
        return Response.json({
            data: { lastChangeStatuses: [{ productOrderId: 'line-1', orderId: 'order-1', productOrderStatus: 'PAYED' }] },
        });
    });
}

describe('Naver detail failures', () => {
    it.each(['http', 'network'] as const)('rejects %s failures so sync cannot persist synthetic lines or a cursor', async (failure) => {
        stubFetch(() => {
            if (failure === 'network') throw new Error('connection lost');
            return new Response('unavailable', { status: 500 });
        });

        await expect(naverAdapter.fetchOrdersSince(secrets, cursor, noRotate)).rejects.toThrow();
    });

    it('recovers full quantities and product ids when the unchanged cursor is retried', async () => {
        stubFetch(() => new Response('unavailable', { status: 500 }));
        await expect(naverAdapter.fetchOrdersSince(secrets, cursor, noRotate)).rejects.toThrow();

        stubFetch(() => Response.json({ data: [detail] }));
        const result = await naverAdapter.fetchOrdersSince(secrets, cursor, noRotate);
        expect(result.orders[0].lines[0]).toMatchObject({ quantity: 4, platformProductId: 'product-1', unitPrice: 2000 });
        expect(result.nextCursor).toEqual({ since: NOW });
    });
});
