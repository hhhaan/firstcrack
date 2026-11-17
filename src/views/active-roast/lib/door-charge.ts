import { selectHopperOpenAllowed, useRoastingStore } from '@features/active-roast';

const waiting = () => {
    const { phase } = useRoastingStore.getState();
    return phase === 'preheating' || phase === 'standby';
};

/**
 * Hopper-open button → Charge. Call right before sending the command; null means do not send.
 * The returned commit records Charge at the send time and BT, unless another Charge came first
 * or the workspace changed while the command was in flight (triggerCharge captured the old one).
 */
export const prepareDoorCharge = (
    chargeReady: boolean,
    bt: number | null,
    triggerCharge: (bt: number | null, chargeTimeMs: number) => void,
    currentWorkspace: () => string | null,
): (() => void) | null => {
    if (!chargeReady || !selectHopperOpenAllowed(useRoastingStore.getState())) return null;
    const sentAt = Date.now();
    const workspace = currentWorkspace();
    // Skip, not just rely on triggerCharge's guard: its wrapper resets auto detection after an earlier Charge.
    return () => {
        if (waiting() && currentWorkspace() === workspace) triggerCharge(bt, sentAt);
    };
};
