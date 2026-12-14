import {
    DEFAULT_DAY_BATCH_PREFIX,
    DEFAULT_PROFILE_BATCH_PREFIX,
    DEFAULT_TOTAL_BATCH_PREFIX,
    normalizeBatchTitleDaily,
    normalizeDayBatchPrefix,
    normalizeProfileBatchPrefix,
    normalizeTotalBatchPrefix,
} from '@shared/lib/sessionRoastTitle';
import type { BatchTitleDaily, BatchTitleNumbering } from '@shared/types/roast';
import { type AlertSoundKind, isAlertSoundKind } from '../lib/alertSound';
import type { AutoChargeMode, AutoDropMode } from '../lib/autoCharge';
import { BBP_MAX_SECONDS } from '../lib/bbp-types';
import { type CurveStyles, DEFAULT_CURVE_STYLES, normalizeCurveStyles, TARGET_CURVE_TONES } from '../lib/curve-style';
import { DEFAULT_EVENT_BUTTONS, normalizeEventButtons, type RoastEventButtons } from '../lib/event-buttons';
import {
    DEFAULT_MANUAL_CONTROLS,
    type ManualControlSetting,
    normalizeManualControls,
    normalizeManualControlsByMachine,
} from '../lib/manual-controls';
import {
    fromDisplayTempDelta,
    normalizeRorTicks,
    normalizeTemperatureTicks,
    type TemperatureUnit,
    toDisplayTempDelta,
} from '../lib/temperature';

export type PollIntervalMs = 500 | 1000;
export type RorSpanSec = 15 | 30 | 60;
/** Labels drawn inside the roast chart. Stored as 100–200 (1×–2×). */
export type FontScalePct = number;
/** line = verticals on temp+control with top labels | tempLine = temp verticals + top labels | callout = short leader from the BT point */
export type EventMarkerStyle = 'line' | 'tempLine' | 'callout';
/**
 * DROP 시 Replay가 꺼질 때 화력 처리.
 * 'hold' — 마지막 화력을 유지 (연속 배치 재승온 시간 절약)
 * 'zero' — 히터 0
 */
export type PidDropBehavior = 'hold' | 'zero';

// ── Field rules ──────────────────────────────────────────────────────────────

const INVALID = Symbol('invalid');

/** One stored setting: its default, and what a stored or edited value becomes. */
type Rule<T> = {
    readonly default: T;
    /** The value to keep, or `INVALID` when this field cannot hold it. */
    readonly parse: (value: unknown) => T | typeof INVALID;
    /** An invalid edit keeps the previous value. Without it the default returns. */
    readonly keepPrevious?: true;
} & Bounds;

/** A setting decided from other fields or from keys older versions stored. See `crossFieldRules`. */
type Derived<T> = { readonly default: T; readonly derived: true } & Bounds;

/** Inclusive limits of a numeric setting, in its stored unit. The settings screen reads them. */
type Bounds = { readonly min?: number; readonly max?: number };

const KEEP = { keepPrevious: true } as const;
type Keep = typeof KEEP;

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

const inRange = (value: unknown, min: number, max: number): value is number =>
    isFiniteNumber(value) && value >= min && value <= max;

const flag = (fallback: boolean): Rule<boolean> => ({
    default: fallback,
    parse: (value) => (typeof value === 'boolean' ? value : INVALID),
});

/** Any finite number, pulled into `min`–`max`. */
const clamp = (fallback: number, min: number, max: number, keep?: Keep) => ({
    default: fallback,
    min,
    max,
    parse: (value: unknown) => (isFiniteNumber(value) ? Math.min(max, Math.max(min, value)) : INVALID),
    ...keep,
});

/** As `clamp`, then rounded to a whole number. */
const clampWhole = (fallback: number, min: number, max: number) => {
    const { parse, ...field } = clamp(fallback, min, max);
    return {
        ...field,
        parse: (value: unknown) => {
            const parsed = parse(value);
            return parsed === INVALID ? INVALID : Math.round(parsed);
        },
    };
};

/** A whole number inside `min`–`max`. Anything else is invalid. */
const whole = (fallback: number, min: number, max: number, keep?: Keep) => ({
    default: fallback,
    min,
    max,
    parse: (value: unknown) => (Number.isInteger(value) && inRange(value, min, max) ? value : INVALID),
    ...keep,
});

