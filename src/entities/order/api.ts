import { isTerminalOrderStatus, TERMINAL_ORDER_STATUSES } from '@shared/lib/order-status';
import { supabase } from '@shared/lib/supabase';
import type { Database, Json } from '@shared/types/database.types';
import { addMonths, format, parse } from 'date-fns';

export type Order = Database['public']['Tables']['orders']['Row'];
export type OrderInsert = Database['public']['Tables']['orders']['Insert'];
export type OrderLine = Database['public']['Tables']['order_lines']['Row'];
export type OrderLineInsert = Database['public']['Tables']['order_lines']['Insert'];

export type OrderWithLines = Order & { order_lines: OrderLine[] };
export type OrderShipping = Database['public']['Tables']['order_shipping']['Row'];

/** A channel order waiting for a tracking number, with its recipient (personal data — never log). */
export type ShippingQueueOrder = Pick<
    Order,
    'id' | 'platform' | 'platform_order_id' | 'buyer_name' | 'ordered_at' | 'status' | 'fulfilled_at'
> & {
    order_lines: Pick<OrderLine, 'title' | 'quantity' | 'status' | 'product_id'>[];
    order_shipping: OrderShipping | null;
};

export interface FulfillManyResult {
    order_id: string;
    ok: boolean;
    error?: string;
}

/**
 * Platform statuses that still need a tracking number. `pending` is excluded on purpose: it is
 * Cafe24 `paid=F` / Naver `PAYMENT_WAITING` (bank transfer not yet received) — no label for those.
 */
const AWAITING_SHIPMENT_STATUSES = ['paid', 'preparing'];
const QUEUE_PAGE = 1000;
/** Hard ceiling for one export/import session; ~5 days of a 1 t/day roastery at 200 g bags. */
export const SHIPPING_QUEUE_MAX = 20000;

export interface RoastingRequirements {
    products: {
        product_id: string;
        name: string;
        ordered_units: number;
        on_hand_units: number;
        shortfall_units: number;
    }[];
    beans: {
        bean_id: string;
        roast_profile_id: string | null;
        roasted_grams_needed: number;
        green_grams_needed: number;
        green_available: number;
    }[];
}

const SELECT_WITH_LINES = '*, order_lines(*)';

/**
 * `fulfilled` is not an order status — it is `fulfilled_at IS NOT NULL`. The table badge already
 * merges the two, so the filter exposes the same three buckets the user actually reasons about
 * instead of the seven raw platform statuses.
 */
export type OrderStatusFilter = 'all' | 'unfulfilled' | 'fulfilled' | 'cancelled';

export interface OrderPageParams {
    userId: string;
    page: number;
    pageSize: number;
    status?: OrderStatusFilter;
    platform?: string | null;
    /** Matches buyer name or platform order id. */
    search?: string;
    fromYM?: string | null;
    toYM?: string | null;
}

export interface OrderPage {
    data: OrderWithLines[];
    total: number;
}

/**
 * PostgREST `.or()` uses `,` to separate conditions and `()` to group them, so those three
 * characters would let a search term rewrite the filter. `%`/`_` stay — they are ilike
 * wildcards inside the value and are harmless (arguably useful) here.
 */
export const sanitizeOrTerm = (term: string) => term.replace(/[,()]/g, ' ').trim();

