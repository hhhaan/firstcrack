import { useActiveWorkspace } from '@entities/organization';
import { isPaidPlan, useAccountPlan, useRoastChargeUsage } from '@shared/lib/features';
import { useExpiryClock } from '@shared/lib/features/useExpiryClock';
import { fetchProfile } from '@shared/lib/profile';
import { profileKeys } from '@shared/lib/query-keys';
import { useQuery } from '@tanstack/react-query';
import { type PlanBlock, resolvePlanBlock, usePlanPickerStore } from './planPicker';

/**
 * Own workspace only. A team member cannot pay for the owner's plan, so a foreign workspace never
 * offers a checkout.
 */
export function usePlanBlock(): PlanBlock | null {
    const { authUserId, isForeignWorkspace, isWorkspaceReady } = useActiveWorkspace();
    const plan = useAccountPlan();
    const own = isWorkspaceReady && !isForeignWorkspace;
    const trial = plan === 'trial' || plan === 'trial-event';
    const { data: usage } = useRoastChargeUsage(authUserId, plan, own && trial);
    const now = useExpiryClock(usage?.period_end);
    return own ? resolvePlanBlock(plan, usage, now) : null;
}

const CHECKOUT_POLL_MS = 5_000;

/** After checkout opens, re-read the plan on return to the app, and on a timer while the picker is open. */
export function useCheckoutStatus(): 'idle' | 'waiting' | 'paid' {
    const { authUserId } = useActiveWorkspace();
    const plan = useAccountPlan();
    const open = usePlanPickerStore((s) => s.open);
    const started = usePlanPickerStore((s) => s.checkoutUserId !== null && s.checkoutUserId === authUserId);
    const paid = isPaidPlan(plan);
    const waiting = started && !paid;
    useQuery({
        queryKey: profileKeys.detail(authUserId),
        queryFn: () => fetchProfile(authUserId),
        enabled: waiting,
        refetchOnWindowFocus: waiting ? 'always' : false,
        refetchInterval: waiting && open ? CHECKOUT_POLL_MS : false,
    });
    if (!started) return 'idle';
    return paid ? 'paid' : 'waiting';
}
