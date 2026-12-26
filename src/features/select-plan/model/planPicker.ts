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

interface PlanPickerState {
    open: boolean;
    /** Account whose checkout opened in the browser. Its plan is re-read until a paid one arrives. */
    checkoutUserId: string | null;
    /** The last trial end that opened the picker by itself. Closing it must not bring it straight back. */
    announced: string | null;
    show: () => void;
    announce: (key: string) => void;
    close: () => void;
    startCheckout: (userId: string) => void;
}

/** Memory only: a new launch announces an ended trial again. */
export const usePlanPickerStore = create<PlanPickerState>((set, get) => ({
    open: false,
    checkoutUserId: null,
    announced: null,
    show: () => set({ open: true }),
    announce: (key) => {
        if (get().announced !== key) set({ open: true, announced: key });
    },
    close: () => set({ open: false }),
    startCheckout: (userId) => set({ checkoutUserId: userId }),
}));
