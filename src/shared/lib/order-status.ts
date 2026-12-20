/**
 * Order statuses as the `orders.status` CHECK allows them
 * (supabase/migrations/20260717000001_orders.sql). `fulfilled` is not a status: it is `fulfilled_at`.
 */
export const ORDER_STATUSES = [
    'pending',
    'paid',
    'preparing',
    'shipped',
    'delivered',
    'cancelled',
    'refunded',
] as const;

export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Statuses that end an order. */
export const TERMINAL_ORDER_STATUSES = ['cancelled', 'refunded'] as const satisfies readonly OrderStatus[];

export const isTerminalOrderStatus = (status: string): boolean =>
    (TERMINAL_ORDER_STATUSES as readonly string[]).includes(status);