const oneOf = <T extends string | number>(values: readonly T[], fallback: T, keep?: Keep): Rule<T> => ({
    default: fallback,
    parse: (value) => ((values as readonly unknown[]).includes(value) ? (value as T) : INVALID),
    ...keep,
});

/** A normalizer that turns any input into a valid value. */
const always = <T>(fallback: T, normalize: (value: unknown) => T): Rule<T> => ({
    default: fallback,
    parse: normalize,
});

const guarded = <T>(fallback: T, isValid: (value: unknown) => value is T): Rule<T> => ({
    default: fallback,
    parse: (value) => (isValid(value) ? value : INVALID),
});

const derived = <T>(fallback: T): Derived<T> => ({ default: fallback, derived: true });

const finiteOrNull = (value: unknown): number | null => (isFiniteNumber(value) ? value : null);

/** A removed 250 ms option moves to 500 ms. */
const pollIntervalOf = (value: unknown): PollIntervalMs => (value === 250 || value === 500 ? 500 : 1000);

/** Retired `both` was one line through both charts. Keep lines on each chart. */
const eventMarkerStyleOf = (value: unknown): EventMarkerStyle =>
    value === 'point' ? 'callout' : value === 'line' || value === 'tempLine' || value === 'callout' ? value : 'line';

const hiddenReadingsOf = (value: unknown): string[] =>
    Array.isArray(value)
        ? [...new Set(value.filter((id): id is string => typeof id === 'string' && id.length > 0))]
        : [];

const ticks = (normalize: (value: unknown) => number[] | null): Rule<number[]> => ({
    default: [],
    parse: (value) => normalize(value) ?? INVALID,
    ...KEEP,
});

/** Matches `CHART_TOTAL_SECS` (780s). Presets stay in display order, default first. */
export const TIME_RANGE_MIN_DEFAULT = 13;
export const TIME_RANGE_PRESET_MIN = [13, 10, 15, 20, 30] as const;

const TIME_TICK_SEC = { min: 1, max: 3600 } as const;
const ALERT_MIN = { min: 1, max: 30 } as const;
const DOOR_CLOSE_SEC = { min: 0, max: 120 } as const;

// ── The settings ─────────────────────────────────────────────────────────────

/**
 * Every stored roast-screen setting. The type, the defaults and the load/edit rules all come from this list,
 * so a new setting is one entry here. Persistence lives in `settings.ts`.
 */
