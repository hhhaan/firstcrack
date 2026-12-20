import { describe, expect, it, vi } from 'vitest';
import { type BulkDispatchItem, type BulkDispatchStore, runConnectionDispatch } from './bulk-dispatch.ts';

const item = (id: string, over: Partial<BulkDispatchItem> = {}): BulkDispatchItem => ({
    order: {
        id,
        user_id: 'u',
        platform_order_id: `P-${id}`,
        connection_id: 'c',
        status: 'paid',
        lines: [
            { platform_line_id: `${id}-1`, status: 'active' },
            { platform_line_id: `${id}-2`, status: 'active' },
        ],
    },
    carrier: 'cj',
    carrierCode: '0006',
    trackingNumber: `T${id}`,
    existing: null,
    ...over,
});

const memoryStore = () => {
    const calls: string[] = [];
    const store: BulkDispatchStore = {
        prepare: vi.fn(async (i) => {
            calls.push(`prepare:${i.order.id}`);
            return `d-${i.order.id}`;
        }),
        markSent: vi.fn(async (d, _o, status, orderStatus) => {
            calls.push(`sent:${d}:${status}:${orderStatus}`);
        }),
        markFailed: vi.fn(async (d, e) => {
            calls.push(`failed:${d}:${e}`);
        }),
    };
    return { store, calls };
};

describe('runConnectionDispatch', () => {
    it('ships every order once and marks the order shipped', async () => {
        const { store, calls } = memoryStore();
        const markShipped = vi.fn(async () => ({ ok: true, alreadyShipped: false }));
        const results = await runConnectionDispatch({
            items: [item('a'), item('b')],
            markShipped,
            store,
            deadline: Infinity,
        });
        expect(results).toEqual([
            { orderId: 'a', status: 'sent' },
            { orderId: 'b', status: 'sent' },
        ]);
        expect(markShipped).toHaveBeenCalledTimes(2);
        expect(calls).toContain('sent:d-a:sent:shipped');
    });

    it('defers orders past the deadline without calling the platform', async () => {
        const { store } = memoryStore();
        let now = 0;
        const markShipped = vi.fn(async () => {
            now += 60;
            return { ok: true, alreadyShipped: false };
        });
        const results = await runConnectionDispatch({
            items: [item('a'), item('b'), item('c')],
            markShipped,
            store,
            deadline: 100,
            clock: () => now,
        });
        expect(results.map((r) => r.status)).toEqual(['sent', 'sent', 'deferred']);
        expect(markShipped).toHaveBeenCalledTimes(2);
    });

    it('keeps going after a platform failure and records it', async () => {
        const { store, calls } = memoryStore();
        const markShipped = vi
            .fn()
            .mockResolvedValueOnce({ ok: false, alreadyShipped: false, error: 'cafe24 shipments 422' })
            .mockRejectedValueOnce(new Error('network'))
            .mockResolvedValueOnce({ ok: false, alreadyShipped: true });
        const results = await runConnectionDispatch({
            items: [item('a'), item('b'), item('c')],
            markShipped,
            store,
            deadline: Infinity,
        });
        expect(results.map((r) => r.status)).toEqual(['failed', 'failed', 'already_shipped']);
        expect(calls).toContain('failed:d-a:cafe24 shipments 422');
        expect(calls).toContain('failed:d-b:network');
    });

    it('re-sends only lines a previous attempt did not ship', async () => {
        const { store } = memoryStore();
        const markShipped = vi.fn(async () => ({ ok: true, alreadyShipped: false }));
        await runConnectionDispatch({
            items: [
                item('a', {
                    existing: {
                        id: 'd-a',
                        status: 'failed',
                        attempt_count: 1,
                        line_results: [{ platformLineId: 'a-1', ok: true }],
                    },
                }),
            ],
            markShipped,
            store,
            deadline: Infinity,
        });
        expect(markShipped).toHaveBeenCalledWith(expect.objectContaining({ lines: [{ platformLineId: 'a-2' }] }));
    });

    it('skips an order with no active lines', async () => {
        const { store } = memoryStore();
        const markShipped = vi.fn();
        const results = await runConnectionDispatch({
            items: [
                item('a', { order: { ...item('a').order, lines: [{ platform_line_id: 'x', status: 'cancelled' }] } }),
            ],
            markShipped,
            store,
            deadline: Infinity,
        });
        expect(results[0].status).toBe('skipped');
        expect(markShipped).not.toHaveBeenCalled();
    });
});

describe('runConnectionDispatch rate limit', () => {
    it('defers an order whose platform call gave up on rate limiting', async () => {
        const { store, calls } = memoryStore();
        const limited = Object.assign(new Error('cafe24: rate limited — gave up'), { name: 'RateLimitError' });
        const markShipped = vi.fn().mockRejectedValueOnce(limited).mockResolvedValueOnce({ ok: true, alreadyShipped: false });
        const results = await runConnectionDispatch({ items: [item('a'), item('b')], markShipped, store, deadline: Infinity });
        expect(results.map((r) => r.status)).toEqual(['deferred', 'sent']);
        expect(calls.some((c) => c.startsWith('failed:'))).toBe(false);
    });
});
