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
    /** Delay before each retry round of deferred orders (lock held by a sync, or time budget). */
    retryDelaysMs?: number[];
    signal?: { cancelled: boolean };
}

const DEFAULT_RETRY_DELAYS = [2_000, 5_000, 10_000, 20_000, 30_000, 60_000];

/**
 * Drives `order-dispatch-bulk` to completion: sends chunks one at a time (the server already
 * serializes per connection; parallel chunks would only fight over the run lock), then re-sends
 * `deferred` orders with backoff. A whole chunk that throws (network) is retried as deferred too.
 * Returns one final result per input order.
 */
export async function runBulkDispatch(args: RunBulkDispatchArgs): Promise<BulkDispatchResult[]> {
    const sleep = args.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
    const delays = args.retryDelaysMs ?? DEFAULT_RETRY_DELAYS;
    const final = new Map<string, BulkDispatchResult>();
    /** Last `deferred` answer per order, reported only if every retry round runs out. */
    const lastDeferred = new Map<string, BulkDispatchResult>();
    let pending = args.items;
    const total = args.items.length;
    const report = (waiting: number) => args.onProgress?.({ done: final.size, total, waiting });

    for (let round = 0; pending.length && round <= delays.length; round++) {
        if (round > 0) await sleep(delays[round - 1]);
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
        if (args.signal?.cancelled) break;
        pending = deferred;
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