export const ROAST_SETTING_FIELDS = {
    batchTitleSource: oneOf<'profile' | 'bean'>(['bean', 'profile'], 'bean'),
    batchTitleNumbering: oneOf<BatchTitleNumbering>(['profile', 'total', 'both', 'none'], 'profile'),
    /** Word before the workspace-wide `#number`. Blank values normalize to `PR`. */
    totalBatchPrefix: always(DEFAULT_TOTAL_BATCH_PREFIX, normalizeTotalBatchPrefix),
    /** Word before the per-profile number. Blank values normalize to `#`. */
    profileBatchPrefix: always(DEFAULT_PROFILE_BATCH_PREFIX, normalizeProfileBatchPrefix),
    /** Word before the daily mark (`D17-3`). Blank values normalize to `D`. */
    dayBatchPrefix: always(DEFAULT_DAY_BATCH_PREFIX, normalizeDayBatchPrefix),
    /**
     * Which parts of the daily mark (`D17-3`) the saved title gets, next to the numbering above.
     * A stored `true` from the single on/off toggle keeps both parts.
     */
    batchTitleDaily: always<BatchTitleDaily>('none', normalizeBatchTitleDaily),
    pollIntervalMs: always<PollIntervalMs>(1000, pollIntervalOf),
    rorSpanSec: oneOf<RorSpanSec>([15, 30, 60], 30),
    /** Display smoothing strength, 0–100. 0 shows the sensor sample. */
    btSmoothing: clampWhole(0, 0, 100),
    etSmoothing: clampWhole(0, 0, 100),
    /** RoR EMA strength, 0–100. 0 feeds sensor samples into the RoR span. */
    rorSmoothing: clampWhole(0, 0, 100),
    etRorSmoothing: clampWhole(0, 0, 100),
    temperatureUnit: oneOf<TemperatureUnit>(['C', 'F'], 'C'),
    /** Stored chart scale: 100–200. Default 100 (slider 1%, actual 1×). */
    fontScalePct: whole(100, 100, 200),
    showET: flag(true),
    showTargetCurve: flag(true),
    /** Stored-profile channels. Independent of the live series toggles. */
    showProfileBt: flag(true),
    showProfileEt: flag(true),
    showProfileRor: flag(true),
    showProfileEtRor: flag(true),
    showProfileDrum: flag(true),
    showProfileHeat: flag(true),
    showProfileFan: flag(true),
    /** Current-time BT−target ° label on the temp chart */
    showTargetDeltaLabel: flag(false),
    /** Ask before discarding an unsaved roast from the summary modal (#317). */
    confirmDiscard: flag(true),
    showRoRChart: flag(true),
    showRoRET: flag(false),
    showControlChart: flag(true),
    logExpanded: flag(false),
    /** Side-panel display only; channels keep recording and plotting when hidden. */
    hiddenReadings: always<string[]>([], hiddenReadingsOf),
    /** Drum / Heat / Fan series on the control band */
    showControlDrum: flag(true),
    showControlHeat: flag(true),
    showControlFan: flag(true),
    /** Control band height as % of total chart height (12–40). */
    controlChartHeightPct: clamp(21, 12, 40),
    mergeControlChart: flag(false),
    /** Shared control Y-axis range (Drum RPM / Heat% / Fan%). The pair is kept at least 1 apart. */
    controlYMin: clamp(0, -50, 500),
    controlYMax: clamp(100, -50, 500),
    showPhaseBar: flag(true),
    /** FC Start–End vertical band on the temp chart */
    showFcBand: flag(true),
    bbpEnabled: flag(true),
    /** Minutes of BBP kept immediately before Charge, whole minutes 1–30. */
    bbpWindowMin: clampWhole(BBP_MAX_SECONDS / 60, 1, 30),
    /** When on, the live chart and History keep BBP to the left of Charge. Recording stays either way. */
    bbpJoinCharge: flag(false),
    eventMarkerStyle: always<EventMarkerStyle>('line', eventMarkerStyleOf),
    /** Which side-panel mark buttons are shown. Drop stays on. */
    eventButtons: always<RoastEventButtons>(DEFAULT_EVENT_BUTTONS, normalizeEventButtons),
    /**
     * Right-click gas, airflow, and drum during a roast.
     * Those numbers draw only on control channels the machine never reported, and are not sent to it.
     */
    recordVirtualControls: flag(true),
    /** Hand-entered gas, airflow, and drum. Numbers only; name, unit, and range are the operator's. */
    manualControls: always<ManualControlSetting[]>([...DEFAULT_MANUAL_CONTROLS], normalizeManualControls),
    /** Per-machine override. A missing id still uses `manualControls`. */
    manualControlsByMachine: always<Record<string, ManualControlSetting[]>>({}, normalizeManualControlsByMachine),
    /** Per-channel line color, width, and dash for live and reference curves. Invalid parts use the channel default. */
    curveStyles: always<CurveStyles>(DEFAULT_CURVE_STYLES, normalizeCurveStyles),
    /** Target profile stroke: the live channel color, or gray. Both draw at reference opacity. */
    targetCurveTone: oneOf(TARGET_CURVE_TONES, 'color'),
    /** Temperature-axis range. −100 is the lowest an imported axis may start. An inverted pair returns to the previous pair. */
    tempMinC: clamp(130, -100, 500, KEEP),
    tempMaxC: clamp(240, -100, 500, KEEP),
    /** Numeric label spacing in the displayed temperature unit. */
    tempLabelInterval: { ...derived(20), min: 1, max: 250000 },
    timeTickPresetSec: oneOf<number>([30, 60, 90, 120], 60, KEEP),
    tempTickMode: derived<'interval' | 'list'>('interval'),
    timeTickCustom: derived(false),
    tempTicksC: ticks(normalizeTemperatureTicks),
    timeTickIntervalSec: whole(60, TIME_TICK_SEC.min, TIME_TICK_SEC.max, KEEP),
    /** Null keeps the default subdivisions of the major time ticks. */
    timeMinorTickIntervalSec: {
        default: null as number | null,
        ...TIME_TICK_SEC,
        parse: (value: unknown) =>
            value === null || (Number.isInteger(value) && inRange(value, TIME_TICK_SEC.min, TIME_TICK_SEC.max))
                ? value
                : INVALID,
        ...KEEP,
    },
    /** Live chart time-axis floor, in minutes. The axis grows when the roast or profile is longer. */
    timeRangePresetMin: oneOf<number>(TIME_RANGE_PRESET_MIN, TIME_RANGE_MIN_DEFAULT, KEEP),
    timeRangeCustom: derived(false),
    timeRangeMin: whole(TIME_RANGE_MIN_DEFAULT, 1, 180, KEEP),
    /** Left temperature-axis grid spacing, stored as a °C delta; a whole step in the unit used to enter it. */
    horizontalGridInterval: { ...derived(5), max: 100 },
    horizontalGridPresetInterval: oneOf<number>([5, 10], 10, KEEP),
    horizontalGridMode: derived<'preset' | 'custom'>('preset'),
    rorTickMode: derived<'interval' | 'list'>('interval'),
    rorTicksC: ticks(normalizeRorTicks),
    /** Numeric label spacing, stored in °C/min independently of the horizontal grid. */
    rorLabelInterval: { ...derived(5), max: 10000 },
    /** An inverted pair returns to the previous pair. */
    rorYMin: clamp(-5, -100, 300, KEEP),
    rorYMax: clamp(20, -100, 300, KEEP),
    yellowTempC: clamp(150, 50, 300),
    /** Independent: auto-mark Yellow when BT crosses yellowTempC after TP. */
    autoYellowEnabled: flag(true),
    autoChargeEnabled: flag(true),
    autoChargeMode: oneOf<AutoChargeMode>(['standard', 'sensitive'], 'standard'),
    autoDropEnabled: flag(true),
    autoDropMode: oneOf<AutoDropMode>(['standard', 'sensitive'], 'standard'),
    /** When on, Charge starts Replay and Drop stops it. The next Charge starts it again. */
    replayOnCharge: flag(false),
    /**
     * W60A and virtual discharge assist: stirrer and cooler just under the discharge BT.
     */
    dischargeAssistEnabled: flag(true),
    /** °C under the discharge BT where the stirrer and cooler start. 0–10, step 0.5. */
    dischargeAssistLeadC: clamp(1, 0, 10),
    /**
     * Close the discharge door after an acknowledged open. Off keeps the close seconds stored.
     * Before the split one switch ran both, so an old "off" on the assist keeps the close off too.
     */
    dischargeCloseEnabled: derived(true),
    /** Seconds after an acknowledged discharge open. Integer 0–120. */
    dischargeAssistCloseSec: clampWhole(10, DOOR_CLOSE_SEC.min, DOOR_CLOSE_SEC.max),
    /** Close the hopper (fill) door after an acknowledged open. Off keeps the close seconds stored. */
    fillCloseEnabled: flag(true),
    /** Seconds after an acknowledged hopper open. Integer 0–120. */
    fillCloseSec: clampWhole(10, DOOR_CLOSE_SEC.min, DOOR_CLOSE_SEC.max),
    /** Door card: open the hopper at the Charge target BT during the Charge wait. Off by default. */
    autoFillOpen: flag(false),
    /** Door card: open the discharge door at the Drop target BT while roasting. Off by default. */
    autoDischargeOpen: flag(false),
    /** Between batches: set one fixed heat on BT's second fall after Drop. Off by default. */
    reheatEnabled: flag(false),
    /** Heat for that reheat, in the machine's heater unit. null = unset, never runs. */
    reheatHeater: always<number | null>(null, finiteOrNull),
    /** Reheat BT (°C) for the `absolute` mode. null = unset, never runs between batches. */
    reheatTargetBtC: always<number | null>(null, finiteOrNull),
    /** Where the reheat BT comes from: the typed BT, or the hopper card's Charge target minus an offset. */
    reheatTargetMode: oneOf(['absolute', 'charge'] as const, 'absolute'),
    /** °C under the Charge target, for the `charge` mode. null = unset. */
    reheatChargeOffsetC: always<number | null>(null, finiteOrNull),
    /**
     * Minutes after Charge before auto Drop may fire (Artisan autoDROP default: 7).
     * The detector fires only once elapsed exceeds this value (`elapsed > minutes * 60`).
     * Positive minutes are pulled into 1–30. Zero, negative and non-numeric edits keep the previous value.
     */
    autoDropStartMin: {
        default: 7,
        min: 1,
        max: 30,
        parse: (value: unknown) => (isFiniteNumber(value) && value > 0 ? Math.min(30, Math.max(1, value)) : INVALID),
        ...KEEP,
    },
    /** Live threshold alarms (RoR crash / BT ceiling). */
    alertsEnabled: flag(true),
    alertSoundEnabled: flag(true),
    /** TP sound only; also requires alarms and alarm sound to be enabled. */
    alertTpEnabled: flag(true),
    /** Banner + sound when BT reaches the reference Charge temperature before Charge. */
    alertChargeTempEnabled: flag(true),
    /** Which synthesized alarm plays. See lib/alertSound.ts. */
    alertSoundKind: guarded<AlertSoundKind>('pulse', (value): value is AlertSoundKind => isAlertSoundKind(value)),
    alertRorCrashCPerMin: clamp(0, -20, 20),
    alertBtMaxC: clamp(250, 100, 400),
    /** Minutes after Charge. Off by default. */
    alertAfterChargeEnabled: flag(false),
    alertAfterChargeMin: clamp(5, ALERT_MIN.min, ALERT_MIN.max),
    /** Minutes before reference FC Start. Off by default; no-op without a target profile. */
    alertBeforeFcEnabled: flag(false),
    alertBeforeFcMin: clamp(1, ALERT_MIN.min, ALERT_MIN.max),
    /** Minutes before reference Drop. Off by default; no-op without a target profile. */
    alertBeforeDropEnabled: flag(false),
    alertBeforeDropMin: clamp(1, ALERT_MIN.min, ALERT_MIN.max),
    /** Minutes after session Drop. Off by default. Timer runs until End roast. */
    alertAfterDropEnabled: flag(false),
    alertAfterDropMin: clamp(5, ALERT_MIN.min, ALERT_MIN.max),
    pidDropBehavior: oneOf<PidDropBehavior>(['hold', 'zero'], 'hold'),
} satisfies Record<string, Rule<unknown> | Derived<unknown>>;

