import { logger } from '@shared/lib/logger';
import { settingsGet, settingsSet } from '@shared/lib/settings-store';
import type { ArtisanSettingsSnapshot } from '@shared/types/artisan';
import type { CropsterSettingsSnapshot } from '@shared/types/cropster';
import type { FirescopeSettingsSnapshot } from '@shared/types/firescope';
import { useSyncExternalStore } from 'react';
import { mapArtisanGraphSettings } from '../lib/artisan-settings';
import { mapCropsterGraphSettings } from '../lib/cropster-settings';
import { type CurveChannel, type CurveChannelStyle, DEFAULT_CURVE_STYLES } from '../lib/curve-style';
import { mapFirescopeGraphSettings } from '../lib/firescope-settings';
import type { TemperatureUnit } from '../lib/temperature';
import {
    DEFAULT_ROAST_SETTINGS,
    type EventMarkerStyle,
    type FontScalePct,
    normalizeRoastSettings,
    type PidDropBehavior,
    type PollIntervalMs,
    ROAST_SETTING_FIELDS,
    type RoastSettings,
    type RorSpanSec,
} from './roast-settings';

export { normalizeRoastSettings, TIME_RANGE_MIN_DEFAULT, TIME_RANGE_PRESET_MIN } from './roast-settings';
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

const { min: FONT_SCALE_MIN, max: FONT_SCALE_MAX } = ROAST_SETTING_FIELDS.fontScalePct;
/** Settings slider. 1 is the stored minimum, 100 is the stored maximum. */
export const FONT_SLIDER_MIN = 1;
export const FONT_SLIDER_MAX = 100;

export const fontScaleToSlider = (fontScalePct: number): number =>
    Math.round(
        ((fontScalePct - FONT_SCALE_MIN) * (FONT_SLIDER_MAX - FONT_SLIDER_MIN)) / (FONT_SCALE_MAX - FONT_SCALE_MIN),
    ) + FONT_SLIDER_MIN;

export const sliderToFontScale = (slider: number): FontScalePct =>
    FONT_SCALE_MIN +
    Math.round(((slider - FONT_SLIDER_MIN) * (FONT_SCALE_MAX - FONT_SCALE_MIN)) / (FONT_SLIDER_MAX - FONT_SLIDER_MIN));

export const chartSpanSec = (
    settings: Pick<RoastSettings, 'timeRangeCustom' | 'timeRangeMin' | 'timeRangePresetMin'>,
): number => (settings.timeRangeCustom ? settings.timeRangeMin : settings.timeRangePresetMin) * 60;

export const AUTO_DROP_START_MIN_DEFAULT = ROAST_SETTING_FIELDS.autoDropStartMin.default;
export const AUTO_DROP_START_MIN_MAX = ROAST_SETTING_FIELDS.autoDropStartMin.max;
export const DISCHARGE_ASSIST_SEC_MAX = ROAST_SETTING_FIELDS.dischargeAssistCloseSec.max;
export const DISCHARGE_ASSIST_LEAD_C_MAX = ROAST_SETTING_FIELDS.dischargeAssistLeadC.max;

/**
 * 500ms polling is Pro-gated (FEATURE.fastPolling). Applied at read time, never persisted:
 * the profile RQ plan is empty until it resolves, so a persisted coercion (the 250→500
 * migration pattern) would clobber a Pro user's stored 500ms on every launch. Read-time
 * coercion also restores 500ms if the user re-upgrades.
 */
export const coercePollIntervalForPlan = (ms: PollIntervalMs, canFastPoll: boolean): PollIntervalMs =>
    ms === 500 && !canFastPoll ? 1000 : ms;

let _settings: RoastSettings = { ...DEFAULT_ROAST_SETTINGS };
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
