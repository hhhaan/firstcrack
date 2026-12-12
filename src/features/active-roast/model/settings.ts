import { logger } from '@shared/lib/logger';
import { DEFAULT_TOTAL_BATCH_PREFIX, normalizeTotalBatchPrefix } from '@shared/lib/sessionRoastTitle';
import { settingsGet, settingsSet } from '@shared/lib/settings-store';
import type { ArtisanSettingsSnapshot } from '@shared/types/artisan';
import type { CropsterSettingsSnapshot } from '@shared/types/cropster';
import type { FirescopeSettingsSnapshot } from '@shared/types/firescope';
import { useSyncExternalStore } from 'react';
import { isAlertSoundKind } from '../lib/alertSound';
import { mapArtisanGraphSettings } from '../lib/artisan-settings';
import { BBP_WINDOW_MIN_DEFAULT, BBP_WINDOW_MIN_MAX, BBP_WINDOW_MIN_MIN } from '../lib/bbp-types';
import { mapCropsterGraphSettings } from '../lib/cropster-settings';
import {
    type CurveChannel,
    type CurveChannelStyle,
    DEFAULT_CURVE_STYLES,
    isTargetCurveTone,
    normalizeCurveStyles,
} from '../lib/curve-style';
import { DEFAULT_EVENT_BUTTONS, normalizeEventButtons } from '../lib/event-buttons';
import { mapFirescopeGraphSettings } from '../lib/firescope-settings';
import {
    DEFAULT_MANUAL_CONTROLS,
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
import type {
    EventMarkerStyle,
    FontScalePct,
    PidDropBehavior,
    PollIntervalMs,
    RoastSettings,
    RorSpanSec,
} from './roast-settings';

export type {
    EventMarkerStyle,
    FontScalePct,
    PidDropBehavior,
    PollIntervalMs,
    RoastSettings,
    RorSpanSec,
    TemperatureUnit,
};

const LEGACY_STORAGE_KEY = 'fc_roast_settings';
const STORE_KEY = 'roast.settings';

/** 0 shows the raw sample, 50 keeps α 0.16, and 100 is the slowest α 0.08. */
export const btSmoothingToAlpha = (strength: number): number =>
    strength <= 50 ? 0.16 ** (strength / 50) : 0.16 * 2 ** ((50 - strength) / 50);

export const FONT_SCALE_MIN = 100;
export const FONT_SCALE_MAX = 200;
/** Settings slider. 1 is the stored minimum, 100 is the stored maximum. */
export const FONT_SLIDER_MIN = 1;
export const FONT_SLIDER_MAX = 100;

const isFontScalePct = (value: unknown): value is FontScalePct =>
    typeof value === 'number' && Number.isInteger(value) && value >= FONT_SCALE_MIN && value <= FONT_SCALE_MAX;

export const fontScaleToSlider = (fontScalePct: number): number =>
    Math.round(
        ((fontScalePct - FONT_SCALE_MIN) * (FONT_SLIDER_MAX - FONT_SLIDER_MIN)) / (FONT_SCALE_MAX - FONT_SCALE_MIN),
    ) + FONT_SLIDER_MIN;

export const sliderToFontScale = (slider: number): FontScalePct =>
    FONT_SCALE_MIN +
    Math.round(((slider - FONT_SLIDER_MIN) * (FONT_SCALE_MAX - FONT_SCALE_MIN)) / (FONT_SLIDER_MAX - FONT_SLIDER_MIN));

/** Matches `CHART_TOTAL_SECS` (780s). Presets stay in display order, default first. */
export const TIME_RANGE_MIN_DEFAULT = 13;
export const TIME_RANGE_PRESET_MIN = [13, 10, 15, 20, 30] as const;
const TIME_RANGE_MIN_MAX = 180;

export const chartSpanSec = (
    settings: Pick<RoastSettings, 'timeRangeCustom' | 'timeRangeMin' | 'timeRangePresetMin'>,
): number => (settings.timeRangeCustom ? settings.timeRangeMin : settings.timeRangePresetMin) * 60;

/** Artisan autoDROP default: Charge 후 7분 초과. */
export const AUTO_DROP_START_MIN_DEFAULT = 7;
/**
 * Same ceiling as the other minute NumberInputs on RoastSettingsTab (time alarms).
 * Those inputs have no step; values are clamped into [1, 30].
 */
export const AUTO_DROP_START_MIN_MAX = 30;
export const DISCHARGE_ASSIST_SEC_MAX = 120;
export const DISCHARGE_ASSIST_LEAD_C_MAX = 10;
const AUTO_DROP_START_MIN_MIN = 1;

const isPidDropBehavior = (v: unknown): v is PidDropBehavior => v === 'hold' || v === 'zero';

const DEFAULT_SETTINGS: RoastSettings = {
    batchTitleSource: 'bean',
    batchTitleNumbering: 'profile',
    totalBatchPrefix: DEFAULT_TOTAL_BATCH_PREFIX,
    batchTitleDaily: false,
    pollIntervalMs: 1000,
    rorSpanSec: 30,
    btSmoothing: 0,
    etSmoothing: 0,
    rorSmoothing: 0,
    etRorSmoothing: 0,
    temperatureUnit: 'C',
    fontScalePct: FONT_SCALE_MIN,
    showET: true,
    showTargetCurve: true,
    showProfileBt: true,
    showProfileEt: true,
    showProfileRor: true,
    showProfileEtRor: true,
    showProfileDrum: true,
    showProfileHeat: true,
    showProfileFan: true,
    showTargetDeltaLabel: false,
    confirmDiscard: true,
    showRoRChart: true,
    showRoRET: false,
    showControlChart: true,
    logExpanded: false,
    hiddenReadings: [],
    showControlDrum: true,
    showControlHeat: true,
    showControlFan: true,
    controlChartHeightPct: 21,
    mergeControlChart: false,
    controlYMin: 0,
    controlYMax: 100,
    showPhaseBar: true,
    showFcBand: true,
    bbpEnabled: true,
    bbpWindowMin: BBP_WINDOW_MIN_DEFAULT,
    bbpJoinCharge: false,
    eventMarkerStyle: 'line',
    eventButtons: DEFAULT_EVENT_BUTTONS,
    recordVirtualControls: true,
    manualControls: [...DEFAULT_MANUAL_CONTROLS],
    manualControlsByMachine: {},
    curveStyles: DEFAULT_CURVE_STYLES,
    targetCurveTone: 'color',
    tempMinC: 130,
    tempMaxC: 240,
    tempLabelInterval: 20,
    timeTickPresetSec: 60,
    tempTickMode: 'interval',
    timeTickCustom: false,
    tempTicksC: [],
    timeTickIntervalSec: 60,
    timeMinorTickIntervalSec: null,
    timeRangePresetMin: TIME_RANGE_MIN_DEFAULT,
    timeRangeCustom: false,
    timeRangeMin: TIME_RANGE_MIN_DEFAULT,
    horizontalGridInterval: 5,
    horizontalGridPresetInterval: 10,
    horizontalGridMode: 'preset',
    rorTickMode: 'interval',
    rorTicksC: [],
    rorLabelInterval: 5,
    rorYMin: -5,
    rorYMax: 20,
    yellowTempC: 150,
    autoYellowEnabled: true,
    autoChargeEnabled: true,
    autoChargeMode: 'standard',
    autoDropEnabled: true,
    autoDropMode: 'standard',
    replayOnCharge: false,
    dischargeAssistEnabled: true,
    dischargeAssistLeadC: 1,
    dischargeCloseEnabled: true,
    dischargeAssistCloseSec: 10,
    fillCloseEnabled: true,
    fillCloseSec: 10,
    autoFillOpen: false,
    autoDischargeOpen: false,
    reheatEnabled: false,
    reheatHeater: null,
    reheatTargetBtC: null,
    autoDropStartMin: AUTO_DROP_START_MIN_DEFAULT,
    preChargeDisplaySec: 60,
    alertsEnabled: true,
    alertSoundEnabled: true,
    alertTpEnabled: true,
    alertChargeTempEnabled: true,
    alertSoundKind: 'pulse',
    alertRorCrashCPerMin: 0,
    alertBtMaxC: 250,
    alertAfterChargeEnabled: false,
    alertAfterChargeMin: 5,
    alertBeforeFcEnabled: false,
    alertBeforeFcMin: 1,
    alertBeforeDropEnabled: false,
    alertBeforeDropMin: 1,
    alertAfterDropEnabled: false,
    alertAfterDropMin: 5,
    pidDropBehavior: 'hold',
};

const clampNum = (value: unknown, min: number, max: number, fallback: number) => {
    const n = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
    return Math.min(max, Math.max(min, n));
};

/** Preserve whole steps entered in either unit across display changes and reloads. */
const normalizeDeltaInterval = (value: unknown, unit: TemperatureUnit, fallback: number, maxC: number): number => {
    const source = typeof value === 'number' && Number.isFinite(value) ? value : fallback;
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

const asBool = (value: unknown, fallback: boolean) => (typeof value === 'boolean' ? value : fallback);

const coerceDischargeAssistSec = (value: unknown, fallback: number): number => {
    if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
    return Math.min(DISCHARGE_ASSIST_SEC_MAX, Math.max(0, Math.round(value)));
};

const pickPreset = (value: unknown, allowed: readonly number[], fallback: number): number =>
    typeof value === 'number' && allowed.includes(value) ? value : fallback;

const isPollIntervalMs = (value: unknown): value is PollIntervalMs => value === 500 || value === 1000;

/** Positive finite minutes only. 0 / negative / NaN / Infinity / non-numeric restore `previous` (or 7). */
const coerceAutoDropStartMin = (value: unknown, previous: number): number => {
    const fallback =
        typeof previous === 'number' &&
        Number.isFinite(previous) &&
        previous >= AUTO_DROP_START_MIN_MIN &&
        previous <= AUTO_DROP_START_MIN_MAX
            ? previous
            : AUTO_DROP_START_MIN_DEFAULT;
    if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return fallback;
    return Math.min(AUTO_DROP_START_MIN_MAX, Math.max(AUTO_DROP_START_MIN_MIN, value));
};

/** Retired `both` was one line through both charts. Keep lines on each chart. */
const eventMarkerStyleOf = (value: unknown): EventMarkerStyle =>
    value === 'point' ? 'callout' : value === 'line' || value === 'tempLine' || value === 'callout' ? value : 'line';

const migratePollIntervalMs = (ms: unknown): PollIntervalMs => {
    if (ms === 250) return 500;
    return isPollIntervalMs(ms) ? ms : DEFAULT_SETTINGS.pollIntervalMs;
};

/**
 * 500ms polling is Pro-gated (FEATURE.fastPolling). Applied at read time, never persisted:
 * the profile RQ plan is empty until it resolves, so a persisted coercion (the 250→500
 * migration pattern) would clobber a Pro user's stored 500ms on every launch. Read-time
 * coercion also restores 500ms if the user re-upgrades.
 */
export const coercePollIntervalForPlan = (ms: PollIntervalMs, canFastPoll: boolean): PollIntervalMs =>
    ms === 500 && !canFastPoll ? 1000 : ms;

type LegacyRoastSettings = {
    autoChargeDropC?: unknown;
    autoDropDropC?: unknown;
    autoChargeConfirmC?: unknown;
    autoDropConfirmC?: unknown;
    bbpWindowMinutes?: unknown;
    dischargeAssistLeadSec?: unknown;
    rorGridInterval?: unknown;
    rorGridPresetInterval?: unknown;
    rorAxisMode?: unknown;
    tempGridInterval?: unknown;
    tempGridPresetInterval?: unknown;
    tempLabelEvery?: unknown;
    tempLabelPresetEvery?: unknown;
    tempLabelCustom?: unknown;
    tempAxisMode?: unknown;
    rorLabelEvery?: unknown;
    rorLabelPresetEvery?: unknown;
    rorLabelCustom?: unknown;
};

const intervalOf = (value: unknown, max: number, fallback: number): number =>
    typeof value === 'number' && Number.isFinite(value) && value >= 1 && value <= max ? value : fallback;

export const normalizeRoastSettings = (
    raw: (Partial<RoastSettings> & LegacyRoastSettings) | null | undefined,
    previous?: RoastSettings,
): RoastSettings => {
    const {
        autoChargeDropC: _legacyChargeC,
        autoDropDropC: _legacyDropC,
        autoChargeConfirmC: _legacyChargeConfirm,
        autoDropConfirmC: _legacyDropConfirm,
        bbpWindowMinutes: _legacyBbpWindow,
        dischargeAssistLeadSec: _legacyDischargeLead,
        rorGridInterval: legacyGridInterval,
        rorGridPresetInterval: legacyGridPresetInterval,
        rorAxisMode: legacyRorAxisMode,
        tempGridInterval: legacyTempGridInterval,
        tempGridPresetInterval: legacyTempGridPresetInterval,
        tempLabelEvery: legacyTempLabelEvery,
        tempLabelPresetEvery: legacyTempLabelPresetEvery,
        tempLabelCustom: legacyTempLabelCustom,
        tempAxisMode: legacyTempAxisMode,
        rorLabelEvery: legacyRorLabelEvery,
        rorLabelPresetEvery: legacyRorLabelPresetEvery,
        rorLabelCustom: legacyRorLabelCustom,
        ...rest
    } = raw ?? {};
    const merged = {
        ...DEFAULT_SETTINGS,
        ...rest,
        horizontalGridInterval:
            rest.horizontalGridInterval ?? legacyGridInterval ?? DEFAULT_SETTINGS.horizontalGridInterval,
        horizontalGridPresetInterval:
            rest.horizontalGridPresetInterval ??
            legacyGridPresetInterval ??
            DEFAULT_SETTINGS.horizontalGridPresetInterval,
    };
    let controlYMin = clampNum(merged.controlYMin, -50, 500, DEFAULT_SETTINGS.controlYMin);
    let controlYMax = clampNum(merged.controlYMax, -50, 500, DEFAULT_SETTINGS.controlYMax);
    if (controlYMax <= controlYMin) {
        controlYMax = Math.min(500, controlYMin + 1);
        controlYMin = Math.max(-50, controlYMax - 1);
    }

    let rorYMin = clampNum(merged.rorYMin, -100, 300, previous?.rorYMin ?? DEFAULT_SETTINGS.rorYMin);
    let rorYMax = clampNum(merged.rorYMax, -100, 300, previous?.rorYMax ?? DEFAULT_SETTINGS.rorYMax);
    if (rorYMax <= rorYMin) {
        rorYMin = previous?.rorYMin ?? DEFAULT_SETTINGS.rorYMin;
        rorYMax = previous?.rorYMax ?? DEFAULT_SETTINGS.rorYMax;
    }
    const yellowTempC = clampNum(merged.yellowTempC, 50, 300, DEFAULT_SETTINGS.yellowTempC);
    const autoYellowEnabled = asBool(merged.autoYellowEnabled, DEFAULT_SETTINGS.autoYellowEnabled);
    const tempTicksC =
        normalizeTemperatureTicks(merged.tempTicksC) ?? previous?.tempTicksC ?? DEFAULT_SETTINGS.tempTicksC;

    const horizontalGridInterval = normalizeDeltaInterval(
        merged.horizontalGridInterval,
        merged.temperatureUnit,
        previous?.horizontalGridInterval ?? 5,
        100,
    );
    const horizontalGridPresetInterval = pickPreset(
        merged.horizontalGridPresetInterval,
        [5, 10],
        previous?.horizontalGridPresetInterval ?? DEFAULT_SETTINGS.horizontalGridPresetInterval,
    );
    const horizontalGridMode =
        rest.horizontalGridMode === 'preset' || rest.horizontalGridMode === 'custom'
            ? rest.horizontalGridMode
            : (previous?.horizontalGridMode ??
              (legacyRorAxisMode === 'list' || (legacyRorAxisMode !== 'preset' && merged.horizontalGridInterval !== 5)
                  ? 'custom'
                  : 'preset'));
    const tempCustom = legacyTempAxisMode === 'list' || (legacyTempAxisMode == null && tempTicksC.length > 0);
    const tempSpacing = tempCustom
        ? intervalOf(legacyTempGridInterval, 500, 10)
        : pickPreset(legacyTempGridPresetInterval, [10, 15, 20, 30], 10);
    const tempEvery = asBool(legacyTempLabelCustom, legacyTempLabelEvery != null && legacyTempLabelEvery !== 5)
        ? intervalOf(Number.isInteger(legacyTempLabelEvery) ? legacyTempLabelEvery : undefined, 500, 5)
        : pickPreset(legacyTempLabelPresetEvery, [1, 2, 3, 5], 5);
    const rorEvery =
        legacyRorLabelCustom === true
            ? intervalOf(Number.isInteger(legacyRorLabelEvery) ? legacyRorLabelEvery : undefined, 100, 1)
            : pickPreset(legacyRorLabelPresetEvery, [1, 2, 5], 1);
    const hasLegacyTempSpacing = [
        legacyTempAxisMode,
        legacyTempGridInterval,
        legacyTempGridPresetInterval,
        legacyTempLabelEvery,
        legacyTempLabelPresetEvery,
        legacyTempLabelCustom,
    ].some((value) => value != null);
    const hasLegacyRorSpacing = [
        legacyGridInterval,
        legacyGridPresetInterval,
        legacyRorAxisMode,
        legacyRorLabelEvery,
        legacyRorLabelPresetEvery,
        legacyRorLabelCustom,
        rest.horizontalGridInterval,
        rest.horizontalGridPresetInterval,
        rest.horizontalGridMode,
    ].some((value) => value != null);
    const rorSpacing = horizontalGridMode === 'custom' ? horizontalGridInterval : horizontalGridPresetInterval;
    return {
        ...merged,
        timeTickPresetSec: pickPreset(merged.timeTickPresetSec, [30, 60, 90, 120], previous?.timeTickPresetSec ?? 60),
        tempLabelInterval: intervalOf(
            rest.tempLabelInterval,
            250000,
            previous?.tempLabelInterval ??
                (hasLegacyTempSpacing ? tempSpacing * tempEvery : DEFAULT_SETTINGS.tempLabelInterval),
        ),
        tempTicksC,
        tempTickMode:
            rest.tempTickMode === 'interval' || rest.tempTickMode === 'list'
                ? legacyTempAxisMode === 'preset' && rest.tempLabelInterval == null
                    ? 'interval'
                    : rest.tempTickMode
                : (previous?.tempTickMode ?? (tempTicksC.length ? 'list' : 'interval')),
        timeTickCustom: asBool(rest.timeTickCustom, previous?.timeTickCustom ?? merged.timeTickIntervalSec !== 60),
        timeTickIntervalSec:
            Number.isInteger(merged.timeTickIntervalSec) &&
            merged.timeTickIntervalSec >= 1 &&
            merged.timeTickIntervalSec <= 3600
                ? merged.timeTickIntervalSec
                : (previous?.timeTickIntervalSec ?? DEFAULT_SETTINGS.timeTickIntervalSec),
        timeMinorTickIntervalSec:
            merged.timeMinorTickIntervalSec === null ||
            (typeof merged.timeMinorTickIntervalSec === 'number' &&
                Number.isInteger(merged.timeMinorTickIntervalSec) &&
                merged.timeMinorTickIntervalSec >= 1 &&
                merged.timeMinorTickIntervalSec <= 3600)
                ? merged.timeMinorTickIntervalSec
                : (previous?.timeMinorTickIntervalSec ?? DEFAULT_SETTINGS.timeMinorTickIntervalSec),
        timeRangePresetMin: pickPreset(
            merged.timeRangePresetMin,
            TIME_RANGE_PRESET_MIN,
            previous?.timeRangePresetMin ?? TIME_RANGE_MIN_DEFAULT,
        ),
        timeRangeCustom: asBool(rest.timeRangeCustom, previous?.timeRangeCustom ?? false),
        timeRangeMin:
            Number.isInteger(merged.timeRangeMin) &&
            merged.timeRangeMin >= 1 &&
            merged.timeRangeMin <= TIME_RANGE_MIN_MAX
                ? merged.timeRangeMin
                : (previous?.timeRangeMin ?? TIME_RANGE_MIN_DEFAULT),
        pollIntervalMs: migratePollIntervalMs(merged.pollIntervalMs),
        btSmoothing: Math.round(clampNum(merged.btSmoothing, 0, 100, DEFAULT_SETTINGS.btSmoothing)),
        etSmoothing: Math.round(clampNum(merged.etSmoothing, 0, 100, DEFAULT_SETTINGS.etSmoothing)),
        rorSmoothing: Math.round(clampNum(merged.rorSmoothing, 0, 100, DEFAULT_SETTINGS.rorSmoothing)),
        etRorSmoothing: Math.round(clampNum(merged.etRorSmoothing, 0, 100, DEFAULT_SETTINGS.etRorSmoothing)),
        fontScalePct: isFontScalePct(merged.fontScalePct) ? merged.fontScalePct : DEFAULT_SETTINGS.fontScalePct,
        eventMarkerStyle: eventMarkerStyleOf(merged.eventMarkerStyle),
        eventButtons: normalizeEventButtons(merged.eventButtons),
        recordVirtualControls: asBool(merged.recordVirtualControls, DEFAULT_SETTINGS.recordVirtualControls),
        manualControls: normalizeManualControls(merged.manualControls),
        manualControlsByMachine: normalizeManualControlsByMachine(merged.manualControlsByMachine),
        logExpanded: asBool(merged.logExpanded, DEFAULT_SETTINGS.logExpanded),
        hiddenReadings: Array.isArray(merged.hiddenReadings)
            ? [...new Set(merged.hiddenReadings.filter((id): id is string => typeof id === 'string' && id.length > 0))]
            : [],
        batchTitleSource: merged.batchTitleSource === 'profile' ? 'profile' : 'bean',
        batchTitleNumbering:
            merged.batchTitleNumbering === 'total' ||
            merged.batchTitleNumbering === 'both' ||
            merged.batchTitleNumbering === 'none'
                ? merged.batchTitleNumbering
                : 'profile',
        totalBatchPrefix: normalizeTotalBatchPrefix(merged.totalBatchPrefix),
        batchTitleDaily: asBool(merged.batchTitleDaily, DEFAULT_SETTINGS.batchTitleDaily),
        // curveStyles: invalid per-field values fall back to channel defaults (see normalizeCurveStyles), not prior settings.
        curveStyles: normalizeCurveStyles(merged.curveStyles),
        targetCurveTone: isTargetCurveTone(merged.targetCurveTone)
            ? merged.targetCurveTone
            : DEFAULT_SETTINGS.targetCurveTone,
        showControlDrum: asBool(merged.showControlDrum, DEFAULT_SETTINGS.showControlDrum),
        showControlHeat: asBool(merged.showControlHeat, DEFAULT_SETTINGS.showControlHeat),
        showControlFan: asBool(merged.showControlFan, DEFAULT_SETTINGS.showControlFan),
        showProfileBt: asBool(merged.showProfileBt, DEFAULT_SETTINGS.showProfileBt),
        showProfileEt: asBool(merged.showProfileEt, DEFAULT_SETTINGS.showProfileEt),
        showProfileRor: asBool(merged.showProfileRor, DEFAULT_SETTINGS.showProfileRor),
        showProfileEtRor: asBool(merged.showProfileEtRor, DEFAULT_SETTINGS.showProfileEtRor),
        showProfileDrum: asBool(merged.showProfileDrum, DEFAULT_SETTINGS.showProfileDrum),
        showProfileHeat: asBool(merged.showProfileHeat, DEFAULT_SETTINGS.showProfileHeat),
        showProfileFan: asBool(merged.showProfileFan, DEFAULT_SETTINGS.showProfileFan),
        showTargetDeltaLabel: asBool(merged.showTargetDeltaLabel, DEFAULT_SETTINGS.showTargetDeltaLabel),
        confirmDiscard: asBool(merged.confirmDiscard, DEFAULT_SETTINGS.confirmDiscard),
        showFcBand: asBool(merged.showFcBand, DEFAULT_SETTINGS.showFcBand),
        bbpEnabled: asBool(merged.bbpEnabled, DEFAULT_SETTINGS.bbpEnabled),
        bbpWindowMin: Math.round(
            clampNum(merged.bbpWindowMin, BBP_WINDOW_MIN_MIN, BBP_WINDOW_MIN_MAX, DEFAULT_SETTINGS.bbpWindowMin),
        ),
        bbpJoinCharge: asBool(merged.bbpJoinCharge, DEFAULT_SETTINGS.bbpJoinCharge),
        controlChartHeightPct: clampNum(merged.controlChartHeightPct, 12, 40, DEFAULT_SETTINGS.controlChartHeightPct),
        mergeControlChart: asBool(merged.mergeControlChart, DEFAULT_SETTINGS.mergeControlChart),
        controlYMin,
        controlYMax,
        rorYMin,
        rorYMax,
        horizontalGridInterval,
        horizontalGridPresetInterval,
        horizontalGridMode,
        rorTickMode:
            rest.rorTickMode === 'interval' || rest.rorTickMode === 'list'
                ? legacyRorAxisMode === 'preset' && rest.horizontalGridMode == null
                    ? 'interval'
                    : rest.rorTickMode
                : (previous?.rorTickMode ?? 'interval'),
        rorTicksC: normalizeRorTicks(merged.rorTicksC) ?? previous?.rorTicksC ?? DEFAULT_SETTINGS.rorTicksC,
        rorLabelInterval: normalizeDeltaInterval(
            rest.rorLabelInterval,
            merged.temperatureUnit,
            previous?.rorLabelInterval ??
                (hasLegacyRorSpacing ? rorSpacing * rorEvery : DEFAULT_SETTINGS.rorLabelInterval),
            10000,
        ),
        yellowTempC,
        autoChargeEnabled: asBool(merged.autoChargeEnabled, DEFAULT_SETTINGS.autoChargeEnabled),
        autoChargeMode: merged.autoChargeMode === 'sensitive' ? 'sensitive' : 'standard',
        autoDropEnabled: asBool(merged.autoDropEnabled, DEFAULT_SETTINGS.autoDropEnabled),
        autoDropMode: merged.autoDropMode === 'sensitive' ? 'sensitive' : 'standard',
        replayOnCharge: asBool(merged.replayOnCharge, DEFAULT_SETTINGS.replayOnCharge),
        dischargeAssistEnabled: asBool(merged.dischargeAssistEnabled, DEFAULT_SETTINGS.dischargeAssistEnabled),
        dischargeAssistLeadC: clampNum(
            merged.dischargeAssistLeadC,
            0,
            DISCHARGE_ASSIST_LEAD_C_MAX,
            DEFAULT_SETTINGS.dischargeAssistLeadC,
        ),
        // Before the split one switch ran both; an old "off" keeps the close off too.
        dischargeCloseEnabled: asBool(
            rest.dischargeCloseEnabled,
            asBool(rest.dischargeAssistEnabled, DEFAULT_SETTINGS.dischargeCloseEnabled),
        ),
        dischargeAssistCloseSec: coerceDischargeAssistSec(
            merged.dischargeAssistCloseSec,
            DEFAULT_SETTINGS.dischargeAssistCloseSec,
        ),
        fillCloseEnabled: asBool(merged.fillCloseEnabled, DEFAULT_SETTINGS.fillCloseEnabled),
        fillCloseSec: coerceDischargeAssistSec(merged.fillCloseSec, DEFAULT_SETTINGS.fillCloseSec),
        autoFillOpen: asBool(merged.autoFillOpen, DEFAULT_SETTINGS.autoFillOpen),
        autoDischargeOpen: asBool(merged.autoDischargeOpen, DEFAULT_SETTINGS.autoDischargeOpen),
        reheatEnabled: asBool(merged.reheatEnabled, DEFAULT_SETTINGS.reheatEnabled),
        reheatHeater:
            typeof merged.reheatHeater === 'number' && Number.isFinite(merged.reheatHeater)
                ? merged.reheatHeater
                : null,
        reheatTargetBtC:
            typeof merged.reheatTargetBtC === 'number' && Number.isFinite(merged.reheatTargetBtC)
                ? merged.reheatTargetBtC
                : null,
        autoDropStartMin: coerceAutoDropStartMin(
            merged.autoDropStartMin,
            previous?.autoDropStartMin ?? AUTO_DROP_START_MIN_DEFAULT,
        ),
        autoYellowEnabled,
        alertsEnabled: asBool(merged.alertsEnabled, DEFAULT_SETTINGS.alertsEnabled),
        alertSoundEnabled: asBool(merged.alertSoundEnabled, DEFAULT_SETTINGS.alertSoundEnabled),
        alertTpEnabled: asBool(merged.alertTpEnabled, DEFAULT_SETTINGS.alertTpEnabled),
        alertChargeTempEnabled: asBool(merged.alertChargeTempEnabled, DEFAULT_SETTINGS.alertChargeTempEnabled),
        alertSoundKind: isAlertSoundKind(merged.alertSoundKind)
            ? merged.alertSoundKind
            : DEFAULT_SETTINGS.alertSoundKind,
        alertRorCrashCPerMin: clampNum(merged.alertRorCrashCPerMin, -20, 20, DEFAULT_SETTINGS.alertRorCrashCPerMin),
        alertBtMaxC: clampNum(merged.alertBtMaxC, 100, 400, DEFAULT_SETTINGS.alertBtMaxC),
        alertAfterChargeEnabled: asBool(merged.alertAfterChargeEnabled, DEFAULT_SETTINGS.alertAfterChargeEnabled),
        alertAfterChargeMin: clampNum(merged.alertAfterChargeMin, 1, 30, DEFAULT_SETTINGS.alertAfterChargeMin),
        alertBeforeFcEnabled: asBool(merged.alertBeforeFcEnabled, DEFAULT_SETTINGS.alertBeforeFcEnabled),
        alertBeforeFcMin: clampNum(merged.alertBeforeFcMin, 1, 30, DEFAULT_SETTINGS.alertBeforeFcMin),
        alertBeforeDropEnabled: asBool(merged.alertBeforeDropEnabled, DEFAULT_SETTINGS.alertBeforeDropEnabled),
        alertBeforeDropMin: clampNum(merged.alertBeforeDropMin, 1, 30, DEFAULT_SETTINGS.alertBeforeDropMin),
        alertAfterDropEnabled: asBool(merged.alertAfterDropEnabled, DEFAULT_SETTINGS.alertAfterDropEnabled),
        alertAfterDropMin: clampNum(merged.alertAfterDropMin, 1, 30, DEFAULT_SETTINGS.alertAfterDropMin),
        pidDropBehavior: isPidDropBehavior(merged.pidDropBehavior)
            ? merged.pidDropBehavior
            : DEFAULT_SETTINGS.pidDropBehavior,
    };
};

let _settings: RoastSettings = { ...DEFAULT_SETTINGS };
/** Hold edits until saved preferences have loaded, so defaults cannot overwrite a saved mute. */
let _pendingPatch: Partial<RoastSettings> | null = {};

const _listeners = new Set<() => void>();

const _subscribe = (listener: () => void) => {
    _listeners.add(listener);
    return () => {
        _listeners.delete(listener);
    };
};

const _getSnapshot = () => _settings;

const _emit = () => {
    for (const l of _listeners) l();
};

const _consumeLegacyLocalStorage = (): Partial<RoastSettings> | null => {
    try {
        const raw = window.localStorage.getItem(LEGACY_STORAGE_KEY);
        if (!raw) return null;
        const parsed = JSON.parse(raw) as Partial<RoastSettings>;
        window.localStorage.removeItem(LEGACY_STORAGE_KEY);
        return parsed;
    } catch {
        // Expected local storage/locale failure; the fallback covers it.
        return null;
    }
};

const _flush = async () => {
    await settingsSet(STORE_KEY, _settings, { debounce: true });
};

const _hydrate = async () => {
    try {
        const stored = await settingsGet<Partial<RoastSettings>>(STORE_KEY);
        const legacy = stored ? null : _consumeLegacyLocalStorage();
        const restored = stored ?? legacy;
        if (restored) {
            const previous = normalizeRoastSettings(restored);
            _settings = normalizeRoastSettings({ ...previous, ..._pendingPatch }, previous);
            _emit();
            if (legacy) await settingsSet(STORE_KEY, _settings);
        }
    } catch (err) {
        logger.capture(err, { scope: 'roastSettings.load' });
        // store unavailable (e.g., non-Tauri context) — keep defaults
    } finally {
        const needsSave = Object.keys(_pendingPatch ?? {}).length > 0;
        _pendingPatch = null;
        if (needsSave) await _flush();
    }
};

const hydration = _hydrate();

const importGraphSettings = async (mapPatch: (previous: RoastSettings) => Partial<RoastSettings>) => {
    await hydration;
    const patch = mapPatch(_settings);
    if (Object.keys(patch).length === 0) return;
    const next = normalizeRoastSettings({ ..._settings, ...patch }, _settings);
    await settingsSet(STORE_KEY, next, { throwOnError: true });
    _settings = next;
    _emit();
};

export const importFirescopeGraphSettings = (source: FirescopeSettingsSnapshot, unit: TemperatureUnit | null) =>
    importGraphSettings((previous) => mapFirescopeGraphSettings(source, previous, unit).patch);

export const importArtisanGraphSettings = (source: ArtisanSettingsSnapshot) =>
    importGraphSettings((previous) => mapArtisanGraphSettings(source, previous).patch);

export const importCropsterGraphSettings = (source: CropsterSettingsSnapshot) =>
    importGraphSettings((previous) => mapCropsterGraphSettings(source, previous).patch);

export const updateRoastSettings = (patch: Partial<RoastSettings>) => {
    if (_pendingPatch !== null) _pendingPatch = { ..._pendingPatch, ...patch };
    _settings = normalizeRoastSettings({ ..._settings, ...patch }, _settings);
    _emit();
    if (_pendingPatch === null) void _flush();
};

/** Patches one channel. Other channels keep their stored style. */
export const updateCurveStyle = (channel: CurveChannel, patch: Partial<CurveChannelStyle>) => {
    const merged = { ..._settings.curveStyles[channel], ...patch };
    return updateRoastSettings({
        curveStyles: { ..._settings.curveStyles, [channel]: merged },
    });
};

export const resetCurveStyles = () =>
    updateRoastSettings({ curveStyles: DEFAULT_CURVE_STYLES, targetCurveTone: 'color' });

export const useRoastSettings = () => useSyncExternalStore(_subscribe, _getSnapshot);

export const getRoastSettings = _getSnapshot;
