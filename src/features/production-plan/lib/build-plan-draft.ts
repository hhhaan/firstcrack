import type { RoastingRequirements } from '@entities/order';
import { splitIntoBatches } from '@shared/lib/production-batches';

/** Used when a profile has no batch weight. Matches a common 5 kg shop roaster. */
export const DEFAULT_BATCH_KG = 5;
const DEFAULT_YIELD = 0.85;

export type PlanDraftGroup = {
    beanId: string;
    roastProfileId: string | null;
    /** Roasted grams still uncovered by stock and open order batches. */
    roastedNeededGrams: number;
    greenNeededGrams: number;
    /** Green → roasted ratio of the demand (product yields weighted by grams). */
    yieldRatio: number;
    /** Green stock of the bean, shared by every profile row of that bean. */
    greenAvailableGrams: number;
    /** All groups of this bean together need more green than is in stock. */
    greenShort: boolean;
    batchCount: number;
    batchSizeKg: number;
};

type Lookups = {
    profileBatchKg: (profileId: string | null) => number | null | undefined;
};

const yieldOf = (row: RoastingRequirements['beans'][number]) => {
    const roasted = row.open_roasted_grams ?? row.roasted_grams_needed;
    const green = row.open_green_grams ?? row.green_grams_needed;
    const ratio = green > 0 ? roasted / green : 0;
    return ratio > 0 && ratio <= 1 ? Math.round(ratio * 10000) / 10000 : DEFAULT_YIELD;
};

/**
 * One draft group per (bean, profile) with remaining demand, split into equal batches at the
 * profile's batch weight. Pure: the modal edits the result before anything is written.
 */
export function buildPlanDraft(req: RoastingRequirements | undefined, { profileBatchKg }: Lookups): PlanDraftGroup[] {
    const rows = (req?.beans ?? []).filter((row) => row.roasted_grams_needed > 0 && row.green_grams_needed > 0);
    const greenByBean = new Map<string, number>();
    for (const row of rows) greenByBean.set(row.bean_id, (greenByBean.get(row.bean_id) ?? 0) + row.green_grams_needed);

    const groups: PlanDraftGroup[] = [];
    for (const row of rows) {
        const split = splitIntoBatches({
            greenGrams: row.green_grams_needed,
            recommendedKg: profileBatchKg(row.roast_profile_id) || DEFAULT_BATCH_KG,
        });
        if (!split) continue;
        groups.push({
            beanId: row.bean_id,
            roastProfileId: row.roast_profile_id,
            roastedNeededGrams: row.roasted_grams_needed,
            greenNeededGrams: row.green_grams_needed,
            yieldRatio: yieldOf(row),
            greenAvailableGrams: row.green_available,
            greenShort: (greenByBean.get(row.bean_id) ?? 0) > row.green_available,
            ...split,
        });
    }
    return groups;
}

/** Planned output above the current demand, per (bean, profile): what a cancellation left behind. */
export function plannedSurplus(req: RoastingRequirements | undefined): { beanId: string; grams: number }[] {
    const open = new Map<string, number>();
    for (const row of req?.beans ?? []) {
        open.set(`${row.bean_id}:${row.roast_profile_id ?? ''}`, row.open_roasted_grams ?? row.roasted_grams_needed);
    }
    const surplus: { beanId: string; grams: number }[] = [];
    for (const p of req?.planned ?? []) {
        const extra = p.roasted_grams - (open.get(`${p.bean_id}:${p.roast_profile_id ?? ''}`) ?? 0);
        if (extra > 0) surplus.push({ beanId: p.bean_id, grams: extra });
    }
    return surplus;
}
