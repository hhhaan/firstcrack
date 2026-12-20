import type { ShippingQueueOrder } from '@entities/order';
import { toCsv } from './csv';

/**
 * Courier upload sheet. Column names follow the common Korean courier-program import layout
 * (CJ대한통운 / 한진 / 롯데 / 우체국 / 로젠 all let the user map columns once and save the mapping),
 * so one generic layout covers them. `주문번호` is the platform order id — the tracking file that
 * comes back is matched on it.
 */
export const COURIER_SHEET_HEADERS = [
    '주문번호',
    '받는분',
    '받는분전화',
    '받는분휴대폰',
    '우편번호',
    '주소',
    '상세주소',
    '배송메모',
    '품목',
    '수량',
    '주문자',
    '주문일시',
] as const;

export interface CourierSheet {
    csv: string;
    /** Orders exported without a recipient row (synced before shipping capture, or platform omitted it). */
    missingRecipient: number;
}

export function buildCourierSheet(orders: ShippingQueueOrder[]): CourierSheet {
    let missingRecipient = 0;
    const rows = orders.map((o) => {
        const s = o.order_shipping;
        if (!s?.address1) missingRecipient++;
        const lines = o.order_lines.filter((l) => l.status === 'active');
        const items = lines.map((l) => `${l.title} x${l.quantity}`).join(' / ');
        const qty = lines.reduce((n, l) => n + l.quantity, 0);
        return [
            o.platform_order_id,
            s?.recipient_name ?? o.buyer_name ?? '',
            s?.phone ?? '',
            s?.mobile ?? s?.phone ?? '',
            s?.zipcode ?? '',
            s?.address1 ?? '',
            s?.address2 ?? '',
            s?.message ?? '',
            items,
            qty,
            o.buyer_name ?? '',
            o.ordered_at,
        ];
    });
    return { csv: toCsv([[...COURIER_SHEET_HEADERS], ...rows]), missingRecipient };
}
