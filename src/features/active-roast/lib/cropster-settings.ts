import { cropsterTemperatureUnit } from '@shared/lib/temperature';
import type { CropsterSettingsSnapshot } from '@shared/types/cropster';
import type { RoastSettings } from '../model/roast-settings';
import { importedTempAxisC, isFiniteNumber } from './import-graph-settings';

export { cropsterTemperatureUnit };

export interface CropsterGraphField {
    field: string;
    value: unknown;
    target: string | null;
    status: 'mapped' | 'unsupported' | 'invalid';
}

export const mapCropsterGraphSettings = (
    source: CropsterSettingsSnapshot,
    _previous: RoastSettings,
): { patch: Partial<RoastSettings>; fields: CropsterGraphField[] } => {
    const patch: Partial<RoastSettings> = {};
    const fields: CropsterGraphField[] = [];
    const add = (field: string, value: unknown, target: string | null, status: CropsterGraphField['status']) =>
        fields.push({ field, value, target, status });
    if (source.status !== 'found' || !source.preferences) return { patch, fields };
    if (source.preferences.version !== '5.13') {
        add('version', source.preferences.version, null, 'unsupported');
        return { patch, fields };
    }
    const preferences = source.preferences;
    const unit = cropsterTemperatureUnit(preferences.temperatureUnit);
    if ('temperatureUnit' in preferences) {
        add('temperatureUnit', preferences.temperatureUnit, 'temperatureUnit', unit ? 'mapped' : 'invalid');
        if (unit) patch.temperatureUnit = unit;
    }

    const minTemp = preferences.minTemp;
    const maxTemp = preferences.maxTemp;
    if ('minTemp' in preferences || 'maxTemp' in preferences) {
        const axis = importedTempAxisC(minTemp, maxTemp, unit);
        add('minTemp', minTemp, 'tempMinC', axis ? 'mapped' : unit ? 'invalid' : 'unsupported');
        add('maxTemp', maxTemp, 'tempMaxC', axis ? 'mapped' : unit ? 'invalid' : 'unsupported');
        if (axis) {
            patch.tempMinC = axis.minC;
            patch.tempMaxC = axis.maxC;
        }
    }

    if ('time' in preferences) {
        const time = preferences.time;
        const minutes = isFiniteNumber(time) ? time / 60 : Number.NaN;
        const valid = Number.isInteger(minutes) && minutes >= 1 && minutes <= 180;
        add('time', time, 'timeRangeMin', valid ? 'mapped' : 'invalid');
        if (valid) {
            patch.timeRangeMin = minutes;
            patch.timeRangeCustom = true;
        }
    }

    const minRiseRate = preferences.minRiseRate;
    const maxRiseRate = preferences.maxRiseRate;
    if ('minRiseRate' in preferences || 'maxRiseRate' in preferences) {
        const ror = preferences.ror;
        const factor = unit === 'F' ? 5 / 9 : 1;
        const valid =
            unit &&
            isFiniteNumber(ror) &&
            Number.isInteger(ror) &&
            ror >= 1 &&
            ror <= 3600 &&
            isFiniteNumber(minRiseRate) &&
            isFiniteNumber(maxRiseRate) &&
            minRiseRate < maxRiseRate;
        const min = valid ? minRiseRate * (60 / ror) * factor : Number.NaN;
        const max = valid ? maxRiseRate * (60 / ror) * factor : Number.NaN;
        const inRange = valid && min >= -1000 && max <= 1000;
        add('minRiseRate', minRiseRate, 'rorYMin', inRange ? 'mapped' : unit ? 'invalid' : 'unsupported');
        add('maxRiseRate', maxRiseRate, 'rorYMax', inRange ? 'mapped' : unit ? 'invalid' : 'unsupported');
        if ('ror' in preferences) add('ror', ror, null, inRange ? 'mapped' : unit ? 'invalid' : 'unsupported');
        if (inRange) {
            patch.rorYMin = min;
            patch.rorYMax = max;
        }
    }
    if ('ror' in preferences && !('minRiseRate' in preferences || 'maxRiseRate' in preferences))
        add('ror', preferences.ror, null, 'unsupported');
    for (const key of ['rorSmoothing', 'autoDetectionEnabled', 'autoStartEnabled', 'startThreshold', 'endThreshold']) {
        if (key in preferences) add(key, preferences[key], null, 'unsupported');
    }
    return { patch, fields };
};
