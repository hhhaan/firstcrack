import { salesChannelInfo } from '@shared/lib/sales-channels';

type SheetOrder = { platform: string; connection_id: string | null; status: string };
type SheetDispatch = { status: string } | undefined;

/** An order belongs on today's label sheet until its dispatch has been sent. */
export const isSheetEligible = (order: SheetOrder, dispatch: SheetDispatch): boolean =>
    !!salesChannelInfo(order.platform)?.labelSheet &&
    !!order.connection_id &&
    order.status !== 'cancelled' &&
    order.status !== 'refunded' &&
    (!dispatch || dispatch.status === 'pending' || dispatch.status === 'failed');
