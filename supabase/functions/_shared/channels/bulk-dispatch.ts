/**
 * Bulk outbound dispatch for one sales channel connection.
 *
 * Why this exists: `order-dispatch` takes the per-connection run lock for every single order, the
 * same lock `order-sync` holds for up to 90 s. A client that fans out thousands of single calls gets
 * most of them refused with 409. Here the caller takes the lock once per connection, refreshes the
 * token once, and this loop marks each order shipped in turn, inside a wall-clock budget. Orders the
 * budget did not reach come back as `deferred` so the client sends them again — nothing is dropped.
 *
 * Per-order semantics match `order-dispatch`: one `order_dispatches` row per order (retry reuses it),
 * lines a previous attempt already shipped are not re-sent, and only an explicit "already shipped"
 * from the platform counts as success. Pure TS with injected I/O — no Deno globals.
 */
import { nextDispatchStatus } from './dispatch.ts';
import { mergeStatus } from './status-map.ts';
import type { CanonicalStatus, ChannelAdapter, MarkShippedRequest, MarkShippedResult } from './types.ts';

export const BULK_DISPATCH_MAX_ITEMS = 200;

export type BulkItemStatus = 'sent' | 'already_shipped' | 'failed' | 'skipped' | 'deferred';

export interface BulkItemResult {
    orderId: string;
    status: BulkItemStatus;
    error?: string;
}

export interface BulkOrder {
    id: string;
    user_id: string;
    platform_order_id: string;
    connection_id: string;
    status: string;
    lines: { platform_line_id: string; status: string }[];
}

export interface ExistingDispatch {
    id: string;
    status: string;
    attempt_count: number | null;
    line_results: unknown;
}

export interface BulkDispatchItem {
    order: BulkOrder;
    carrierCode: string;
    carrier: string;
    trackingNumber: string;
    existing: ExistingDispatch | null;
}

/** Narrow I/O surface so the loop is testable without Supabase or a platform. */
export interface BulkDispatchStore {
    /** Create or reset the dispatch row to pending; returns its id. */
    prepare(item: BulkDispatchItem, now: string): Promise<string>;
    markSent(
        dispatchId: string,
        orderId: string,
        status: 'sent' | 'confirmed',
        shippedOrderStatus: string,
        lineResults: unknown[],
        now: string,
    ): Promise<void>;
    markFailed(dispatchId: string, error: string, lineResults: unknown[], now: string): Promise<void>;
}

export interface RunConnectionArgs {
    items: BulkDispatchItem[];
    markShipped: (req: MarkShippedRequest) => Promise<MarkShippedResult>;
    store: BulkDispatchStore;
    /** Epoch ms; items not started before it are returned as `deferred`. */
    deadline: number;
    clock?: () => number;
}

export function priorShippedLines(lineResults: unknown): Set<string> {
    return new Set(
        ((Array.isArray(lineResults) ? lineResults : []) as Array<{ platformLineId?: string; ok?: boolean }>)
            .filter((r) => r?.ok === true)
            .map((r) => String(r.platformLineId)),
    );
}

export async function runConnectionDispatch(args: RunConnectionArgs): Promise<BulkItemResult[]> {
    const clock = args.clock ?? Date.now;
    const results: BulkItemResult[] = [];

    for (const item of args.items) {
        if (clock() >= args.deadline) {
            results.push({ orderId: item.order.id, status: 'deferred', error: 'time budget' });
            continue;
        }
        results.push(await dispatchOne(item, args));
    }
    return results;
}

async function dispatchOne(item: BulkDispatchItem, args: RunConnectionArgs): Promise<BulkItemResult> {
    const { order } = item;
    const now = new Date(args.clock?.() ?? Date.now()).toISOString();

    const lines = order.lines.filter((l) => l.status === 'active').map((l) => ({ platformLineId: l.platform_line_id }));
    if (!lines.length) return { orderId: order.id, status: 'skipped', error: 'no active lines' };

    let dispatchId: string;
    try {
        dispatchId = await args.store.prepare(item, now);
    } catch (e) {
        return { orderId: order.id, status: 'failed', error: message(e, 'failed to prepare dispatch') };
    }

    const priorOk = priorShippedLines(item.existing?.line_results);
    const retryLines = lines.filter((l) => !priorOk.has(l.platformLineId));
    const linesToSend = retryLines.length ? retryLines : lines;
    const carried = retryLines.length ? [...priorOk].map((platformLineId) => ({ platformLineId, ok: true })) : [];

    let result: MarkShippedResult;
    try {
        result = await args.markShipped({
            platformOrderId: order.platform_order_id,
            lines: linesToSend,
            carrierCode: item.carrierCode,
            trackingNumber: item.trackingNumber,
        });
    } catch (e) {
        // A rate-limit give-up means the platform refused the call before creating a shipment:
        // hand the order back for a later round instead of reporting it failed.
        if (e instanceof Error && e.name === 'RateLimitError') {
            return { orderId: order.id, status: 'deferred', error: e.message.slice(0, 300) };
        }
        result = { ok: false, alreadyShipped: false, error: message(e, 'dispatch failed') };
    }
    const lineResults = [...carried, ...(result.lineResults ?? [])];

    try {
        if (result.ok || result.alreadyShipped) {
            const status = nextDispatchStatus('pending', result.alreadyShipped ? 'api_already_shipped' : 'api_ok');
            await args.store.markSent(
                dispatchId,
                order.id,
                status === 'confirmed' ? 'confirmed' : 'sent',
                mergeStatus(order.status as CanonicalStatus, 'shipped'),
                lineResults,
                now,
            );
            return { orderId: order.id, status: result.alreadyShipped ? 'already_shipped' : 'sent' };
        }
        const failMsg = (result.error ?? 'dispatch failed').slice(0, 1000);
        await args.store.markFailed(dispatchId, failMsg, lineResults, now);
        return { orderId: order.id, status: 'failed', error: failMsg };
    } catch (e) {
        // The platform call already happened; the row stays pending and a retry re-sends safely
        // (Cafe24/Naver answer "already shipped", which counts as success).
        return { orderId: order.id, status: 'failed', error: message(e, 'failed to save dispatch result') };
    }
}

function message(e: unknown, fallback: string): string {
    return e instanceof Error && e.message ? e.message : fallback;
}

/** Adapter guard shared by the handler. */
export function supportsDispatch(adapter: ChannelAdapter): boolean {
    return adapter.capabilities.outboundDispatch;
}