type Fields = typeof ROAST_SETTING_FIELDS;
/** Axis ranges whose min and max are checked together. */
type PairKey = 'controlYMin' | 'controlYMax' | 'rorYMin' | 'rorYMax' | 'tempMinC' | 'tempMaxC';
type DerivedKey = { [K in keyof Fields]: Fields[K] extends Derived<unknown> ? K : never }[keyof Fields];

/** Stored roast-screen settings. */
export type RoastSettings = { [K in keyof Fields]: Fields[K]['default'] };

export const DEFAULT_ROAST_SETTINGS = Object.fromEntries(
    Object.entries(ROAST_SETTING_FIELDS).map(([key, field]) => [key, field.default]),
) as RoastSettings;

// ── Loading and editing ──────────────────────────────────────────────────────

/** Keys older versions stored. Read once for the conversion below and never written back. */
const RETIRED_KEYS = [
    'autoChargeDropC',
    'autoDropDropC',
    'autoChargeConfirmC',
    'autoDropConfirmC',
    'bbpWindowMinutes',
    'dischargeAssistLeadSec',
    'rorGridInterval',
    'rorGridPresetInterval',
    'rorAxisMode',
    'tempGridInterval',
    'tempGridPresetInterval',
    'tempLabelEvery',
    'tempLabelPresetEvery',
    'tempLabelCustom',
    'tempAxisMode',
    'rorLabelEvery',
    'rorLabelPresetEvery',
    'rorLabelCustom',
] as const;

