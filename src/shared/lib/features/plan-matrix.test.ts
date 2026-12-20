import { describe, expect, it } from 'vitest';
import { FEATURE, type FeatureKey } from './keys';
import {
    canAddMachine,
    canStartCharge,
    isCoreEntitled,
    isPaidPlan,
    isWritablePlan,
    mapServerBatchGateError,
    PLAN_MAX_DOSE_GRAMS,
    PRO_MONTHLY_BATCH_CAP,
    planDoseLimitCode,
    planHasFeature,
    planMaxBatchesPerMonth,
    planMaxDoseGrams,
    planMaxMachines,
    STARTER_MAX_DOSE_GRAMS,
} from './plan-matrix';
import { resolveFeature } from './resolve';

describe('machine control and Replay plans', () => {
    it.each(['trial', 'pro'])('%s can use manual machine controls but cannot Replay', (plan) => {
        expect(planHasFeature(plan, FEATURE.machineControl)).toBe(true);
        expect(planHasFeature(plan, FEATURE.machineReplay)).toBe(false);
    });

    it.each(['pro_plus', 'enterprise', 'team', 'tester', 'trial-event'])(
        '%s can use manual controls and Replay',
        (plan) => {
            expect(planHasFeature(plan, FEATURE.machineControl)).toBe(true);
            expect(planHasFeature(plan, FEATURE.machineReplay)).toBe(true);
        },
    );

    it.each(['free', 'read_only', '', 'unknown'])('%s cannot use either control feature', (plan) => {
        expect(planHasFeature(plan, FEATURE.machineControl)).toBe(false);
        expect(planHasFeature(plan, FEATURE.machineReplay)).toBe(false);
    });
});

describe('planHasFeature cupping', () => {
    it('allows core-entitled plans (trial included)', () => {
        expect(planHasFeature('trial', FEATURE.cupping)).toBe(true);
        expect(planHasFeature('pro', FEATURE.cupping)).toBe(true);
        expect(planHasFeature('team', FEATURE.cupping)).toBe(true);
        expect(planHasFeature('pro_plus', FEATURE.cupping)).toBe(true);
        expect(planHasFeature('enterprise', FEATURE.cupping)).toBe(true);
    });

    it('denies free / read_only', () => {
        expect(planHasFeature('free', FEATURE.cupping)).toBe(false);
        expect(planHasFeature('read_only', FEATURE.cupping)).toBe(false);
        expect(planHasFeature('', FEATURE.cupping)).toBe(false);
    });
});

describe('planHasFeature bbp', () => {
    it('is on for every plan', () => {
        for (const plan of ['trial', 'pro', 'team', 'pro_plus', 'enterprise', 'tester', 'free', 'read_only', '']) {
            expect(planHasFeature(plan, FEATURE.bbp)).toBe(true);
        }
    });
});

describe('plan state helpers', () => {
    it('isCoreEntitled: trial + paid only', () => {
        expect(isCoreEntitled('trial')).toBe(true);
        expect(isCoreEntitled('pro')).toBe(true);
        expect(isCoreEntitled('read_only')).toBe(false);
        expect(isCoreEntitled('free')).toBe(false);
    });

    it('isWritablePlan: only known writable plans', () => {
        expect(isWritablePlan('read_only')).toBe(false);
        expect(isWritablePlan('trial')).toBe(true);
        expect(isWritablePlan('pro')).toBe(true);
        expect(isWritablePlan('free')).toBe(true);
        expect(isWritablePlan('nope')).toBe(false);
        expect(isWritablePlan('')).toBe(false);
    });

    it('Starter can record and compare without acquiring Pro features', () => {
        expect(isPaidPlan('starter')).toBe(true);
        expect(isCoreEntitled('starter')).toBe(false);
        expect(planMaxMachines('starter')).toBe(1);
        expect(canStartCharge('starter', 99)).toBe(true);
        expect(canStartCharge('starter', 100)).toBe(false);
        expect(planHasFeature('starter', FEATURE.productionTools)).toBe(false);
        expect(planHasFeature('starter', FEATURE.machineControl)).toBe(false);
        expect(planHasFeature('starter', FEATURE.machineReplay)).toBe(false);
        expect(planHasFeature('pro', FEATURE.machineControl)).toBe(true);
    });

    it('bogus FeatureKey fail-closes instead of throwing', () => {
        expect(planHasFeature('pro', 'notAFeature' as FeatureKey)).toBe(false);
    });

    it('planHasFeature is exhaustive over FeatureKey (no silent-deny default)', () => {
        const pro: Record<FeatureKey, boolean> = {
            productionTools: true,
            cupping: true,
            orderIntegration: false,
            bbp: true,
            roastedInventory: false,
            productStock: false,
            team: false,
            fastPolling: true,
            machineControl: true,
            machineReplay: false,
            customMachineControl: false,
            simulator: false,
        };
        for (const key of Object.values(FEATURE)) {
            expect(planHasFeature('pro', key)).toBe(pro[key]);
        }
    });
});

