/**
 * POST /order-dispatch-bulk
 * Body: { items: [{ orderId, carrier, trackingNumber }], autoFulfill?: boolean }
 *
 * Marks up to 200 orders shipped in one call: one run lock + one token refresh per connection,
 * then `runConnectionDispatch` loops the orders inside a wall-clock budget. Response carries one
 * result per requested order. `deferred` (budget or another run holding the lock) means "send again";
 * the client keeps calling with those orders until none remain.
 *
 * autoFulfill: true → successful orders are fulfilled through `fulfill_orders` (one RPC);
 * false → never; omitted → each connection's `auto_fulfill_on_shipped` setting, as in order-dispatch.
 */
import {
    corsHeaders,
    getAuthenticatedUser,
    jsonResponse,
    resolveWorkspaceOwner,
    serviceClient,
} from '../_shared/auth.ts';
import { getAdapter } from '../_shared/channels/adapters.ts';
import {
    BULK_DISPATCH_MAX_ITEMS,
    type BulkDispatchItem,
    type BulkDispatchStore,
    type BulkItemResult,
    type BulkOrder,
    type ExistingDispatch,
    runConnectionDispatch,
} from '../_shared/channels/bulk-dispatch.ts';
import { isCarrierId, platformCarrierCode } from '../_shared/channels/carriers.ts';
import { nextDispatchStatus, validateTrackingNumber } from '../_shared/channels/dispatch.ts';
import { acquireDispatchRunLock, type ReleaseRunLockOutcome, releaseRunLock } from '../_shared/channels/run-lock.ts';
import { loadSecretsSession } from '../_shared/channels/secrets-session.ts';
import type { Platform } from '../_shared/channels/types.ts';
import { captureEdgeException, respondServerError, serveWithSentry } from '../_shared/sentry.ts';

/** Leaves headroom under the Edge wall-clock limit for lock release and the fulfil RPC. */
const INVOCATION_BUDGET_MS = 100 * 1000;

type RawItem = { orderId?: unknown; carrier?: unknown; trackingNumber?: unknown };
type FulfillOutcome = { order_id: string; ok: boolean; error?: string };

