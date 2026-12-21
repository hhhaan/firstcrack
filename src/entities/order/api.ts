import { isTerminalOrderStatus, TERMINAL_ORDER_STATUSES } from '@shared/lib/order-status';
import { supabase } from '@shared/lib/supabase';
import type { Database, Json } from '@shared/types/database.types';
import { addMonths, format, parse } from 'date-fns';

export type Order = Database['public']['Tables']['orders']['Row'];
export type OrderInsert = Database['public']['Tables']['orders']['Insert'];
export type OrderLine = Database['public']['Tables']['order_lines']['Row'];
export type OrderLineInsert = Database['public']['Tables']['order_lines']['Insert'];

export type OrderWithLines = Order & { order_lines: OrderLine[] };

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
        /** Remaining after the open slots of order batches. */
        roasted_grams_needed: number;
        green_grams_needed: number;
        /** Before planned order batches. Older servers omit these. */
        open_roasted_grams?: number;
        open_green_grams?: number;
        planned_roasted_grams?: number;
        green_available: number;
    }[];
    /** Remaining output of open order batches per (bean, profile), including demand that vanished. */
    planned?: { bean_id: string; roast_profile_id: string | null; roasted_grams: number }[];
    /** Open order lines without a product. They count nowhere above. */
    unmapped?: { lines: number; orders: number };
}

/** One order line's share of a schedule batch, as get_order_production_trace returns it. */
export interface OrderProductionTraceRow {
    order_line_id: string;
    bean_id: string;
    roasted_grams: number;
    plan_batch_id: string;
    plan_date: string;
    bean_name: string;
    green_lot: string;
    roast_profile_id: string | null;
    batch_status: string;
    session_ids: string[];
}

/** Orders a schedule batch serves. Order number and quantity only: no buyer data on work orders. */
export interface BatchOrderAllocation {
    plan_batch_id: string;
    roasted_grams: number;
    order_line_id: string;
    quantity: number;
    title: string;
    platform: string;
    platform_order_id: string;
    order_status: string;
}

type AllocationRow = {
    plan_batch_id: string;
    roasted_grams: number;
    order_line_id: string;
    order_lines: {
        quantity: number;
        title: string;
        orders: { platform: string; platform_order_id: string; status: string } | null;
    } | null;
};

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

    /** One read for every batch id (virtual recurrence ids have no allocations and are skipped). */
    listBatchAllocations: async (batchIds: readonly string[]): Promise<BatchOrderAllocation[]> => {
        const ids = batchIds.filter((id) => !id.includes(':'));
        if (ids.length === 0) return [];
        const { data, error } = await supabase
            .from('production_allocations')
            .select(
                'plan_batch_id, roasted_grams, order_line_id, order_lines(quantity, title, orders(platform, platform_order_id, status))',
            )
            .in('plan_batch_id', ids);
        if (error) throw error;
        return (data as unknown as AllocationRow[]).map((row) => ({
            plan_batch_id: row.plan_batch_id,
            roasted_grams: row.roasted_grams,
            order_line_id: row.order_line_id,
            quantity: row.order_lines?.quantity ?? 0,
            title: row.order_lines?.title ?? '',
            platform: row.order_lines?.orders?.platform ?? '',
            platform_order_id: row.order_lines?.orders?.platform_order_id ?? '',
            order_status: row.order_lines?.orders?.status ?? '',
        }));
    },

    getProductionTrace: async (orderId: string): Promise<OrderProductionTraceRow[]> => {
        const { data, error } = await supabase.rpc('get_order_production_trace', { p_order_id: orderId });
        if (error) throw error;
        return (data as unknown as OrderProductionTraceRow[] | null) ?? [];
    },
};
