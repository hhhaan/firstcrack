/** Platforms whose recipients the label sheet can read. */
export const SHEET_PLATFORMS = new Set(['naver', 'cafe24', 'shopify']);

type SheetOrder = { platform: string; connection_id: string | null; status: string };
type SheetDispatch = { status: string } | undefined;

/** An order belongs on today's label sheet until its dispatch has been sent. */
export const isSheetEligible = (order: SheetOrder, dispatch: SheetDispatch): boolean =>
    SHEET_PLATFORMS.has(order.platform) &&
    !!order.connection_id &&
    order.status !== 'cancelled' &&
    order.status !== 'refunded' &&
    (!dispatch || dispatch.status === 'pending' || dispatch.status === 'failed');