describe('roasted inventory / product stock gating', () => {
    it('grants roastedInventory to Pro+ and above only', () => {
        expect(planHasFeature('free', FEATURE.roastedInventory)).toBe(false);
        expect(planHasFeature('pro', FEATURE.roastedInventory)).toBe(false);
        expect(planHasFeature('pro_plus', FEATURE.roastedInventory)).toBe(true);
        expect(planHasFeature('enterprise', FEATURE.roastedInventory)).toBe(true);
        expect(planHasFeature('team', FEATURE.roastedInventory)).toBe(true);
    });

    it('grants productStock to Pro+ and above only', () => {
        expect(planHasFeature('free', FEATURE.productStock)).toBe(false);
        expect(planHasFeature('pro', FEATURE.productStock)).toBe(false);
        expect(planHasFeature('pro_plus', FEATURE.productStock)).toBe(true);
        expect(planHasFeature('enterprise', FEATURE.productStock)).toBe(true);
        expect(planHasFeature('team', FEATURE.productStock)).toBe(true);
    });

    it('grants team to enterprise-class only', () => {
        expect(planHasFeature('free', FEATURE.team)).toBe(false);
        expect(planHasFeature('pro', FEATURE.team)).toBe(false);
        expect(planHasFeature('pro_plus', FEATURE.team)).toBe(false);
        expect(planHasFeature('enterprise', FEATURE.team)).toBe(true);
        expect(planHasFeature('team', FEATURE.team)).toBe(true);
    });

    it('grants customMachineControl to enterprise-class only', () => {
        expect(planHasFeature('pro_plus', FEATURE.customMachineControl)).toBe(false);
        expect(planHasFeature('pro', FEATURE.customMachineControl)).toBe(false);
        expect(planHasFeature('enterprise', FEATURE.customMachineControl)).toBe(true);
        expect(planHasFeature('team', FEATURE.customMachineControl)).toBe(true);
        expect(planHasFeature('tester', FEATURE.customMachineControl)).toBe(true);
    });
});

describe('resolveFeature', () => {
    it('uses plan matrix by default', () => {
        expect(resolveFeature(FEATURE.cupping, { plan: 'pro' })).toBe(true);
        expect(resolveFeature(FEATURE.cupping, { plan: 'free' })).toBe(false);
    });

    it('profile override wins', () => {
        const off = new Map([[FEATURE.cupping, false]]);
        const on = new Map([[FEATURE.cupping, true]]);
        expect(resolveFeature(FEATURE.cupping, { plan: 'pro', profileOverrides: off })).toBe(false);
        expect(resolveFeature(FEATURE.cupping, { plan: 'free', profileOverrides: on })).toBe(true);
    });
});

describe('isPaidPlan', () => {
    it('classifies plans', () => {
        expect(isPaidPlan('pro')).toBe(true);
        expect(isPaidPlan('free')).toBe(false);
    });
});

describe('planMaxMachines', () => {
    it('limits plans below Pro+ to 1', () => {
        expect(planMaxMachines('free')).toBe(1);
        expect(planMaxMachines('pro')).toBe(1);
        expect(planMaxMachines('trial')).toBe(1);
    });

    it('unlimited for Pro+ / enterprise / legacy team', () => {
        expect(planMaxMachines('pro_plus')).toBeNull();
        expect(planMaxMachines('enterprise')).toBeNull();
        expect(planMaxMachines('team')).toBeNull();
    });

    it('canAddMachine respects count', () => {
        expect(canAddMachine('pro', 0)).toBe(true);
        expect(canAddMachine('pro', 1)).toBe(false);
        expect(canAddMachine('pro_plus', 5)).toBe(true);
    });
});

