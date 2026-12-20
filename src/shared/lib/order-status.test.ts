import { describe, expect, it } from 'vitest';
import { isTerminalOrderStatus, ORDER_STATUSES, TERMINAL_ORDER_STATUSES } from './order-status';

describe('order statuses', () => {
    it('treats only cancelled and refunded as terminal', () => {
        expect(ORDER_STATUSES.filter(isTerminalOrderStatus)).toEqual([...TERMINAL_ORDER_STATUSES]);
        expect(isTerminalOrderStatus('confirmed')).toBe(false);
    });
});
