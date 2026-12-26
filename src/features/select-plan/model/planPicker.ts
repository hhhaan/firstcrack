import type { useRoastChargeUsage } from '@shared/lib/features';
import { create } from 'zustand';
import type { SellablePlan } from '../api/pricing';

type ChargeUsage = NonNullable<ReturnType<typeof useRoastChargeUsage>['data']>;

/** Why a new roast needs a plan. `inactive` is a lapsed subscription, not a trial. */
export type PlanBlock = 'batches' | 'expired' | 'inactive';

/** Reserved slots do not count: the roast that holds the last one can still start. */
export function resolvePlanBlock(
    plan: string,
    usage: Pick<ChargeUsage, 'used_batches' | 'batch_cap' | 'period_end'> | undefined,
    now: number,
): PlanBlock | null {
    if (plan === 'read_only') return 'inactive';
    if ((plan !== 'trial' && plan !== 'trial-event') || !usage) return null;
    if (usage.batch_cap != null && usage.used_batches >= usage.batch_cap) return 'batches';
    if (usage.period_end && now >= new Date(usage.period_end).getTime()) return 'expired';
    return null;
}

const CHECKOUT_PLAN: Record<SellablePlan, string> = {
    starter: 'starter-monthly',
    pro: 'pro-monthly',
    pro_plus: 'pro-plus-monthly',
};

export const checkoutUrl = (plan: SellablePlan) =>
    `https://firstcrackiscoming.com/start-pro?plan=${CHECKOUT_PLAN[plan]}`;

/** The plan picked for the user before they choose. `sameAsTrial` is true only when the features match. */
export function suggestPlan(plan: string, machineCount: number): { id: SellablePlan; sameAsTrial: boolean } {
    if (machineCount > 1 || plan === 'trial-event') return { id: 'pro_plus', sameAsTrial: false };
    return { id: 'pro', sameAsTrial: plan === 'trial' };
}

interface PlanPickerState {
    open: boolean;
    /** Checkout that opened in the browser. The account's plan is re-read until a paid one arrives. */
    checkout: { userId: string; plan: SellablePlan } | null;
    /** The last trial end that opened the picker by itself. Closing it must not bring it straight back. */
    announced: string | null;
    show: () => void;
    announce: (key: string) => void;
    /** Keeps the checkout: the payment may still finish in the browser. */
    close: () => void;
    startCheckout: (userId: string, plan: SellablePlan) => void;
    /** The paid plan was seen. */
    finishCheckout: () => void;
}

/** Memory only: a new launch announces an ended trial again. */
export const usePlanPickerStore = create<PlanPickerState>((set, get) => ({
    open: false,
    checkout: null,
    announced: null,
    show: () => set({ open: true }),
    announce: (key) => {
        if (get().announced !== key) set({ open: true, announced: key });
    },
    close: () => set({ open: false }),
    startCheckout: (userId, plan) => set({ checkout: { userId, plan } }),
    finishCheckout: () => set({ open: false, checkout: null }),
}));