serveWithSentry('order-dispatch-bulk', async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

    const user = await getAuthenticatedUser(req);
    if (!user) return jsonResponse({ error: 'Unauthorized' }, 401);

    let body: { items?: RawItem[]; autoFulfill?: unknown };
    try {
        body = await req.json();
    } catch {
        return jsonResponse({ error: 'Invalid JSON' }, 400);
    }
    const rawItems = Array.isArray(body.items) ? body.items : [];
    if (!rawItems.length) return jsonResponse({ error: 'items required' }, 400);
    if (rawItems.length > BULK_DISPATCH_MAX_ITEMS) {
        return jsonResponse({ error: `at most ${BULK_DISPATCH_MAX_ITEMS} items per call` }, 400);
    }
    const autoFulfill = typeof body.autoFulfill === 'boolean' ? body.autoFulfill : null;

    const deadline = Date.now() + INVOCATION_BUDGET_MS;
    const results = new Map<string, BulkItemResult>();
    const fail = (orderId: string, error: string, status: BulkItemResult['status'] = 'failed') =>
        results.set(orderId, { orderId, status, error });

    // 1. Validate input per item — one bad row never rejects the whole file.
    const requested = new Map<string, { carrier: string; tracking: string }>();
    for (const raw of rawItems) {
        const orderId = typeof raw?.orderId === 'string' ? raw.orderId : '';
        if (!orderId) continue;
        if (requested.has(orderId) || results.has(orderId)) {
            fail(orderId, 'duplicate order in request');
            requested.delete(orderId);
            continue;
        }
        const carrier = typeof raw.carrier === 'string' ? raw.carrier : '';
        if (!isCarrierId(carrier)) {
            fail(orderId, 'unknown carrier');
            continue;
        }
        try {
            requested.set(orderId, { carrier, tracking: validateTrackingNumber(String(raw.trackingNumber ?? '')) });
        } catch {
            fail(orderId, 'invalid tracking number');
        }
    }

    const admin = serviceClient();
    const orderIds = [...requested.keys()];
    const { data: orderRows, error: orderErr } = orderIds.length
        ? await admin
              .from('orders')
              .select(
                  'id, user_id, platform, platform_order_id, connection_id, status, fulfilled_at, order_lines(platform_line_id, status)',
              )
              .in('id', orderIds)
        : { data: [], error: null };
    if (orderErr) return respondServerError('order-dispatch-bulk', 'Failed to load orders', orderErr);

    // 2. Authorize every distinct workspace owner once.
    const owners = new Map<string, boolean>();
    for (const ownerId of new Set((orderRows ?? []).map((o) => String(o.user_id)))) {
        owners.set(ownerId, (await resolveWorkspaceOwner(req, ownerId, user.id)) === ownerId);
    }

    const { data: dispatchRows, error: dispatchErr } = orderIds.length
        ? await admin
              .from('order_dispatches')
              .select('id, order_id, status, attempt_count, line_results')
              .in('order_id', orderIds)
        : { data: [], error: null };
    if (dispatchErr) return respondServerError('order-dispatch-bulk', 'Failed to load dispatches', dispatchErr);
    const existingByOrder = new Map((dispatchRows ?? []).map((d) => [String(d.order_id), d as ExistingDispatch]));

    // 3. Group dispatchable orders by connection.
    const byConnection = new Map<string, { platform: Platform; items: BulkDispatchItem[] }>();
    const fulfilledAt = new Map<string, string | null>();
    const seen = new Set<string>();
    for (const o of orderRows ?? []) {
        const id = String(o.id);
        seen.add(id);
        fulfilledAt.set(id, o.fulfilled_at as string | null);
        const input = requested.get(id);
        if (!input) continue;
        if (!owners.get(String(o.user_id))) {
            fail(id, 'forbidden');
            continue;
        }
        if (o.platform === 'manual' || !o.connection_id) {
            fail(id, 'manual orders have no platform dispatch', 'skipped');
            continue;
        }
        const existing = existingByOrder.get(id) ?? null;
        if (existing && (existing.status === 'sent' || existing.status === 'confirmed')) {
            results.set(id, { orderId: id, status: 'already_shipped' });
            continue;
        }
        const platform = o.platform as Platform;
        const connectionId = String(o.connection_id);
        const group = byConnection.get(connectionId) ?? { platform, items: [] };
        group.items.push({
            order: {
                id,
                user_id: String(o.user_id),
                platform_order_id: String(o.platform_order_id),
                connection_id: connectionId,
                status: String(o.status),
                lines: (o.order_lines ?? []) as BulkOrder['lines'],
            },
            carrier: input.carrier,
            carrierCode: platformCarrierCode(input.carrier as Parameters<typeof platformCarrierCode>[0], platform),
            trackingNumber: input.tracking,
            existing,
        });
        byConnection.set(connectionId, group);
    }
    for (const id of orderIds) if (!seen.has(id)) fail(id, 'order not found');

    // 4. One lock, one token refresh per connection.
    const store = dispatchStore(admin, user.id);
    const autoFulfillByConnection = new Map<string, boolean>();
    for (const [connectionId, group] of byConnection) {
        const deferAll = (error: string) => {
            for (const item of group.items) fail(item.order.id, error, 'deferred');
        };
        if (Date.now() >= deadline) {
            deferAll('time budget');
            continue;
        }
        const adapter = getAdapter(group.platform);
        if (!adapter.capabilities.outboundDispatch) {
            for (const item of group.items)
                fail(item.order.id, 'platform does not support outbound dispatch', 'skipped');
            continue;
        }
        const lock = await acquireDispatchRunLock(admin, { connectionId, userId: group.items[0].order.user_id });
        if (!lock.ok) {
            if (!lock.conflict) {
                await captureEdgeException(new Error(lock.error ?? 'Failed to acquire run lock'), {
                    function: 'order-dispatch-bulk',
                    status: 500,
                });
            }
            deferAll(lock.conflict ? 'another run in progress' : 'run lock unavailable');
            continue;
        }

        let outcome: ReleaseRunLockOutcome = { status: 'error', errorMessage: 'bulk dispatch aborted' };
        try {
            const session = await loadSecretsSession(admin, connectionId);
            const refreshed = await adapter.refreshAuth(session.current());
            if (refreshed) await session.rotate(refreshed);

            const connResults = await runConnectionDispatch({
                items: group.items,
                markShipped: (r) => adapter.markShipped(session.current(), r, session.rotate),
                store,
                deadline,
            });
            for (const r of connResults) results.set(r.orderId, r);
            const failed = connResults.filter((r) => r.status === 'failed').length;
            outcome = failed
                ? { status: 'error', errorMessage: `${failed}/${connResults.length} orders failed` }
                : { status: 'success' };
            if (failed) {
                await captureEdgeException(new Error(`bulk dispatch: ${failed} orders failed`), {
                    function: 'order-dispatch-bulk',
                    status: 502,
                    level: 'warning',
                    tags: { step: 'platform-dispatch', platform: group.platform },
                    extra: { connectionId, failed, total: connResults.length },
                });
            }
        } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            outcome = { status: 'error', errorMessage: msg };
            for (const item of group.items) {
                if (!results.has(item.order.id)) fail(item.order.id, msg.slice(0, 300));
            }
            await captureEdgeException(e, { function: 'order-dispatch-bulk', status: 500 });
        } finally {
            await releaseRunLock(admin, lock.runId, outcome);
        }

        if (autoFulfill === null) {
            const { data: conn } = await admin
                .from('sales_channel_connections')
                .select('auto_fulfill_on_shipped')
                .eq('id', connectionId)
                .maybeSingle();
            autoFulfillByConnection.set(connectionId, conn?.auto_fulfill_on_shipped === true);
        }
    }

    // 5. Fulfil shipped orders in one RPC (stock deduction).
    const connectionOf = new Map<string, string>();
    for (const [cid, g] of byConnection) for (const item of g.items) connectionOf.set(item.order.id, cid);
    const toFulfill = [...results.values()]
        .filter((r) => r.status === 'sent' || r.status === 'already_shipped')
        .map((r) => r.orderId)
        .filter((id) => !fulfilledAt.get(id))
        .filter((id) => {
            if (autoFulfill !== null) return autoFulfill;
            const cid = connectionOf.get(id);
            return cid ? autoFulfillByConnection.get(cid) === true : false;
        });

    const fulfill: Record<string, { ok: boolean; error?: string }> = {};
    if (toFulfill.length) {
        const { data, error } = await admin.rpc('fulfill_orders', { p_order_ids: toFulfill });
        if (error) {
            await captureEdgeException(error, {
                function: 'order-dispatch-bulk',
                status: 500,
                tags: { step: 'fulfill_orders' },
            });
            for (const id of toFulfill) fulfill[id] = { ok: false, error: error.message };
        } else {
            for (const r of (data ?? []) as FulfillOutcome[]) fulfill[r.order_id] = { ok: r.ok, error: r.error };
        }
    }

    const ordered = rawItems
        .map((raw) => (typeof raw?.orderId === 'string' ? results.get(raw.orderId) : undefined))
        .filter((r, i, all): r is BulkItemResult => !!r && all.indexOf(r) === i)
        .map((r) => ({ ...r, ...(fulfill[r.orderId] ? { fulfill: fulfill[r.orderId] } : {}) }));

    return jsonResponse({ results: ordered });
});

