import { FEATURE, type FeatureKey } from './keys';

/** Event trials have tester features, but are neither paid nor unlimited trials. */
/** `tester` is internal-only, entitled exactly like enterprise. Never sold — set by hand. */
const PAID_PLANS = new Set(['pro', 'team', 'pro_plus', 'tester', 'enterprise']);

/** Pro+ 이상. Legacy `team` maps to enterprise-class. */
const PRO_PLUS_PLANS = new Set(['pro_plus', 'tester', 'enterprise', 'team', 'trial-event']);

/** E-commerce order integration + team host: enterprise-class (tester internal mirror). */
const ORDER_INTEGRATION_PLANS = new Set(['enterprise', 'team', 'tester', 'trial-event']);

export function isPaidPlan(plan: string): boolean {
    return plan === 'starter' || PAID_PLANS.has(plan);
}

/** Trial runs at Pro core level; read_only (and legacy free) get nothing. */
export function isCoreEntitled(plan: string): boolean {
    return plan === 'trial' || plan === 'trial-event' || PAID_PLANS.has(plan);
}

/** Known writable plans only — unknown/garbage strings are not writable. */
export function isWritablePlan(plan: string): boolean {
    return isCoreEntitled(plan) || plan === 'free' || plan === 'starter';
}

const FEATURE_PREDICATE = {
    [FEATURE.productionTools]: (plan: string) => plan !== 'starter',
    [FEATURE.cupping]: isCoreEntitled,
    [FEATURE.bbp]: () => true,
    [FEATURE.fastPolling]: isCoreEntitled,
    [FEATURE.orderIntegration]: (plan: string) => ORDER_INTEGRATION_PLANS.has(plan),
    [FEATURE.customMachineControl]: (plan: string) => ORDER_INTEGRATION_PLANS.has(plan),
    [FEATURE.team]: (plan: string) => ORDER_INTEGRATION_PLANS.has(plan),
    [FEATURE.roastedInventory]: (plan: string) => PRO_PLUS_PLANS.has(plan),
    [FEATURE.productStock]: (plan: string) => PRO_PLUS_PLANS.has(plan),
    [FEATURE.machineControl]: isCoreEntitled,
    [FEATURE.machineReplay]: (plan: string) => PRO_PLUS_PLANS.has(plan),
    /** Never a plan entitlement. Turn on with profiles.simulator_enabled. */
    [FEATURE.simulator]: () => false,
} satisfies Record<FeatureKey, (plan: string) => boolean>;

/** Plan → feature. Only place that encodes “who gets what”. Exhaustive on FeatureKey. */
export function planHasFeature(plan: string, key: FeatureKey): boolean {
    return FEATURE_PREDICATE[key]?.(plan) ?? false;
}

/**
 * Max registered real machines (Virtual excluded).
 * `null` = unlimited.
 * Below Pro+: 1 machine. Pro+ / enterprise / legacy team: unlimited.
 */
export function planMaxMachines(plan: string): number | null {
    if (PRO_PLUS_PLANS.has(plan)) return null;
    return 1;
}

export function canAddMachine(plan: string, realMachineCount: number): boolean {
    const max = planMaxMachines(plan);
    if (max == null) return true;
    return realMachineCount < max;
}

/** Charges per UTC calendar month. `null` = unlimited. Pro = 200; Pro+ = unlimited. */
// Anchors parsed by scripts/check-plan-caps.mjs (parity with the SQL batch-gate migration).
// Keep the `NAME = <number>` shape — if you change the format, update the script.
export const PRO_MONTHLY_BATCH_CAP = 200;
const STARTER_BATCH_CAP = 100;
/** Starter is for roasters up to 5 kg: one batch's green dose may not exceed this (server-enforced). */
export const STARTER_MAX_DOSE_GRAMS = 5000;
/**
 * Every non-Starter, non-enterprise-class plan: one batch's green dose may not exceed this
 * (server-enforced by private.enforce_plan_dose_limit). Enterprise-class machines start at 45 kg.
 */
export const PLAN_MAX_DOSE_GRAMS = 45000;

/** Enterprise-class plans with no per-batch dose cap (legacy `team` included). */
const UNCAPPED_DOSE_PLANS = new Set(['enterprise', 'tester', 'team']);

/** Max green dose per batch in grams. `null` = no plan cap (the 500 kg sanity bound still applies). */
export function planMaxDoseGrams(plan: string): number | null {
    if (plan === 'starter') return STARTER_MAX_DOSE_GRAMS;
    if (UNCAPPED_DOSE_PLANS.has(plan)) return null;
    return PLAN_MAX_DOSE_GRAMS;
}

/** Plan dose gate code for a dose over the plan cap; Starter keeps its own code. */
export function planDoseLimitCode(plan: string): 'starter_dose_limit' | 'plan_dose_limit' {
    return plan === 'starter' ? 'starter_dose_limit' : 'plan_dose_limit';
}

/** Trial ends at whichever comes first: 14 days from signup or 20 lifetime Charges. */
export const TRIAL_DURATION_DAYS = 14;
export const TRIAL_BATCH_CAP = 20;

/** Explicitly enrolled outreach accounts; independent of signup and the ordinary trial. */
export const TRIAL_EVENT_DURATION_DAYS = 90;
export const TRIAL_EVENT_BATCH_CAP = 100;

export function planMaxBatchesPerMonth(plan: string): number | null {
    if (PRO_PLUS_PLANS.has(plan)) return null;
    if (plan === 'read_only') return 0;
    if (plan === 'starter') return STARTER_BATCH_CAP;
    return PRO_MONTHLY_BATCH_CAP;
}

