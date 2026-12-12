import type { BatchTitleNumbering } from '@shared/types/roast';
import type { AlertSoundKind } from '../lib/alertSound';
import type { AutoChargeMode, AutoDropMode } from '../lib/autoCharge';
import type { CurveStyles, TargetCurveTone } from '../lib/curve-style';
import type { RoastEventButtons } from '../lib/event-buttons';
import type { ManualControlSetting } from '../lib/manual-controls';
import type { TemperatureUnit } from '../lib/temperature';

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

/** Stored roast-screen settings. Persistence and normalization live in `settings.ts`. */
export type RoastSettings = {
    batchTitleSource: 'profile' | 'bean';
    batchTitleNumbering: BatchTitleNumbering;
    /** Word before the workspace-wide `#number`. Blank values normalize to `PR`. */
    totalBatchPrefix: string;
    /** Appends the daily mark (`D17-3`) to the saved title, next to the numbering above. */
    batchTitleDaily: boolean;
    pollIntervalMs: PollIntervalMs;
    rorSpanSec: RorSpanSec;
    /** Display smoothing strength, 0–100. 0 shows the sensor sample. */
    btSmoothing: number;
    etSmoothing: number;
    /** RoR EMA strength, 0–100. 0 feeds sensor samples into the RoR span. */
    rorSmoothing: number;
    etRorSmoothing: number;
    temperatureUnit: TemperatureUnit;
    /** Stored chart scale: 100–200. Default 100 (slider 1%, actual 1×). */
    fontScalePct: FontScalePct;
    showET: boolean;
    showTargetCurve: boolean;
    /** Stored-profile channels. Independent of the live series toggles. */
    showProfileBt: boolean;
    showProfileEt: boolean;
    showProfileRor: boolean;
    showProfileEtRor: boolean;
    showProfileDrum: boolean;
    showProfileHeat: boolean;
    showProfileFan: boolean;
    /** Current-time BT−target ° label on the temp chart */
    showTargetDeltaLabel: boolean;
    /** Ask before discarding an unsaved roast from the summary modal (#317). */
    confirmDiscard: boolean;
    showRoRChart: boolean;
    showRoRET: boolean;
    showControlChart: boolean;
    logExpanded: boolean;
    /** Side-panel display only; channels keep recording and plotting when hidden. */
    hiddenReadings: string[];
    /** Drum / Heat / Fan series on the control band */
    showControlDrum: boolean;
    showControlHeat: boolean;
    showControlFan: boolean;
    /** Control band height as % of total chart height (12–40). */
    controlChartHeightPct: number;
    mergeControlChart: boolean;
    /** Shared control Y-axis range (Drum RPM / Heat% / Fan%). */
    controlYMin: number;
    controlYMax: number;
    showPhaseBar: boolean;
    /** FC Start–End vertical band on the temp chart */
    showFcBand: boolean;
    bbpEnabled: boolean;
    /** Minutes of BBP kept immediately before Charge, whole minutes 1–30. */
    bbpWindowMin: number;
    /** When on, the live chart and History keep BBP to the left of Charge. Recording stays either way. */
    bbpJoinCharge: boolean;
    eventMarkerStyle: EventMarkerStyle;
    /** Which side-panel mark buttons are shown. Drop stays on. */
    eventButtons: RoastEventButtons;
    /**
     * Right-click gas, airflow, and drum during a roast.
     * Those numbers draw only on control channels the machine never reported, and are not sent to it.
     */
    recordVirtualControls: boolean;
    /** Hand-entered gas, airflow, and drum. Numbers only; name, unit, and range are the operator's. */
    manualControls: ManualControlSetting[];
    /** Per-machine override. A missing id still uses `manualControls`. */
    manualControlsByMachine: Record<string, ManualControlSetting[]>;
    /** Per-channel line color, width, and dash for live and reference curves. */
    curveStyles: CurveStyles;
    /** Target profile stroke: the live channel color, or gray. Both draw at reference opacity. */
    targetCurveTone: TargetCurveTone;
    tempMinC: number;
    tempMaxC: number;
    /** Numeric label spacing in the displayed temperature unit. */
    tempLabelInterval: number;
    timeTickPresetSec: number;
    tempTickMode: 'interval' | 'list';
    timeTickCustom: boolean;
    tempTicksC: number[];
    timeTickIntervalSec: number;
    /** Null keeps the default subdivisions of the major time ticks. */
    timeMinorTickIntervalSec: number | null;
    /** Live chart time-axis floor, in minutes. The axis grows when the roast or profile is longer. */
    timeRangePresetMin: number;
    timeRangeCustom: boolean;
    timeRangeMin: number;
    /** Left temperature-axis grid spacing, stored as a °C delta; a whole step in the unit used to enter it. */
    horizontalGridInterval: number;
    horizontalGridPresetInterval: number;
    horizontalGridMode: 'preset' | 'custom';
    rorTickMode: 'interval' | 'list';
    rorTicksC: number[];
    /** Numeric label spacing, stored in °C/min independently of the horizontal grid. */
    rorLabelInterval: number;
    rorYMin: number;
    rorYMax: number;
    yellowTempC: number;
    /** Independent: auto-mark Yellow when BT crosses yellowTempC after TP. */
    autoYellowEnabled: boolean;
    autoChargeEnabled: boolean;
    autoChargeMode: AutoChargeMode;
    autoDropEnabled: boolean;
    autoDropMode: AutoDropMode;
    /** When on, Charge starts Replay and Drop stops it. The next Charge starts it again. */
    replayOnCharge: boolean;
    /**
     * W60A and virtual discharge assist: stirrer and cooler just under the discharge BT.
     */
    dischargeAssistEnabled: boolean;
    /** °C under the discharge BT where the stirrer and cooler start. 0–10, step 0.5. */
    dischargeAssistLeadC: number;
    /** Close the discharge door after an acknowledged open. Off keeps the close seconds stored. */
    dischargeCloseEnabled: boolean;
    /** Seconds after an acknowledged discharge open. Integer 0–120. */
    dischargeAssistCloseSec: number;
    /** Close the hopper (fill) door after an acknowledged open. Off keeps the close seconds stored. */
    fillCloseEnabled: boolean;
    /** Seconds after an acknowledged hopper open. Integer 0–120. */
    fillCloseSec: number;
    /** Door card: open the hopper at the Charge target BT during the Charge wait. Off by default. */
    autoFillOpen: boolean;
    /** Door card: open the discharge door at the Drop target BT while roasting. Off by default. */
    autoDischargeOpen: boolean;
    /** Between batches: set one fixed heat on the BT rise after Drop. Off by default. */
    reheatEnabled: boolean;
    /** Heat for that reheat, in the machine's heater unit. null = unset, never runs. */
    reheatHeater: number | null;
    /** BT (°C) on that rise at which the heat is set. null = as soon as the rise is confirmed. */
    reheatTargetBtC: number | null;
    /**
     * Minutes after Charge before auto Drop may fire.
     * The detector fires only once elapsed exceeds this value (`elapsed > minutes * 60`).
     */
    autoDropStartMin: number;
    preChargeDisplaySec: number;
    /** Live threshold alarms (RoR crash / BT ceiling). */
    alertsEnabled: boolean;
    alertSoundEnabled: boolean;
    /** TP sound only; also requires alarms and alarm sound to be enabled. */
    alertTpEnabled: boolean;
    /** Banner + sound when BT reaches the reference Charge temperature before Charge. */
    alertChargeTempEnabled: boolean;
    /** Which synthesized alarm plays. See lib/alertSound.ts. */
    alertSoundKind: AlertSoundKind;
    alertRorCrashCPerMin: number;
    alertBtMaxC: number;
    /** Minutes after Charge. Off by default. */
    alertAfterChargeEnabled: boolean;
    alertAfterChargeMin: number;
    /** Minutes before reference FC Start. Off by default; no-op without a target profile. */
    alertBeforeFcEnabled: boolean;
    alertBeforeFcMin: number;
    /** Minutes before reference Drop. Off by default; no-op without a target profile. */
    alertBeforeDropEnabled: boolean;
    alertBeforeDropMin: number;
    /** Minutes after session Drop. Off by default. Timer runs until End roast. */
    alertAfterDropEnabled: boolean;
    alertAfterDropMin: number;
    pidDropBehavior: PidDropBehavior;
};
