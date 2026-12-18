import { describe, expect, it } from 'vitest';
import { isSheetEligible } from './eligibility';

const order = { platform: 'naver', connection_id: 'c1', status: 'paid' };

describe('isSheetEligible', () => {
    it('takes channel orders that are not shipped yet', () => {
        expect(isSheetEligible(order, undefined)).toBe(true);
        expect(isSheetEligible(order, { status: 'failed' })).toBe(true);
        expect(isSheetEligible({ ...order, platform: 'cafe24' }, { status: 'pending' })).toBe(true);
    });

    it('leaves out sent, cancelled, manual and unconnected orders', () => {
        expect(isSheetEligible(order, { status: 'sent' })).toBe(false);
        expect(isSheetEligible(order, { status: 'confirmed' })).toBe(false);
        expect(isSheetEligible({ ...order, status: 'cancelled' }, undefined)).toBe(false);
        expect(isSheetEligible({ ...order, platform: 'manual' }, undefined)).toBe(false);
        expect(isSheetEligible({ ...order, platform: 'shopify' }, undefined)).toBe(true);
        expect(isSheetEligible({ ...order, platform: 'toss' }, undefined)).toBe(false);
        expect(isSheetEligible({ ...order, connection_id: null }, undefined)).toBe(false);
    });
});
