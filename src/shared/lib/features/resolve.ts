import type { FeatureKey } from './keys';
import { planHasFeature } from './plan-matrix';

export type FeatureContext = {
    plan: string;
    profileOverrides?: ReadonlyMap<string, boolean>;
};

/**
 * Single branching point for feature access.
 * Call sites must use this (or useFeature) — no ad-hoc plan checks.
 */
export function resolveFeature(key: FeatureKey, ctx: FeatureContext): boolean {
    if (ctx.profileOverrides?.has(key)) {
        return Boolean(ctx.profileOverrides.get(key));
    }

    return planHasFeature(ctx.plan, key);
}
