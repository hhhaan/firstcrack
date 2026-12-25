/**
 * POST /order-shipping-recipients
 * Body: { orderIds: string[] }
 *
 * Reads recipient name, phone and address from the sales channel for a parcel label sheet.
 * Read-only on the platform. Recipients are returned once and never written to the database,
 * logs or Sentry: the label sheet is built on the device and the data leaves with that file.
 */
import {
    corsHeaders,
    getAuthenticatedUser,
    jsonResponse,
    resolveWorkspaceOwner,
    serviceClient,
} from '../_shared/auth.ts';
import { getAdapter } from '../_shared/channels/adapters.ts';
import type { ShippingRecipient } from '../_shared/channels/recipients.ts';
import { acquireDispatchRunLock, type ReleaseRunLockOutcome, releaseRunLock } from '../_shared/channels/run-lock.ts';
import { loadSecretsSession } from '../_shared/channels/secrets-session.ts';
import { captureEdgeException, respondServerError, serveWithSentry } from '../_shared/sentry.ts';

/** One request covers one day's cut-off batch; larger sheets are split by the client. */
export const MAX_RECIPIENT_ORDERS = 300;

type OrderRow = {
    id: string;
    user_id: string;
    platform: string;
    platform_order_id: string;
    connection_id: string | null;
    status: string;
    order_lines: { platform_line_id: string; status: string }[] | null;
};

export type RecipientRow = ShippingRecipient & { orderId: string; platform: string };
export type RecipientMiss = { orderId: string; reason: string };

serveWithSentry('order-shipping-recipients', async (req) => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers: corsHeaders });
    if (req.method !== 'POST') return jsonResponse({ error: 'Method not allowed' }, 405);

    const user = await getAuthenticatedUser(req);
    if (!user) return jsonResponse({ error: 'Unauthorized' }, 401);

    let body: { orderIds?: unknown };
    try {
        body = await req.json();
    } catch {
        return jsonResponse({ error: 'Invalid JSON' }, 400);
    }
    const orderIds = Array.isArray(body.orderIds)
        ? [...new Set(body.orderIds.filter((id): id is string => typeof id === 'string' && id.length > 0))]
        : [];
    if (!orderIds.length) return jsonResponse({ error: 'orderIds required' }, 400);
    if (orderIds.length > MAX_RECIPIENT_ORDERS) {
        return jsonResponse({ error: `at most ${MAX_RECIPIENT_ORDERS} orders per request` }, 400);
    }

    const admin = serviceClient();
    const { data, error } = await admin
        .from('orders')
        .select('id, user_id, platform, platform_order_id, connection_id, status, order_lines(platform_line_id, status)')
        .in('id', orderIds);
    if (error) return respondServerError('order-shipping-recipients', 'Failed to load orders', error);
    const orders = (data ?? []) as OrderRow[];

    // Every order must belong to a workspace the caller can open; one foreign id refuses the whole call.
    const owners = [...new Set(orders.map((o) => o.user_id))];
    for (const owner of owners) {
        if (!(await resolveWorkspaceOwner(req, owner, user.id))) return jsonResponse({ error: 'Forbidden' }, 403);
    }

    const missing: RecipientMiss[] = orderIds
        .filter((id) => !orders.some((o) => o.id === id))
        .map((orderId) => ({ orderId, reason: 'not_found' }));
    const byConnection = new Map<string, OrderRow[]>();
    for (const o of orders) {
        const adapter = o.platform === 'manual' ? null : getAdapterOrNull(o.platform);
        if (!o.connection_id || !adapter?.fetchRecipients) {
            missing.push({ orderId: o.id, reason: 'unsupported_platform' });
        } else if (o.status === 'cancelled' || o.status === 'refunded') {
            missing.push({ orderId: o.id, reason: 'cancelled' });
        } else {
            const list = byConnection.get(o.connection_id) ?? [];
            list.push(o);
            byConnection.set(o.connection_id, list);
        }
    }

    const rows: RecipientRow[] = [];
    for (const [connectionId, group] of byConnection) {
        const platform = group[0].platform;
        const adapter = getAdapter(platform);
        // Same lock as dispatch: a Cafe24 refresh here must not race a sync minting its own token.
        const lock = await acquireDispatchRunLock(admin, { connectionId, userId: group[0].user_id });
        if (!lock.ok) {
            const reason = lock.conflict ? 'channel_busy' : 'lock_failed';
            for (const o of group) missing.push({ orderId: o.id, reason });
            continue;
        }
        let outcome: ReleaseRunLockOutcome = { status: 'error', errorMessage: 'recipients aborted' };
        try {
            const session = await loadSecretsSession(admin, connectionId);
            const refreshed = await adapter.refreshAuth(session.current());
            if (refreshed) await session.rotate(refreshed);
            const found = await adapter.fetchRecipients!(
                session.current(),
                group.map((o) => ({
                    platformOrderId: o.platform_order_id,
                    platformLineIds: (o.order_lines ?? [])
                        .filter((l) => l.status === 'active')
                        .map((l) => l.platform_line_id),
                })),
                session.rotate,
            );
            const byPlatformId = new Map(found.map((r) => [r.platformOrderId, r]));
            for (const o of group) {
                const r = byPlatformId.get(o.platform_order_id);
                if (r?.name && r.address) rows.push({ ...r, orderId: o.id, platform });
                else missing.push({ orderId: o.id, reason: 'no_recipient' });
            }
            outcome = { status: 'success' };
        } catch (e) {
            // Platform error bodies can echo recipient fields — report the failure without them.
            const status = e && typeof e === 'object' && 'status' in e ? Number((e as { status: unknown }).status) : null;
            outcome = { status: 'error', errorMessage: `recipient fetch failed${status ? ` (${status})` : ''}` };
            await captureEdgeException(new Error(outcome.errorMessage), {
                function: 'order-shipping-recipients',
                status: 502,
                tags: { platform },
            });
            for (const o of group) missing.push({ orderId: o.id, reason: 'platform_error' });
        } finally {
            await releaseRunLock(admin, lock.runId, outcome);
        }
    }

    return jsonResponse({ rows, missing });
});

function getAdapterOrNull(platform: string) {
    try {
        return getAdapter(platform);
    } catch {
        return null;
    }
}