type RetiredSettings = Partial<Record<(typeof RETIRED_KEYS)[number], unknown>>;
/** Values as stored or patched, before any rule has run. */
type Stored = Partial<Record<keyof RoastSettings, unknown>>;

const boolOr = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);

const stepOr = (value: unknown, max: number, fallback: number): number => (inRange(value, 1, max) ? value : fallback);

const presetOr = (value: unknown, allowed: readonly number[], fallback: number): number =>
    typeof value === 'number' && allowed.includes(value) ? value : fallback;

/** Preserve whole steps entered in either unit across display changes and reloads. */
const normalizeDeltaInterval = (value: unknown, unit: TemperatureUnit, fallback: number, maxC: number): number => {
    const source = isFiniteNumber(value) ? value : fallback;
    const fahrenheit = toDisplayTempDelta(source, 'F');
    if (
        source > 0 &&
        source <= maxC &&
        (Number.isInteger(source) || (Math.abs(fahrenheit - Math.round(fahrenheit)) < 1e-9 && fahrenheit >= 1))
    )
        return source;
    const display = toDisplayTempDelta(source, unit);
    const maxDisplay = Math.round(toDisplayTempDelta(maxC, unit));
    const rounded = Number.isFinite(display) ? Math.round(display) : 1;
    return fromDisplayTempDelta(Math.min(maxDisplay, Math.max(1, rounded)), unit);
};

