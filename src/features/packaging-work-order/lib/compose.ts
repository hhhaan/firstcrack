import type { PackagingProduct, PackagingSource, PackagingWorkOrder } from '@entities/packaging-run';
import { totalBatchMark } from '@shared/lib/sessionRoastTitle';
import { format } from 'date-fns';

/** covered: stock on hand fills every open order · partial: some units are there · pending: none. */
export type PackagingStatus = 'covered' | 'partial' | 'pending';

export type PackagingRow = PackagingProduct & {
    status: PackagingStatus;
    /** Units the roasted stock on hand can still make, after the products listed above took theirs. */
    readyUnits: number;
    /** Why the rest cannot be packed yet. Null when nothing is missing or the product holds no coffee. */
    waitingFor: 'roast' | 'blend' | null;
    lots: PackagingSource[];
};

export type PackagingOrder = {
    orderId: string;
    platform: string;
    number: string;
    items: { productId: string; name: string; units: number }[];
};

const sourceKey = (x: { bean_id: string | null; blend_id: string | null }) =>
    x.blend_id ? `blend:${x.blend_id}` : x.bean_id ? `bean:${x.bean_id}` : null;

/** Products of one bean share its bulk: each takes its units in list order, so no gram is promised twice. */
export const composePackaging = ({ products, sources }: PackagingWorkOrder) => {
    const left = new Map<string, number>();
    const rows = products.map((p): PackagingRow => {
        const key = sourceKey(p);
        let readyUnits = 0;
        if (key) {
            const bulk = left.get(key) ?? Math.max(0, p.bulk_grams ?? 0);
            readyUnits = Math.min(p.shortfall_units, Math.floor(bulk / p.net_weight_grams));
            left.set(key, bulk - readyUnits * p.net_weight_grams);
        }
        return {
            ...p,
            readyUnits,
            status: p.shortfall_units === 0 ? 'covered' : p.on_hand_units > 0 ? 'partial' : 'pending',
            waitingFor: key && readyUnits < p.shortfall_units ? (p.blend_id ? 'blend' : 'roast') : null,
            lots: key ? sources.filter((s) => sourceKey(s) === key) : [],
        };
    });

    const orders = new Map<string, PackagingOrder>();
    for (const p of products) {
        for (const o of p.orders) {
            const order = orders.get(o.order_id) ?? {
                orderId: o.order_id,
                platform: o.platform,
                number: o.platform_order_id,
                items: [],
            };
            order.items.push({ productId: p.product_id, name: p.name, units: o.units });
            orders.set(o.order_id, order);
        }
    }
    return {
        rows,
        orders: [...orders.values()],
        unitsLeft: rows.reduce((sum, r) => sum + r.shortfall_units, 0),
        unitsReady: rows.reduce((sum, r) => sum + r.readyUnits, 0),
    };
};

export type ComposedPackaging = ReturnType<typeof composePackaging>;

type Lot = Pick<PackagingSource, 'session_id' | 'roasted_at' | 'total_batch_number' | 'batch_name'>;

export const lotName = (lot: Lot): string =>
    lot.batch_name?.trim() ||
    (lot.total_batch_number != null ? totalBatchMark(lot.total_batch_number) : lot.session_id.slice(0, 8));

export const roastDate = (lot: Lot): string | null =>
    lot.roasted_at ? format(new Date(lot.roasted_at), 'yyyy-MM-dd') : null;

export const formatLot = (lot: Lot): string => [lotName(lot), roastDate(lot)].filter(Boolean).join(' · ');
