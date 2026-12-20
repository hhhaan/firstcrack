import { isTerminalOrderStatus } from '@shared/lib/order-status';
import type { BadgeTone } from '@shared/ui/Badge';

export function orderStatusTone(status: string, fulfilled: boolean): BadgeTone {
    if (isTerminalOrderStatus(status)) return 'bad';
    if (fulfilled) return 'good';
    switch (status) {
        case 'paid':
        case 'preparing':
            return 'blue';
        case 'shipped':
        case 'delivered':
            return 'good';
        case 'pending':
            return 'muted';
        default:
            return 'neutral';
    }
}

export function channelStatusTone(status: string): BadgeTone {
    switch (status) {
        case 'active':
            return 'good';
        case 'error':
            return 'bad';
        case 'pending':
            return 'warn';
        case 'disabled':
            return 'muted';
        default:
            return 'neutral';
    }
}

export function dispatchTone(status: string, delayed: boolean): BadgeTone {
    if (delayed) return 'warn';
    switch (status) {
        case 'confirmed':
            return 'good';
        case 'sent':
            return 'blue';
        case 'failed':
            return 'bad';
        default:
            return 'muted';
    }
}
