import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fetchPlanPricing, formatPlanPrice } from '../api/pricing';
import { resolvePlanBlock, suggestPlan, usePlanPickerStore } from './planPicker';

const NOW = Date.parse('2026-12-26T00:00:00Z');
const usage = (used: number, end = '2027-01-01T00:00:00Z') => ({
    used_batches: used,
    batch_cap: 20,
    period_end: end,
});

describe('resolvePlanBlock', () => {
    it.each([
        ['trial', usage(19), null],
        ['trial', usage(20), 'batches'],
        ['trial', usage(3, '2026-12-26T00:00:00Z'), 'expired'],
        ['trial-event', usage(20), 'batches'],
        ['trial', undefined, null],
        ['read_only', undefined, 'inactive'],
        ['starter', usage(20), null],
        ['pro', usage(20), null],
        ['', undefined, null],
    ] as const)('%s %o → %s', (plan, row, expected) => {
        expect(resolvePlanBlock(plan, row, NOW)).toBe(expected);
    });
});

describe('suggestPlan', () => {
    it.each([
        ['trial', 0, 'pro', true],
        ['trial', 1, 'pro', true],
        ['trial', 2, 'pro_plus', false],
        ['trial-event', 1, 'pro_plus', false],
        ['read_only', 1, 'pro', false],
    ] as const)('%s with %i roasters → %s', (plan, count, id, sameAsTrial) => {
        expect(suggestPlan(plan, count)).toEqual({ id, sameAsTrial });
    });
});

describe('plan picker store', () => {
    beforeEach(() => usePlanPickerStore.setState({ open: false, announced: null }));

    it('announces one trial end once, and still opens on request', () => {
        const store = usePlanPickerStore.getState();
        store.announce('u:batches');
        expect(usePlanPickerStore.getState().open).toBe(true);
        store.close();
        store.announce('u:batches');
        expect(usePlanPickerStore.getState().open).toBe(false);
        store.show();
        expect(usePlanPickerStore.getState().open).toBe(true);
    });
});

describe('plan pricing', () => {
    it.each([
        [26900, 'KRW', '₩26,900'],
        [3840, 'JPY', '¥3,840'],
        [29.99, 'USD', '$29.99'],
        [49, 'USD', '$49'],
    ] as const)('formats %s %s', (amount, currency, text) => {
        expect(formatPlanPrice(amount, currency)).toBe(text);
    });

    it.each([
        ['an error status', new Response('', { status: 503 })],
        ['an unknown currency', Response.json({ currency: 'EUR', plans: [{ id: 'pro', monthly: 1 }] })],
        ['no plans', Response.json({ currency: 'KRW', plans: [] })],
    ])('rejects %s', async (_label, response) => {
        vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response));
        await expect(fetchPlanPricing()).rejects.toThrow();
        vi.unstubAllGlobals();
    });
});