export const orderApi = {
    listPaginated: async ({
        userId,
        page,
        pageSize,
        status = 'all',
        platform,
        search,
        fromYM,
        toYM,
    }: OrderPageParams): Promise<OrderPage> => {
        const safePage = Math.max(1, Math.ceil(page));
        const from = (safePage - 1) * pageSize;

        let query = supabase
            .from('orders')
            .select(SELECT_WITH_LINES, { count: 'exact' })
            .eq('user_id', userId)
            .order('ordered_at', { ascending: false })
            .range(from, from + pageSize - 1);

        if (status === 'cancelled') query = query.in('status', TERMINAL_ORDER_STATUSES);
        if (status === 'fulfilled')
            query = query.not('fulfilled_at', 'is', null).not('status', 'in', `(${TERMINAL_ORDER_STATUSES.join(',')})`);
        if (status === 'unfulfilled')
            query = query.is('fulfilled_at', null).not('status', 'in', `(${TERMINAL_ORDER_STATUSES.join(',')})`);

        if (platform) query = query.eq('platform', platform);
        if (fromYM) query = query.gte('ordered_at', `${fromYM}-01`);
        if (toYM) {
            // Half-open interval [startOfMonth, startOfNextMonth) — same idiom as roastSessionApi
            // so a month boundary never depends on how many days that month has.
            const nextMonthStart = addMonths(parse(toYM, 'yyyy-MM', new Date()), 1);
            query = query.lt('ordered_at', format(nextMonthStart, 'yyyy-MM-dd'));
        }

        const term = search ? sanitizeOrTerm(search) : '';
        if (term) query = query.or(`buyer_name.ilike.%${term}%,platform_order_id.ilike.%${term}%`);

        const { data, count, error } = await query;
        if (error) throw error;
        return { data: data ?? [], total: count ?? 0 };
    },

    /**
     * Manual order entry. `create_order` inserts the header and its lines in one transaction —
     * a failing line rolls the header back too, so no orphan orders (#105).
     */
    create: async (
        order: OrderInsert,
        lines: Omit<OrderLineInsert, 'order_id' | 'user_id'>[],
    ): Promise<OrderWithLines> => {
        const { data: orderId, error } = await supabase.rpc('create_order', {
            p_order: order as unknown as Json,
            p_lines: lines as unknown as Json,
        });
        if (error) throw error;
        const { data, error: readErr } = await supabase
            .from('orders')
            .select(SELECT_WITH_LINES)
            .eq('id', orderId)
            .single();
        if (readErr) throw readErr;
        return data;
    },

    /**
     * Bind one synced line to a product right away (the mapping row makes future syncs agree).
     * Refused once the order is fulfilled: that line was never deducted, and giving it a
     * product now would let a later cancel restore stock that never left.
     */
    setLineProduct: async (lineId: string, productId: string): Promise<void> => {
        const { data: line, error: readErr } = await supabase
            .from('order_lines')
            .select('id, orders!inner(fulfilled_at, status)')
            .eq('id', lineId)
            .single();
        if (readErr) throw readErr;
        const order = line.orders as unknown as { fulfilled_at: string | null; status: string };
        if (order.fulfilled_at || isTerminalOrderStatus(order.status)) {
            throw new Error('order_line_not_relinkable');
        }
        const { error } = await supabase.from('order_lines').update({ product_id: productId }).eq('id', lineId);
        if (error) throw error;
    },

    /** Atomic RPC: deducts stock for active mapped lines + stamps fulfilled_at in one transaction. */
    fulfill: async (orderId: string): Promise<void> => {
        const { error } = await supabase.rpc('fulfill_order', { p_order_id: orderId });
        if (error) throw error;
    },

    /**
     * Bulk fulfil in one round trip per 500 orders. Each order runs `fulfill_order` in its own
     * subtransaction server-side, so a refusal (unmapped line, terminal status) only fails that order.
     */
    fulfillMany: async (orderIds: string[]): Promise<FulfillManyResult[]> => {
        const results: FulfillManyResult[] = [];
        for (let i = 0; i < orderIds.length; i += 500) {
            const { data, error } = await supabase.rpc('fulfill_orders', { p_order_ids: orderIds.slice(i, i + 500) });
            if (error) throw error;
            results.push(...((data as unknown as FulfillManyResult[]) ?? []));
        }
        return results;
    },

    /**
     * Channel orders without a sent dispatch, oldest first, with recipient data. Paged by 1000 so
     * PostgREST's row cap never truncates a large backlog silently.
     */
    listShippingQueue: async (userId: string, platform?: string | null): Promise<ShippingQueueOrder[]> => {
        const out: ShippingQueueOrder[] = [];
        for (let from = 0; from < SHIPPING_QUEUE_MAX; from += QUEUE_PAGE) {
            let query = supabase
                .from('orders')
                .select(
                    'id, platform, platform_order_id, buyer_name, ordered_at, status, fulfilled_at, order_lines(title, quantity, status, product_id), order_shipping(*), order_dispatches(status)',
                )
                .eq('user_id', userId)
                .neq('platform', 'manual')
                .in('status', AWAITING_SHIPMENT_STATUSES)
                .order('ordered_at', { ascending: true })
                .order('id', { ascending: true })
                .range(from, from + QUEUE_PAGE - 1);
            if (platform) query = query.eq('platform', platform);
            const { data, error } = await query;
            if (error) throw error;
            const rows = (data ?? []) as unknown as (ShippingQueueOrder & {
                order_dispatches: { status: string }[] | { status: string } | null;
            })[];
            for (const { order_dispatches, ...row } of rows) {
                const dispatches = Array.isArray(order_dispatches)
                    ? order_dispatches
                    : order_dispatches
                      ? [order_dispatches]
                      : [];
                if (dispatches.some((d) => d.status === 'sent' || d.status === 'confirmed')) continue;
                out.push(row);
            }
            if (rows.length < QUEUE_PAGE) break;
        }
        return out;
    },

    /** Atomic RPC: restore stock for fulfilled lines + set status cancelled. */
    cancel: async (orderId: string): Promise<void> => {
        const { error } = await supabase.rpc('cancel_order', { p_order_id: orderId });
        if (error) throw error;
    },

    getRoastingRequirements: async (userId: string): Promise<RoastingRequirements> => {
        const { data, error } = await supabase.rpc('get_roasting_requirements', { p_user_id: userId });
        if (error) throw error;
        return (data as unknown as RoastingRequirements) ?? { products: [], beans: [] };
    },
};
