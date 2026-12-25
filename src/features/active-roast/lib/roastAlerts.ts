export type RoastAlertKind =
    | 'ror-crash'
    | 'bt-over'
    | 'charge-temp'
    | 'after-charge'
    | 'before-fc'
    | 'before-drop'
    | 'after-drop';

/** Alarms that hold while a reading is out of range. The rest mark one moment. */
export type ConditionAlertKind = 'ror-crash' | 'bt-over' | 'charge-temp';

export type TimeAlertKind = Exclude<RoastAlertKind, ConditionAlertKind>;

export type RoastAlertThresholds = {
    /** Fire when BT RoR falls to or below this (°C/min). */
    rorCrashBelowCPerMin: number;
    /** Fire when BT reaches or exceeds this (°C). */
    btMaxC: number;
};

export type RoastAlertInput = {
    ror: number | null;
    bt: number | null;
    /** RoR is legitimately negative between charge and turning point — don't call that a crash. */
    afterTurningPoint: boolean;
};

/** Minutes; `null` = that alarm is off. */
export type TimeAlertConfig = {
    afterChargeMin: number | null;
    beforeFcMin: number | null;
    beforeDropMin: number | null;
    afterDropMin: number | null;
};

export type TimeAlertInput = {
    elapsedSec: number;
    /** Drop or End already marked — charge/FC/drop-before alarms stay silent. */
    dropped: boolean;
    /** Target profile `FC Start` time_sec. Null → before-FC is a no-op. */
    referenceFcStartSec: number | null;
    /** Target profile `Drop` time_sec. Null → before-drop is a no-op. */
    referenceDropSec: number | null;
    /** Current session Drop time_sec. Null → after-drop is a no-op. */
    sessionDropSec: number | null;
};

/**
 * Re-arm margin. A reading hovering on the threshold would otherwise fire on every poll;
 * an alert stays active until it recovers past threshold + margin.
 */
const HYSTERESIS = { ror: 1.5, bt: 3 } as const;

const holds = (kind: RoastAlertKind, input: RoastAlertInput, t: RoastAlertThresholds, wasActive: boolean): boolean => {
    if (kind === 'ror-crash') {
        if (!input.afterTurningPoint || input.ror == null) return false;
        return input.ror <= (wasActive ? t.rorCrashBelowCPerMin + HYSTERESIS.ror : t.rorCrashBelowCPerMin);
    }
    if (input.bt == null) return false;
    return input.bt >= (wasActive ? t.btMaxC - HYSTERESIS.bt : t.btMaxC);
};

const ALL_KINDS: RoastAlertKind[] = ['ror-crash', 'bt-over'];

/**
 * Alert kinds whose condition holds right now.
 *
 * @param active kinds active on the previous tick — feed the result back in so hysteresis applies.
 */
export const evaluateRoastAlerts = (
    input: RoastAlertInput,
    thresholds: RoastAlertThresholds,
    active: readonly RoastAlertKind[] = [],
): RoastAlertKind[] => ALL_KINDS.filter((kind) => holds(kind, input, thresholds, active.includes(kind)));

/** In band = within this distance of the target, from either side (preheat rises, a hot drum cools down). */
const CHARGE_TEMP_BAND_C = 2;
/** Once active, stay active until BT leaves by this much, so hovering on the edge does not flicker. */
const CHARGE_TEMP_REARM_C = 5;
/**
 * BT must stay in band this long. Right after Drop the empty drum falls through the Charge temperature
 * in a second or two (measured 201→146→197); that pass must not ring. A 30 °C/min preheat still spends ~8 s in band.
 */
export const CHARGE_TEMP_DWELL_MS = 5000;

export type ChargeTempState = {
    /** When BT entered the band; null when outside or unknown. */
    enteredAtMs: number | null;
    /** Banner condition. */
    active: boolean;
    /** Already rang in this wait. One sound per wait for Charge, however often BT re-enters. */
    rung: boolean;
};

