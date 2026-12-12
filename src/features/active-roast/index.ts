export { AUTO_DROP_MIN_BT_C } from './lib/autoCharge';
// model

export { ALERT_SOUND_KINDS, type AlertSoundKind, isAlertSoundKind, playAlertSound } from './lib/alertSound';
export { artisanTemperatureUnit, mapArtisanGraphSettings } from './lib/artisan-settings';
export type { RawTemperatureSample } from './lib/autoCharge';
export { automaticBatchTitle } from './lib/batch-title';
export type { ChargeOnset, ChargeSample } from './lib/chargeOnset';
export { detectChargeOnset } from './lib/chargeOnset';
export type { RoastEventMarker } from './lib/chart-option';
export { cropsterTemperatureUnit, mapCropsterGraphSettings } from './lib/cropster-settings';
export {
    CSS_CURVE_TOKENS,
    CURVE_CHANNELS,
    CURVE_LINE_TYPES,
    CURVE_WIDTH_MAX,
    CURVE_WIDTH_MIN,
    type CurveChannel,
    type CurveLineStyle,
    type CurveLineType,
    TARGET_CURVE_TONES,
    type TargetCurveTone,
} from './lib/curve-style';
export {
    CUSTOM_EVENT_LIMIT,
    type EventNameError,
    effectiveCustomShortcuts,
    eventNameError,
    nextCustomEventShortcut,
} from './lib/event-buttons';
export { firescopeTemperatureUnit, mapFirescopeGraphSettings } from './lib/firescope-settings';
export {
    isBuiltinManualControlId,
    isVirtualControlId,
    MANUAL_CONTROL_IDS,
    MANUAL_CONTROL_LABEL_MAX,
    MANUAL_CONTROL_RANGE_LIMIT,
    MANUAL_CONTROL_UNIT_MAX,
    type ManualControlSetting,
    manualControlsFor,
    newVirtualControl,
    VIRTUAL_CONTROL_LIMIT,
    type VirtualControlNameError,
    virtualControlNameError,
} from './lib/manual-controls';
export type { PhaseSegment } from './lib/phases';
export { computePhaseSegments } from './lib/phases';
export type { ObservationQuality, SensorObservation } from './lib/sensorObservation';
// lib
export {
    formatTemp,
    fromDisplayRoR,
    fromDisplayTemp,
    fromDisplayTempDelta,
    parseRorTicks,
    parseTemperatureTicks,
    rorUnitLabel,
    tempUnitLabel,
    toDisplayRoR,
    toDisplayTemp,
    toDisplayTempDelta,
} from './lib/temperature';
export type { TurningPoint } from './lib/turningPoints';
export { detectTurningPoints } from './lib/turningPoints';
export type { BbpPoint, BbpSample, BbpSummary } from './model/bbp';
export { BBP_INPROGRESS_ID, BBP_MAX_SECONDS, BBP_WINDOW_MIN_MAX, BBP_WINDOW_MIN_MIN, useBbpStore } from './model/bbp';
export type {
    EventMarkerStyle,
    FontScalePct,
    PidDropBehavior,
    PollIntervalMs,
    RoastSettings,
    RorSpanSec,
    TemperatureUnit,
} from './model/settings';
export {
    AUTO_DROP_START_MIN_MAX,
    btSmoothingToAlpha,
    chartSpanSec,
    coercePollIntervalForPlan,
    DISCHARGE_ASSIST_LEAD_C_MAX,
    DISCHARGE_ASSIST_SEC_MAX,
    FONT_SLIDER_MAX,
    FONT_SLIDER_MIN,
    fontScaleToSlider,
    getRoastSettings,
    importArtisanGraphSettings,
    importCropsterGraphSettings,
    importFirescopeGraphSettings,
    resetCurveStyles,
    sliderToFontScale,
    TIME_RANGE_MIN_DEFAULT,
    TIME_RANGE_PRESET_MIN,
    updateCurveStyle,
    updateRoastSettings,
    useRoastSettings,
} from './model/settings';
export type { RoastingState, RoastPhase } from './model/status';
export { selectHopperOpenAllowed, useRoastingStore } from './model/status';
export { useBbpTimer } from './model/useBbpTimer';
export { useCurveStyles } from './model/useCurveStyles';
export type { DeductPlanBatchStockParams } from './model/useDeductPlanBatchStock';
export { useDeductPlanBatchStock } from './model/useDeductPlanBatchStock';
export { useEffectivePollIntervalMs } from './model/useEffectivePollInterval';
export { useRoastActions } from './model/useRoastActions';
export { isRoastShortcutBaseEnabled, useRoastKeyboardShortcuts } from './model/useRoastKeyboardShortcuts';
export type { SaveRoastFormData, SaveRoastParams, SaveRoastResult } from './model/useSaveRoast';
export { useSaveRoast } from './model/useSaveRoast';
export { CurveSwatch } from './ui/CurveSwatch';
export { RoastTempChart } from './ui/RoastTempChart';
