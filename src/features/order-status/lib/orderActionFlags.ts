import { isTerminalOrderStatus, type OrderStatus } from '@shared/lib/order-status';

/** Platform statuses that still need local fulfill (stock) before dispatch. */
const FULFILLABLE_STATUSES: ReadonlySet<string> = new Set<OrderStatus>(['paid', 'preparing', 'shipped', 'delivered']);

export type OrderActionOrder = {
    status: string;
    fulfilled_at: string | null;
    platform: string;
    connection_id: string | null;
    order_lines: { status: string; product_id: string | null }[];
};

export type OrderActionDispatch = { status: string } | null | undefined;

export const orderActionFlags = (order: OrderActionOrder, dispatch?: OrderActionDispatch) => {
    const cancelled = isTerminalOrderStatus(order.status);
    const fulfilled = !!order.fulfilled_at && !cancelled;
    const fulfillable = !fulfilled && !cancelled && FULFILLABLE_STATUSES.has(order.status);
    // fulfill_order deducts nothing for a line without a product and refuses the order
    // (order_has_unmapped_lines), so the action stays visible but disabled until every line is linked.
    const fulfillBlockedByUnmapped =
        fulfillable && order.order_lines.some((l) => l.status === 'active' && !l.product_id);
    const canFulfill = fulfillable && !fulfillBlockedByUnmapped;
    const canDispatch =
        order.platform !== 'manual' &&
        fulfilled &&
        !!order.connection_id &&
        (!dispatch || dispatch.status === 'failed');
    // Local cancel restores product stock; channel-platform cancellations are synced FROM the platform
    // (webhook and/or poll — Naver has no webhook, cancels arrive via poll claim statuses), so manual-only
    // local cancel avoids double-restoring.
    const canCancel = order.platform === 'manual' && !cancelled;
    return { cancelled, fulfilled, canFulfill, fulfillBlockedByUnmapped, canDispatch, canCancel };
};
