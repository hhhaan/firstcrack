/**
 * Shipping recipient mapping for the parcel label sheet.
 * Pure TS — no Deno / npm.
 *
 * Recipient name, phone and address are read from the platform when the user exports a label
 * sheet and returned once. They are never written to `orders` or logged.
 */

export interface ShippingRecipient {
    platformOrderId: string;
    name: string;
    phone: string;
    phone2: string;
    zipCode: string;
    address: string;
    message: string;
}

const text = (value: unknown): string => (value == null ? '' : String(value).trim());

const joinAddress = (...parts: unknown[]): string =>
    parts
        .map(text)
        .filter(Boolean)
        .join(' ');

/**
 * One Naver product-order detail (`product-orders/query`) → recipient.
 * Field names follow the product-order structure the sync already reads (`order`, `productOrder`);
 * the address lives on `productOrder.shippingAddress`.
 */
export function naverRecipientFromDetail(entry: unknown): ShippingRecipient | null {
    if (!entry || typeof entry !== 'object') return null;
    const e = entry as Record<string, unknown>;
    const order = (e.order ?? {}) as Record<string, unknown>;
    const po = (e.productOrder ?? e) as Record<string, unknown>;
    const ship = (po.shippingAddress ?? e.shippingAddress ?? {}) as Record<string, unknown>;
    const platformOrderId = text(order.orderId ?? po.orderId);
    if (!platformOrderId) return null;
    return {
        platformOrderId,
        name: text(ship.name),
        phone: text(ship.tel1),
        phone2: text(ship.tel2),
        zipCode: text(ship.zipCode),
        address: joinAddress(ship.baseAddress, ship.detailedAddress),
        message: text(po.shippingMemo ?? ship.shippingMemo),
    };
}

/**
 * Naver splits an order into product orders that share one address. Keep the first recipient per
 * order that has a name; product orders without an address (e.g. cancelled ones) do not win.
 */
export function mergeNaverRecipients(details: unknown[]): Map<string, ShippingRecipient> {
    const out = new Map<string, ShippingRecipient>();
    for (const detail of details) {
        const r = naverRecipientFromDetail(detail);
        if (!r) continue;
        const prev = out.get(r.platformOrderId);
        if (!prev || (!prev.name && r.name)) out.set(r.platformOrderId, r);
    }
    return out;
}

/** Cafe24 `GET /orders/{order_id}/receivers` → recipient (first receiver of the order). */
export function cafe24RecipientFromReceivers(platformOrderId: string, json: unknown): ShippingRecipient | null {
    if (!json || typeof json !== 'object') return null;
    const list = (json as { receivers?: unknown }).receivers;
    const first = Array.isArray(list) ? (list[0] as Record<string, unknown> | undefined) : undefined;
    if (!first) return null;
    const cellphone = text(first.cellphone);
    const phone = text(first.phone);
    return {
        platformOrderId,
        name: text(first.name),
        // A parcel label needs a mobile number first; the landline is the fallback column.
        phone: cellphone || phone,
        phone2: cellphone ? phone : '',
        zipCode: text(first.zipcode),
        address: text(first.address_full) || joinAddress(first.address1, first.address2),
        message: text(first.shipping_message),
    };
}

/**
 * Shopify `Order { shippingAddress note }` node → recipient.
 * Name, phone and address are protected customer data (level 2). When the app lacks that access
 * Shopify returns them as `null`, which leaves the recipient without a name or address.
 */
export function shopifyRecipientFromNode(platformOrderId: string, node: unknown): ShippingRecipient | null {
    if (!node || typeof node !== 'object') return null;
    const n = node as Record<string, unknown>;
    const ship = n.shippingAddress as Record<string, unknown> | null | undefined;
    if (!ship) return null;
    const street = joinAddress(ship.address1, ship.address2);
    // Korean stores often type the full road address into address1; don't repeat the region.
    const region = [ship.province, ship.city].map(text).filter((part) => part && !street.includes(part));
    return {
        platformOrderId,
        name: text(ship.name) || joinAddress(ship.lastName, ship.firstName),
        phone: text(ship.phone),
        phone2: '',
        zipCode: text(ship.zip),
        address: joinAddress(...region, street),
        message: text(n.note),
    };
}