/** Each field's own rule. A missing key counts as its default, so only a present, invalid value falls back. */
const ownRules = (merged: Stored, previous: RoastSettings | undefined) => {
    const fields: Record<string, Rule<unknown> | Derived<unknown>> = ROAST_SETTING_FIELDS;
    const settled: Record<string, unknown> = {};
    for (const [key, field] of Object.entries(fields)) {
        if ('derived' in field) continue;
        const parsed = field.parse((merged as Record<string, unknown>)[key]);
        settled[key] =
            parsed !== INVALID
                ? parsed
                : ((field.keepPrevious ? (previous as Record<string, unknown> | undefined)?.[key] : undefined) ??
                  field.default);
    }
    return settled as Omit<RoastSettings, DerivedKey>;
};

/**
 * Rules that read another field, the previous settings, or a retired key:
 * axis pairs, the spacing that depends on the temperature unit, and the conversion of old axis settings.
 */
const crossFieldRules = (
    old: RetiredSettings,
    rest: Stored,
    merged: Stored,
    own: Omit<RoastSettings, DerivedKey>,
    previous: RoastSettings | undefined,
): Pick<RoastSettings, DerivedKey | PairKey> => {
    const defaults = DEFAULT_ROAST_SETTINGS;
    const unit = own.temperatureUnit;

    let { controlYMin, controlYMax, rorYMin, rorYMax, tempMinC, tempMaxC } = own;
    if (controlYMax <= controlYMin) {
        controlYMax = Math.min(ROAST_SETTING_FIELDS.controlYMax.max, controlYMin + 1);
        controlYMin = Math.max(ROAST_SETTING_FIELDS.controlYMin.min, controlYMax - 1);
    }
    if (rorYMax <= rorYMin) {
        rorYMin = previous?.rorYMin ?? defaults.rorYMin;
        rorYMax = previous?.rorYMax ?? defaults.rorYMax;
    }
    if (tempMaxC <= tempMinC) {
        tempMinC = previous?.tempMinC ?? defaults.tempMinC;
        tempMaxC = previous?.tempMaxC ?? defaults.tempMaxC;
    }

    const horizontalGridInterval = normalizeDeltaInterval(
        merged.horizontalGridInterval,
        unit,
        previous?.horizontalGridInterval ?? defaults.horizontalGridInterval,
        ROAST_SETTING_FIELDS.horizontalGridInterval.max,
    );
    const storedGridMode = rest.horizontalGridMode;
    const horizontalGridMode =
        storedGridMode === 'preset' || storedGridMode === 'custom'
            ? storedGridMode
            : (previous?.horizontalGridMode ??
              (old.rorAxisMode === 'list' || (old.rorAxisMode !== 'preset' && merged.horizontalGridInterval !== 5)
                  ? 'custom'
                  : 'preset'));

    // Old axis settings stored a grid spacing and "label every Nth line". The label interval is their product.
    const tempCustom = old.tempAxisMode === 'list' || (old.tempAxisMode == null && own.tempTicksC.length > 0);
    const tempSpacing = tempCustom
        ? stepOr(old.tempGridInterval, 500, 10)
        : presetOr(old.tempGridPresetInterval, [10, 15, 20, 30], 10);
    const tempEvery = boolOr(old.tempLabelCustom, old.tempLabelEvery != null && old.tempLabelEvery !== 5)
        ? stepOr(Number.isInteger(old.tempLabelEvery) ? old.tempLabelEvery : undefined, 500, 5)
        : presetOr(old.tempLabelPresetEvery, [1, 2, 3, 5], 5);
    const rorEvery =
        old.rorLabelCustom === true
            ? stepOr(Number.isInteger(old.rorLabelEvery) ? old.rorLabelEvery : undefined, 100, 1)
            : presetOr(old.rorLabelPresetEvery, [1, 2, 5], 1);
    const hasOldTempSpacing = [
        old.tempAxisMode,
        old.tempGridInterval,
        old.tempGridPresetInterval,
        old.tempLabelEvery,
        old.tempLabelPresetEvery,
        old.tempLabelCustom,
    ].some((value) => value != null);
    const hasOldRorSpacing = [
        old.rorGridInterval,
        old.rorGridPresetInterval,
        old.rorAxisMode,
        old.rorLabelEvery,
        old.rorLabelPresetEvery,
        old.rorLabelCustom,
        rest.horizontalGridInterval,
        rest.horizontalGridPresetInterval,
        rest.horizontalGridMode,
    ].some((value) => value != null);
    const rorSpacing = horizontalGridMode === 'custom' ? horizontalGridInterval : own.horizontalGridPresetInterval;

    const storedTempTickMode = rest.tempTickMode;
    const storedRorTickMode = rest.rorTickMode;
    return {
        controlYMin,
        controlYMax,
        rorYMin,
        rorYMax,
        tempMinC,
        tempMaxC,
        horizontalGridInterval,
        horizontalGridMode,
        tempLabelInterval: stepOr(
            rest.tempLabelInterval,
            ROAST_SETTING_FIELDS.tempLabelInterval.max,
            previous?.tempLabelInterval ?? (hasOldTempSpacing ? tempSpacing * tempEvery : defaults.tempLabelInterval),
        ),
        tempTickMode:
            storedTempTickMode === 'interval' || storedTempTickMode === 'list'
                ? old.tempAxisMode === 'preset' && rest.tempLabelInterval == null
                    ? 'interval'
                    : storedTempTickMode
                : (previous?.tempTickMode ?? (own.tempTicksC.length ? 'list' : 'interval')),
        timeTickCustom: boolOr(rest.timeTickCustom, previous?.timeTickCustom ?? merged.timeTickIntervalSec !== 60),
        timeRangeCustom: boolOr(rest.timeRangeCustom, previous?.timeRangeCustom ?? defaults.timeRangeCustom),
        rorTickMode:
            storedRorTickMode === 'interval' || storedRorTickMode === 'list'
                ? old.rorAxisMode === 'preset' && rest.horizontalGridMode == null
                    ? 'interval'
                    : storedRorTickMode
                : (previous?.rorTickMode ?? defaults.rorTickMode),
        rorLabelInterval: normalizeDeltaInterval(
            rest.rorLabelInterval,
            unit,
            previous?.rorLabelInterval ?? (hasOldRorSpacing ? rorSpacing * rorEvery : defaults.rorLabelInterval),
            ROAST_SETTING_FIELDS.rorLabelInterval.max,
        ),
        dischargeCloseEnabled: boolOr(
            rest.dischargeCloseEnabled,
            boolOr(rest.dischargeAssistEnabled, defaults.dischargeCloseEnabled),
        ),
    };
};

/**
 * Turns stored or patched settings into valid ones. Pass `previous` for an edit:
 * fields marked to keep their value fall back to it, the rest fall back to the default.
 * Keys this version does not know are kept, so settings written by a newer version survive.
 */
export const normalizeRoastSettings = (
    raw: (Partial<RoastSettings> & RetiredSettings) | null | undefined,
    previous?: RoastSettings,
): RoastSettings => {
    const rest: Stored & RetiredSettings = { ...raw };
    const old: RetiredSettings = {};
    for (const key of RETIRED_KEYS) {
        old[key] = rest[key];
        delete rest[key];
    }
    const merged: Stored = {
        ...DEFAULT_ROAST_SETTINGS,
        ...rest,
        horizontalGridInterval:
            rest.horizontalGridInterval ?? old.rorGridInterval ?? DEFAULT_ROAST_SETTINGS.horizontalGridInterval,
        horizontalGridPresetInterval:
            rest.horizontalGridPresetInterval ??
            old.rorGridPresetInterval ??
            DEFAULT_ROAST_SETTINGS.horizontalGridPresetInterval,
    };
    const own = ownRules(merged, previous);
    return { ...merged, ...own, ...crossFieldRules(old, rest, merged, own, previous) };
};
