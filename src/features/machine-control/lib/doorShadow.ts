import type { DoorShadowContext } from '@shared/types/sidecar';

/**
 * What the door card knows that the sidecar does not, for the sidecar's shadow door judgment
 * (`door_shadow.py`). `enabled` folds every frontend-only gate into one flag: the switch armed on
 * this connection, the roast state, a writable door. The sidecar judges BT, clocks and PID itself.
 */
export type DoorShadowFacts = {
    /** The Charge wait, tracked with the switch off too. null = no wait. */
    fill: { id: string; targetBt: number | null; enabled: boolean; sinceMs: number } | null;
    /** The live roast. null = not roasting. */
    discharge: { id: string; targetBt: number | null; enabled: boolean; afterTp: boolean } | null;
};

/** The request for these facts at this moment. Ages are taken now, so the sidecar can place both starts on its own clock. */
export const doorShadowBody = (
    facts: DoorShadowFacts,
    at: { connectionEpoch: number; pollIntervalMs: number; nowMs: number | null | undefined; elapsedSec: number },
): DoorShadowContext => ({
    connection_epoch: at.connectionEpoch,
    poll_interval_ms: at.pollIntervalMs,
    fill: facts.fill && {
        id: facts.fill.id,
        target_bt: facts.fill.targetBt,
        enabled: facts.fill.enabled,
        age_s: at.nowMs != null && at.nowMs > facts.fill.sinceMs ? (at.nowMs - facts.fill.sinceMs) / 1000 : 0,
    },
    discharge: facts.discharge && {
        id: facts.discharge.id,
        target_bt: facts.discharge.targetBt,
        enabled: facts.discharge.enabled,
        after_tp: facts.discharge.afterTp,
        age_s: at.elapsedSec > 0 ? at.elapsedSec : 0,
    },
});
