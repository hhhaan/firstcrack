import type { BulkDispatchInput, BulkDispatchResult } from '@entities/order-dispatch';

export interface BulkDispatchProgress {
    done: number;
    total: number;
    /** Orders sent back as `deferred` and waiting for the next round. */
    waiting: number;
}

export interface RunBulkDispatchArgs {
    items: BulkDispatchInput[];
    autoFulfill: boolean;
    chunkSize: number;
    send: (chunk: BulkDispatchInput[], autoFulfill: boolean) => Promise<BulkDispatchResult[]>;
    onProgress?: (p: BulkDispatchProgress) => void;
    sleep?: (ms: number) => Promise<void>;
    /**
     * Backoff before a retry round that follows a round with **no** progress (every order deferred:
     * another run holds the lock, or the network is down). Its length is the give-up budget.
     * A round that shipped anything is followed immediately — a large day defers the tail of each
     * 200-order chunk to the time budget, and that must not count toward giving up.
     */
    retryDelaysMs?: number[];
    signal?: { cancelled: boolean };
}

const DEFAULT_RETRY_DELAYS = [2_000, 5_000, 10_000, 20_000, 30_000, 60_000];

/**
 * Drives `order-dispatch-bulk` to completion: sends chunks one at a time (the server already
 * serializes per connection; parallel chunks would only fight over the run lock), then re-sends
 * `deferred` orders. A whole chunk that throws (network) counts as deferred. Returns one final
 * result per input order; orders still deferred after the stall budget keep their last reason.
 */
export async function runBulkDispatch(args: RunBulkDispatchArgs): Promise<BulkDispatchResult[]> {
    const sleep = args.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const delays = args.retryDelaysMs ?? DEFAULT_RETRY_DELAYS;
    const final = new Map<string, BulkDispatchResult>();
    /** Last `deferred` answer per order, reported only if the stall budget runs out. */
    const lastDeferred = new Map<string, BulkDispatchResult>();
    let pending = args.items;
    const total = args.items.length;
    let stalls = 0;
    const report = (waiting: number) => args.onProgress?.({ done: final.size, total, waiting });

    while (pending.length && !args.signal?.cancelled) {
        const doneBefore = final.size;
        const deferred: BulkDispatchInput[] = [];
        for (let i = 0; i < pending.length; i += args.chunkSize) {
            if (args.signal?.cancelled) break;
            const chunk = pending.slice(i, i + args.chunkSize);
            let results: BulkDispatchResult[];
            try {
                results = await args.send(chunk, args.autoFulfill);
            } catch (e) {
                const error = e instanceof Error ? e.message : String(e);
                results = chunk.map((c) => ({ orderId: c.orderId, status: 'deferred', error }));
            }
            const byId = new Map(results.map((r) => [r.orderId, r]));
            for (const item of chunk) {
                const r = byId.get(item.orderId) ?? { orderId: item.orderId, status: 'deferred' as const };
                if (r.status === 'deferred') {
                    deferred.push(item);
                    lastDeferred.set(item.orderId, r);
                } else final.set(item.orderId, r);
            }
            report(deferred.length);
        }
        pending = deferred;
        if (!pending.length || args.signal?.cancelled) break;
        if (final.size > doneBefore) {
            stalls = 0;
            continue;
        }
        if (stalls >= delays.length) break;
        await sleep(delays[stalls]);
        stalls++;
    }
    return args.items.map(
        (i) => final.get(i.orderId) ?? lastDeferred.get(i.orderId) ?? { orderId: i.orderId, status: 'deferred' },
    );
}

export function summarize(results: BulkDispatchResult[]) {
    const count = (s: BulkDispatchResult['status']) => results.filter((r) => r.status === s).length;
    return {
        sent: count('sent') + count('already_shipped'),
        failed: count('failed'),
        skipped: count('skipped'),
        deferred: count('deferred'),
        fulfilled: results.filter((r) => r.fulfill?.ok).length,
        fulfillFailed: results.filter((r) => r.fulfill && !r.fulfill.ok).length,
    };
}