export function planChargeCap(plan: string): number | null {
    if (plan === 'trial') return TRIAL_BATCH_CAP;
    if (plan === 'trial-event') return TRIAL_EVENT_BATCH_CAP;
    return planMaxBatchesPerMonth(plan);
}

export function canStartCharge(plan: string, chargesInPeriod: number): boolean {
    const max = planChargeCap(plan);
    if (max == null) return true;
    return chargesInPeriod < max;
}

/** Matches the RAISE codes of the server batch gate (enforce_batch_gate / profile_write_error). */
export type BatchGateCode =
    | 'monthly_batch_cap'
    | 'trial_batch_cap'
    | 'trial_expired'
    | 'trial_event_batch_cap'
    | 'trial_event_expired'
    | 'read_only_plan'
    | 'starter_batch_cap'
    | 'starter_weight_required'
    | 'starter_dose_limit'
    | 'starter_machine_limit'
    | 'starter_machine_capacity'
    | 'starter_period_unavailable'
    | 'starter_reservation_required'
    | 'starter_feature_not_included'
    | 'plan_dose_limit';

const STARTER_GATE_CAPS = {
    starter_batch_cap: STARTER_BATCH_CAP,
    starter_weight_required: 0,
    starter_dose_limit: STARTER_MAX_DOSE_GRAMS,
    starter_machine_limit: 1,
    starter_machine_capacity: 0,
    starter_period_unavailable: 0,
    starter_reservation_required: 0,
    starter_feature_not_included: 0,
    plan_dose_limit: PLAN_MAX_DOSE_GRAMS,
} as const;

const GATE_MESSAGES: Record<BatchGateCode, (used: number, max: number) => string> = {
    starter_batch_cap: () => 'Starter has reached its 100-roast billing-period limit.',
    starter_weight_required: () => 'A positive green coffee dose is required on Starter.',
    starter_dose_limit: () => 'Starter supports batches up to 5 kg of green coffee.',
    starter_machine_limit: () => 'Starter supports one physical roaster.',
    starter_machine_capacity: () => 'Starter supports roasters up to 5 kg.',
    starter_period_unavailable: () => 'Starter billing-period information is not yet available.',
    starter_reservation_required: () => 'This roast does not have a Starter reservation.',
    starter_feature_not_included: () => 'This feature is not included in Starter.',
    plan_dose_limit: () =>
        'Your plan supports batches up to 45 kg of green coffee. Larger batches can be saved on Enterprise.',
    monthly_batch_cap: (used, max) =>
        `Monthly batch limit reached (${used}/${max}). Upgrade to Pro+ for unlimited batches.`,
    trial_batch_cap: (used, max) => `Trial batch limit reached (${used}/${max}). Upgrade to keep roasting.`,
    trial_expired: () => 'Trial period has ended. Upgrade to keep roasting.',
    trial_event_batch_cap: (used, max) => `Trial batch limit reached (${used}/${max}). Upgrade to keep roasting.`,
    trial_event_expired: () => 'Trial period has ended. Upgrade to keep roasting.',
    read_only_plan: () => 'Subscription inactive — account is read-only. Upgrade to keep roasting.',
};

export class BatchLimitError extends Error {
    readonly used: number;
    readonly max: number;
    readonly code: BatchGateCode;

    constructor(used: number, max: number, code: BatchGateCode = 'monthly_batch_cap') {
        super(GATE_MESSAGES[code](used, max));
        this.name = 'BatchLimitError';
        this.used = used;
        this.max = max;
        this.code = code;
    }
}

/** PostgrestError is a plain object, not an Error — and the RAISE DETAIL lands in `details`. */
function gateErrorText(e: unknown): string {
    if (e && typeof e === 'object') {
        const o = e as { message?: unknown; details?: unknown };
        if (o.message != null || o.details != null) return `${o.message ?? ''} ${o.details ?? ''}`;
    }
    return String(e);
}

/** Server gate RAISE → typed error (client pre-checks can be bypassed; this catches the authority path). */
export function mapServerBatchGateError(e: unknown): BatchLimitError | null {
    const msg = gateErrorText(e);
    for (const code of Object.keys(STARTER_GATE_CAPS) as (keyof typeof STARTER_GATE_CAPS)[]) {
        if (!msg.includes(code)) continue;
        const detail = /used=(\d+) cap=(\d+)/.exec(msg);
        return new BatchLimitError(
            detail ? Number(detail[1]) : 0,
            detail ? Number(detail[2]) : STARTER_GATE_CAPS[code],
            code,
        );
    }
    if (msg.includes('trial_event_batch_cap'))
        return new BatchLimitError(TRIAL_EVENT_BATCH_CAP, TRIAL_EVENT_BATCH_CAP, 'trial_event_batch_cap');
    if (msg.includes('trial_event_expired')) return new BatchLimitError(0, 0, 'trial_event_expired');
    if (msg.includes('monthly_batch_cap')) {
        // DETAIL 'used=N cap=M' is the server's own number — the constant only covers a parse miss,
        // so a cap change deployed ahead of the app release still reports truthfully.
        const detail = /used=(\d+) cap=(\d+)/.exec(msg);
        if (detail) return new BatchLimitError(Number(detail[1]), Number(detail[2]));
        return new BatchLimitError(PRO_MONTHLY_BATCH_CAP, PRO_MONTHLY_BATCH_CAP);
    }
    if (msg.includes('trial_batch_cap'))
        return new BatchLimitError(TRIAL_BATCH_CAP, TRIAL_BATCH_CAP, 'trial_batch_cap');
    if (msg.includes('trial_expired')) return new BatchLimitError(0, 0, 'trial_expired');
    if (msg.includes('read_only_plan')) return new BatchLimitError(0, 0, 'read_only_plan');
    return null;
}
