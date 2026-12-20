import type { BulkDispatchInput, BulkDispatchResult } from '@entities/order-dispatch';
import { describe, expect, it, vi } from 'vitest';
import { runBulkDispatch, summarize } from './runBulkDispatch';

const items = (n: number): BulkDispatchInput[] =>
    Array.from({ length: n }, (_, i) => ({ orderId: `o${i}`, carrier: 'cj', trackingNumber: `T${i}` }));

const noSleep = async () => {};

describe('runBulkDispatch', () => {
    it('sends 450 orders as chunks of 200 in order', async () => {
        const send = vi.fn(async (chunk: BulkDispatchInput[], _autoFulfill: boolean) =>
            chunk.map((c): BulkDispatchResult => ({ orderId: c.orderId, status: 'sent' })),
        );
        const res = await runBulkDispatch({
            items: items(450),
            autoFulfill: true,
            chunkSize: 200,
            send,
            sleep: noSleep,
        });
        expect(send.mock.calls.map(([c]) => c.length)).toEqual([200, 200, 50]);
        expect(send.mock.calls[0][1]).toBe(true);
        expect(res.every((r) => r.status === 'sent')).toBe(true);
    });

    it('re-sends deferred orders until they land', async () => {
        let round = 0;
        const send = vi.fn(async (chunk: BulkDispatchInput[]) => {
            round++;
            return chunk.map(
                (c, i): BulkDispatchResult =>
                    round === 1 && i >= 2
                        ? { orderId: c.orderId, status: 'deferred', error: 'another run in progress' }
                        : { orderId: c.orderId, status: 'sent' },
            );
        });
        const sleep = vi.fn(noSleep);
        const res = await runBulkDispatch({ items: items(5), autoFulfill: false, chunkSize: 200, send, sleep });
        expect(send).toHaveBeenCalledTimes(2);
        expect(send.mock.calls[1][0].map((c) => c.orderId)).toEqual(['o2', 'o3', 'o4']);
        // The first round shipped orders, so the retry goes out at once.
        expect(sleep).not.toHaveBeenCalled();
        expect(summarize(res).sent).toBe(5);
    });

    it('treats a thrown chunk as deferred and reports it if retries run out', async () => {
        const send = vi.fn(async () => {
            throw new Error('offline');
        });
        const res = await runBulkDispatch({
            items: items(2),
            autoFulfill: false,
            chunkSize: 200,
            send,
            sleep: noSleep,
            retryDelaysMs: [1],
        });
        expect(send).toHaveBeenCalledTimes(2);
        expect(res).toEqual([
            { orderId: 'o0', status: 'deferred', error: 'offline' },
            { orderId: 'o1', status: 'deferred', error: 'offline' },
        ]);
    });

    it('finishes a 5,000-order day where every chunk defers its second half', async () => {
        const send = vi.fn(async (chunk: BulkDispatchInput[]) =>
            chunk.map(
                (c, i): BulkDispatchResult =>
                    chunk.length > 1 && i >= chunk.length / 2
                        ? { orderId: c.orderId, status: 'deferred', error: 'time budget' }
                        : { orderId: c.orderId, status: 'sent' },
            ),
        );
        const sleep = vi.fn(noSleep);
        const res = await runBulkDispatch({ items: items(5000), autoFulfill: true, chunkSize: 200, send, sleep });
        expect(res.every((r) => r.status === 'sent')).toBe(true);
        expect(sleep).not.toHaveBeenCalled();
    });

    it('stops sending after cancel', async () => {
        const signal = { cancelled: false };
        const send = vi.fn(async (chunk: BulkDispatchInput[]) => {
            signal.cancelled = true;
            return chunk.map((c): BulkDispatchResult => ({ orderId: c.orderId, status: 'sent' }));
        });
        const res = await runBulkDispatch({
            items: items(450),
            autoFulfill: false,
            chunkSize: 200,
            send,
            sleep: noSleep,
            signal,
        });
        expect(send).toHaveBeenCalledTimes(1);
        expect(res.filter((r) => r.status === 'sent')).toHaveLength(200);
    });

    it('keeps failed orders out of the retry rounds', async () => {
        const send = vi.fn(async (chunk: BulkDispatchInput[]) =>
            chunk.map((c): BulkDispatchResult => ({ orderId: c.orderId, status: 'failed', error: 'invalid' })),
        );
        await runBulkDispatch({ items: items(3), autoFulfill: false, chunkSize: 200, send, sleep: noSleep });
        expect(send).toHaveBeenCalledTimes(1);
    });
});
