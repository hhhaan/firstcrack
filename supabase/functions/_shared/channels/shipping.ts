/**
 * Recipient data for courier label export. Pure TS — no Deno globals.
 *
 * Personal data: never log these values or attach them to Sentry. Adapters pass them through
 * `CanonicalOrder.shipping` and `persistOrderShipping` is the only writer of `order_shipping`.
 */
import type { CanonicalShipping } from './types.ts';

type Rec = Record<string, unknown>;

function text(v: unknown): string | null {
    if (v == null) return null;
    const s = String(v).trim();
    return s ? s.slice(0, 500) : null;
}

function isEmpty(s: CanonicalShipping): boolean {
    return Object.values(s).every((v) => v == null);
}

/** Cafe24 `embed=receivers` — first receiver (multi-address orders are split by Cafe24 per shipment). */
export function cafe24Shipping(order: Rec): CanonicalShipping | null {
    const receivers = order.receivers;
    const r = (Array.isArray(receivers) ? receivers[0] : receivers) as Rec | undefined;
    if (!r || typeof r !== 'object') return null;
    const shipping: CanonicalShipping = {
        recipientName: text(r.name),
        phone: text(r.phone),
        mobile: text(r.cellphone),
        zipcode: text(r.zipcode),
        address1: text(r.address1),
        address2: text(r.address2),
        message: text(r.shipping_message),
    };
    return isEmpty(shipping) ? null : shipping;
}

/** Naver product-order detail `productOrder.shippingAddress` + `shippingMemo`. */
export function naverShipping(po: Rec): CanonicalShipping | null {
    const a = po.shippingAddress as Rec | undefined;
    if (!a || typeof a !== 'object') return null;
    const shipping: CanonicalShipping = {
        recipientName: text(a.name),
        phone: text(a.tel2),
        mobile: text(a.tel1),
        zipcode: text(a.zipCode),
        address1: text(a.baseAddress),
        address2: text(a.detailedAddress),
        message: text(po.shippingMemo),
    };
    return isEmpty(shipping) ? null : shipping;
}

export function shippingRow(orderId: string, userId: string, s: CanonicalShipping) {
    return {
        order_id: orderId,
        user_id: userId,
        recipient_name: s.recipientName,
        phone: s.phone,
        mobile: s.mobile,
        zipcode: s.zipcode,
        address1: s.address1,
        address2: s.address2,
        message: s.message,
        updated_at: new Date().toISOString(),
    };
}

/** Copy of the Cafe24 order without `receivers`, for `orders.raw` (sent to every orders page). */
export function withoutCafe24Recipient(order: Rec): Rec {
    const { receivers: _receivers, ...rest } = order;
    return rest;
}

/** Copy of the Naver detail entry without the shipping address and memo, for `orders.raw`. */
export function withoutNaverRecipient(entry: Rec): Rec {
    const strip = ({ shippingAddress: _address, shippingMemo: _memo, ...rest }: Rec): Rec => rest;
    const po = entry.productOrder;
    // mapDetail falls back to the entry itself when there is no `productOrder` wrapper.
    if (!po || typeof po !== 'object') return strip(entry);
    return { ...entry, productOrder: strip(po as Rec) };
}
