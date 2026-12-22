import { TURNAROUND_RISE_C, type WaitEvidence, waitFloorPassed } from '@shared/lib/batchTurnaround';
import type { ObservationQuality } from './observation';

/**
 * Whether a door may open on this render, and the one-second hold's rules. Each door's hold record and delivery stay in the hook.
 * The sidecar's door shadow (`src-tauri/sidecar/door_shadow.py`) mirrors these rules on its read clock. Change both together:
 * `src-tauri/sidecar/tests/fixtures/door_traces.json` runs through both sides.
 */

const finite = (value: number | null | undefined): value is number => value != null && Number.isFinite(value);

export type DoorReading = {
    reconnecting: boolean;
    observationQuality: ObservationQuality | null;
    liveBt: number | null;
    pollIntervalMs: number | null | undefined;
    /** Sidecar read clock, seconds. */
    lastValidDeviceTimestamp: number | null | undefined;
    /** Host clock when that reading arrived, ms. */
    lastValidReceivedAtMs: number | null | undefined;
    nowMs: number | null | undefined;
};

/** A valid reading from a healthy poll, no older than 1.5 polling intervals. */
export const readingFresh = (r: DoorReading): boolean =>
    !r.reconnecting &&
    r.observationQuality === 'valid' &&
    finite(r.pollIntervalMs) &&
    r.pollIntervalMs > 0 &&
    r.pollIntervalMs <= 1000 &&
    finite(r.lastValidDeviceTimestamp) &&
    finite(r.lastValidReceivedAtMs) &&
    finite(r.nowMs) &&
    r.nowMs >= r.lastValidReceivedAtMs &&
    r.nowMs - r.lastValidReceivedAtMs <= r.pollIntervalMs * 1.5;

/**
 * How a new valid reading continues a door action's one-second hold. Both clocks must move forward
 * and neither may skip more than `gapMs`; anything else starts the hold over. Shared by the hopper
 * and discharge doors. `device` is the sidecar read clock in seconds, `receipt` the host clock in ms.
 */
export const dwellStep = (
    last: { device: number; receipt: number } | null,
    device: number,
    receipt: number,
    gapMs: number,
): 'same' | 'reset' | 'start' | 'extend' => {
    if (!last) return 'start';
    if (last.device === device && last.receipt === receipt) return 'same';
    if (device <= last.device || receipt <= last.receipt) return 'reset';
    return (device - last.device) * 1000 > gapMs || receipt - last.receipt > gapMs ? 'start' : 'extend';
};
/** The hold has lasted a second on both clocks. */
export const dwellHeld = (firstDevice: number, firstReceipt: number, device: number, receipt: number) =>
    device - firstDevice >= 1 && receipt - firstReceipt >= 1000;

/** BT a probe can physically report. Anything else is a fault, not a temperature. */
export const btPlausible = (bt: number | null): bt is number => finite(bt) && bt >= 0 && bt <= 400;

export type HopperOpenInput = {
    /** Switch on for this wait, on the connection it was armed on. */
    armed: boolean;
    targetBt: number | null;
    roasting: boolean;
    /** The roast state lets the hopper open: before Charge, admitted, not reviewing. */
    hopperOpenAllowed: boolean;
    /** The wait exists and no manual hopper command ended automatic opening. */
    waitActive: boolean;
    doorWritable: boolean;
    reading: DoorReading;
    wait: WaitEvidence | undefined;
};

/** Hopper-open action: BT fell below the target during the wait and rose back to it, a rise off the bottom. */
export const hopperOpenDue = (input: HopperOpenInput): boolean => {
    const { targetBt, wait, reading } = input;
    const { liveBt, nowMs } = reading;
    const switchOn = input.armed && !input.roasting && input.hopperOpenAllowed && input.waitActive;
    if (!switchOn || !input.doorWritable || !finite(targetBt)) return false;
    if (!readingFresh(reading) || !btPlausible(liveBt) || !finite(nowMs) || !wait) return false;
    const fellBelowTarget = wait.seen.min < targetBt;
    const roseBack = liveBt >= targetBt && liveBt >= wait.seen.min + TURNAROUND_RISE_C;
    return fellBelowTarget && roseBack && waitFloorPassed(wait, nowMs, reading.lastValidDeviceTimestamp);
};

export type DischargeOpenInput = {
    /** Switch on for this Charge, on the connection it was armed on. */
    armed: boolean;
    targetBt: number | null;
    roasting: boolean;
    roastFinished: boolean;
    sidecarConnected: boolean;
    afterTurningPoint: boolean;
    /** 180 seconds of roast time on both clocks. */
    floorPassed: boolean;
    doorWritable: boolean;
    /** Session, workspace, actor and connection the audit record binds. */
    auditBound: boolean;
    reading: DoorReading;
};

/** Discharge-open action: BT at or above the target after actual TP and the 180-second floor. */
export const dischargeOpenDue = (input: DischargeOpenInput): boolean => {
    const { targetBt, reading } = input;
    const roastStage =
        input.armed &&
        input.roasting &&
        !input.roastFinished &&
        input.sidecarConnected &&
        input.afterTurningPoint &&
        input.floorPassed;
    if (!roastStage || !input.doorWritable || !input.auditBound || targetBt == null) return false;
    return readingFresh(reading) && btPlausible(reading.liveBt) && reading.liveBt >= targetBt;
};
