/**
 * BT is on its second fall once it sits this far below the rebound's peak.
 * From 118 recorded Giesen waits (2026-12-15): none showed a false second fall at 2, 3 or 5°C, and
 * operators lit the burner about 3°C under the peak, so a wider value mostly fires after them.
 */
export const SECOND_FALL_C = 2;

/**
 * Where BT is after Drop: still on the first fall, on the residual-heat rebound, or falling again
 * with the burner off. Only the last one may ignite.
 */
export type IgnitionStage = 'falling' | 'rebounding' | 'fallingAgain';

export type Ignition = {
    stage: IgnitionStage;
    /** Highest BT two consecutive readings both reached since the rebound was confirmed. */
    peak: number | null;
    last: number | null;
    /** Readings in a row at or under `peak - SECOND_FALL_C`. */
    falls: number;
    /** Readings in a row at or under the reheat BT. */
    below: number;
};

export const newIgnition = (): Ignition => ({ stage: 'falling', peak: null, last: null, falls: 0, below: 0 });

/**
 * Note one reading the Waiting period counted (after the first minute, valid, new). `rises` is that
 * period's count of readings in a row 5°C above its bottom. `fire` is true on each reading that
 * meets the rule; the caller writes once and stops noting.
 *
 * The rebound's peak can stay under the reheat BT (a reheat BT set from the Charge temperature
 * usually is above it). BT is then already under the reheat BT when the second fall is confirmed,
 * and that confirmation is the moment.
 */
export const noteIgnition = (
    state: Ignition,
    bt: number,
    rises: number,
    targetBt: number | null,
): { state: Ignition; fire: boolean } => {
    if (state.stage === 'falling') {
        const stage = rises >= 2 ? 'rebounding' : 'falling';
        return { state: { ...newIgnition(), stage, last: bt }, fire: false };
    }
    // Two readings must both reach a height for it to be the peak, so one spike is not one.
    const peak = Math.max(state.peak ?? Number.NEGATIVE_INFINITY, Math.min(state.last ?? bt, bt));
    const falls = bt <= peak - SECOND_FALL_C ? state.falls + 1 : 0;
    const below = targetBt != null && bt <= targetBt ? state.below + 1 : 0;
    const stage = state.stage === 'fallingAgain' || falls >= 2 ? 'fallingAgain' : 'rebounding';
    return { state: { stage, peak, last: bt, falls, below }, fire: stage === 'fallingAgain' && below >= 2 };
};