describe('planMaxBatchesPerMonth', () => {
    it('caps free/pro at 200', () => {
        expect(planMaxBatchesPerMonth('free')).toBe(PRO_MONTHLY_BATCH_CAP);
        expect(planMaxBatchesPerMonth('pro')).toBe(200);
    });

    it('unlimited for Pro+', () => {
        expect(planMaxBatchesPerMonth('pro_plus')).toBeNull();
        expect(planMaxBatchesPerMonth('enterprise')).toBeNull();
    });

    it('read_only completes nothing', () => {
        expect(planMaxBatchesPerMonth('read_only')).toBe(0);
        expect(canStartCharge('read_only', 0)).toBe(false);
    });

    it('canStartCharge', () => {
        expect(canStartCharge('pro', 199)).toBe(true);
        expect(canStartCharge('pro', 200)).toBe(false);
        expect(canStartCharge('pro_plus', 500)).toBe(true);
    });
});

describe('planHasFeature simulator', () => {
    it('is never granted by a plan', () => {
        for (const plan of ['trial', 'read_only', 'free', 'pro', 'pro_plus', 'team', 'tester', 'enterprise', '']) {
            expect(planHasFeature(plan, FEATURE.simulator)).toBe(false);
        }
    });
});

describe('tester plan', () => {
    it('matches enterprise on every gate', () => {
        for (const key of Object.values(FEATURE)) {
            expect(planHasFeature('tester', key)).toBe(planHasFeature('enterprise', key));
        }
        expect(isPaidPlan('tester')).toBe(isPaidPlan('enterprise'));
        expect(isCoreEntitled('tester')).toBe(true);
        expect(isWritablePlan('tester')).toBe(true);
        expect(planMaxMachines('tester')).toBeNull();
        expect(planMaxBatchesPerMonth('tester')).toBeNull();
        expect(planHasFeature('tester', FEATURE.team)).toBe(true);
        expect(planHasFeature('tester', FEATURE.orderIntegration)).toBe(true);
    });
});

describe('trial-event', () => {
    it('offers tester features without marking the account as paid', () => {
        for (const key of Object.values(FEATURE)) {
            expect(planHasFeature('trial-event', key)).toBe(planHasFeature('tester', key));
        }
        expect(isPaidPlan('trial-event')).toBe(false);
        expect(isWritablePlan('trial-event')).toBe(true);
        expect(planMaxMachines('trial-event')).toBeNull();
        expect(planMaxBatchesPerMonth('trial-event')).toBeNull();
    });
});

describe('planMaxDoseGrams', () => {
    it('keeps Starter at 5 kg', () => {
        expect(planMaxDoseGrams('starter')).toBe(STARTER_MAX_DOSE_GRAMS);
        expect(STARTER_MAX_DOSE_GRAMS).toBe(5000);
        expect(planDoseLimitCode('starter')).toBe('starter_dose_limit');
    });

    it.each(['pro', 'pro_plus', 'trial', 'trial-event', 'free', 'read_only', 'garbage', ''])(
        'caps %s at 45 kg',
        (plan) => {
            expect(planMaxDoseGrams(plan)).toBe(PLAN_MAX_DOSE_GRAMS);
            expect(planDoseLimitCode(plan)).toBe('plan_dose_limit');
        },
    );

    it.each(['enterprise', 'tester', 'team'])('leaves %s uncapped', (plan) => {
        expect(planMaxDoseGrams(plan)).toBeNull();
    });

    it('maps the server plan_dose_limit RAISE with its DETAIL', () => {
        const err = mapServerBatchGateError({ message: 'plan_dose_limit', details: 'used=60000 cap=45000' });
        expect(err).toMatchObject({ code: 'plan_dose_limit', used: 60000, max: 45000 });
        expect(mapServerBatchGateError({ message: 'plan_dose_limit' })).toMatchObject({
            code: 'plan_dose_limit',
            max: PLAN_MAX_DOSE_GRAMS,
        });
    });
});
