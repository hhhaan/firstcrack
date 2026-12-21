import type { RoastingRequirements } from '@entities/order';
import { describe, expect, it } from 'vitest';
import { buildPlanDraft, plannedSurplus } from './build-plan-draft';

const row = (over: Partial<RoastingRequirements['beans'][number]>): RoastingRequirements['beans'][number] => ({
    bean_id: 'eth',
    roast_profile_id: 'light',
    roasted_grams_needed: 13000,
    green_grams_needed: 15294,
    open_roasted_grams: 13000,
    open_green_grams: 15294,
    planned_roasted_grams: 0,
    green_available: 20000,
    ...over,
});

const lookups = { profileBatchKg: (id: string | null) => (id === 'light' ? 5 : null) };

describe('buildPlanDraft', () => {
    it('splits the spec example into four equal batches at the profile weight', () => {
        const [group] = buildPlanDraft({ products: [], beans: [row({})] }, lookups);
        expect(group).toMatchObject({ batchCount: 4, batchSizeKg: 3.9, yieldRatio: 0.85, greenShort: false });
    });

    it('skips rows that open order batches already cover', () => {
        const draft = buildPlanDraft(
            {
                products: [],
                beans: [row({ roasted_grams_needed: 0, green_grams_needed: 0, planned_roasted_grams: 13260 })],
            },
            lookups,
        );
        expect(draft).toEqual([]);
    });

    it('flags a bean whose profiles together need more green than in stock', () => {
        const draft = buildPlanDraft(
            {
                products: [],
                beans: [
                    row({ green_grams_needed: 6000, roasted_grams_needed: 5100, green_available: 10000 }),
                    row({
                        roast_profile_id: 'dark',
                        green_grams_needed: 6000,
                        roasted_grams_needed: 5100,
                        green_available: 10000,
                    }),
                ],
            },
            lookups,
        );
        expect(draft.map((g) => g.greenShort)).toEqual([true, true]);
        // No profile weight → default 5 kg.
        expect(draft[1]).toMatchObject({ batchCount: 2, batchSizeKg: 3 });
    });

    it('falls back to the remaining ratio when an older server omits open grams', () => {
        const [group] = buildPlanDraft(
            {
                products: [],
                beans: [
                    row({
                        open_roasted_grams: undefined,
                        open_green_grams: undefined,
                        roasted_grams_needed: 800,
                        green_grams_needed: 1000,
                    }),
                ],
            },
            lookups,
        );
        expect(group?.yieldRatio).toBe(0.8);
    });
});

describe('plannedSurplus', () => {
    it('reports planned output left over after a cancellation', () => {
        expect(
            plannedSurplus({
                products: [],
                beans: [row({ open_roasted_grams: 5100, roasted_grams_needed: 0 })],
                planned: [
                    { bean_id: 'eth', roast_profile_id: 'light', roasted_grams: 9945 },
                    { bean_id: 'kenya', roast_profile_id: null, roasted_grams: 3000 },
                ],
            }),
        ).toEqual([
            { beanId: 'eth', grams: 4845 },
            { beanId: 'kenya', grams: 3000 },
        ]);
    });
});