function dispatchStore(admin: ReturnType<typeof serviceClient>, actorId: string): BulkDispatchStore {
    return {
        async prepare(item, now) {
            if (item.existing) {
                const { error } = await admin
                    .from('order_dispatches')
                    .update({
                        carrier: item.carrier,
                        tracking_number: item.trackingNumber,
                        status: nextDispatchStatus(item.existing.status as 'pending' | 'failed', 'retry'),
                        attempt_count: (item.existing.attempt_count ?? 0) + 1,
                        last_error: null,
                        updated_at: now,
                    })
                    .eq('id', item.existing.id);
                if (error) throw new Error('Failed to prepare dispatch', { cause: error });
                return item.existing.id;
            }
            const { data, error } = await admin
                .from('order_dispatches')
                .insert({
                    user_id: item.order.user_id,
                    created_by: actorId,
                    order_id: item.order.id,
                    connection_id: item.order.connection_id,
                    carrier: item.carrier,
                    tracking_number: item.trackingNumber,
                    status: 'pending',
                    attempt_count: 1,
                })
                .select('id')
                .single();
            if (error || !data) throw new Error('Failed to create dispatch', { cause: error });
            return String(data.id);
        },
        async markSent(dispatchId, orderId, status, shippedOrderStatus, lineResults, now) {
            const { error } = await admin
                .from('order_dispatches')
                .update({
                    status,
                    sent_at: now,
                    line_results: lineResults.length ? lineResults : null,
                    last_error: null,
                    updated_at: now,
                })
                .eq('id', dispatchId);
            if (error) throw new Error('Failed to save dispatch result', { cause: error });
            const { error: orderErr } = await admin
                .from('orders')
                .update({ status: shippedOrderStatus, synced_at: now, updated_at: now })
                .eq('id', orderId);
            if (orderErr) throw new Error('Failed to save shipped order', { cause: orderErr });
        },
        async markFailed(dispatchId, error, lineResults, now) {
            const { error: saveErr } = await admin
                .from('order_dispatches')
                .update({
                    status: nextDispatchStatus('pending', 'api_err'),
                    last_error: error,
                    line_results: lineResults.length ? lineResults : null,
                    updated_at: now,
                })
                .eq('id', dispatchId);
            if (saveErr) throw new Error('Failed to save dispatch failure', { cause: saveErr });
        },
    };
}