export const CHARGE_TEMP_IDLE: ChargeTempState = { enteredAtMs: null, active: false, rung: false };

/**
 * One reading of the first batch's charge-temperature alarm. Reset to CHARGE_TEMP_IDLE when a new wait starts
 * or the target changes. A missing reading (disconnect, stale) keeps the alarm as it was but restarts the dwell.
 */
export const stepChargeTemp = (
    prev: ChargeTempState,
    bt: number | null,
    targetC: number,
    nowMs: number,
): ChargeTempState => {
    if (bt == null || !Number.isFinite(bt)) return { ...prev, enteredAtMs: null };
    const inBand = Math.abs(bt - targetC) <= (prev.active ? CHARGE_TEMP_REARM_C : CHARGE_TEMP_BAND_C);
    if (!inBand) return { ...prev, enteredAtMs: null, active: false };
    const enteredAtMs = prev.enteredAtMs ?? nowMs;
    const active = prev.active || nowMs - enteredAtMs >= CHARGE_TEMP_DWELL_MS;
    return { enteredAtMs, active, rung: prev.rung || active };
};

/** Between batches the alarm rings this far below the hopper target, ahead of the automatic hopper. */
export const CHARGE_APPROACH_LEAD_C = 5;

export type ChargeApproachState = {
    /** Consecutive readings inside the lead while rising from the bottom. */
    hits: number;
    active: boolean;
    /** Already rang in this wait. */
    rung: boolean;
};

export const CHARGE_APPROACH_IDLE: ChargeApproachState = { hits: 0, active: false, rung: false };

/**
 * One raw reading of the between-batch charge-temperature alarm. `risen`: this reading is 5°C above
 * the confirmed bottom, so the fall after Drop never rings. Two readings in a row ring; no dwell,
 * because BT crosses the whole lead in seconds.
 */
export const stepChargeApproach = (
    prev: ChargeApproachState,
    bt: number,
    targetC: number,
    risen: boolean,
): ChargeApproachState => {
    const hits = risen && bt >= targetC - CHARGE_APPROACH_LEAD_C ? prev.hits + 1 : 0;
    const near = bt >= targetC - CHARGE_APPROACH_LEAD_C - CHARGE_TEMP_REARM_C && bt <= targetC + CHARGE_TEMP_REARM_C;
    return { hits, active: near && (prev.active || hits >= 2), rung: prev.rung || hits >= 2 };
};

const dueAfter = (elapsedSec: number, originSec: number, offsetMin: number): boolean =>
    elapsedSec >= originSec + offsetMin * 60;

const dueBefore = (elapsedSec: number, eventSec: number, offsetMin: number): boolean => {
    const fireAt = eventSec - offsetMin * 60;
    return elapsedSec >= fireAt && elapsedSec < eventSec;
};

/**
 * Time / reference-event alarms. Fire once on the rising edge (no hysteresis):
 * the kind stays in the result while the window holds, then drops off.
 */
export const evaluateTimeAlerts = (input: TimeAlertInput, config: TimeAlertConfig): TimeAlertKind[] => {
    const out: TimeAlertKind[] = [];
    if (!input.dropped && config.afterChargeMin != null && dueAfter(input.elapsedSec, 0, config.afterChargeMin)) {
        out.push('after-charge');
    }
    if (
        !input.dropped &&
        config.beforeFcMin != null &&
        input.referenceFcStartSec != null &&
        dueBefore(input.elapsedSec, input.referenceFcStartSec, config.beforeFcMin)
    ) {
        out.push('before-fc');
    }
    if (
        !input.dropped &&
        config.beforeDropMin != null &&
        input.referenceDropSec != null &&
        dueBefore(input.elapsedSec, input.referenceDropSec, config.beforeDropMin)
    ) {
        out.push('before-drop');
    }
    if (
        input.dropped &&
        config.afterDropMin != null &&
        input.sessionDropSec != null &&
        dueAfter(input.elapsedSec, input.sessionDropSec, config.afterDropMin)
    ) {
        out.push('after-drop');
    }
    return out;
};
