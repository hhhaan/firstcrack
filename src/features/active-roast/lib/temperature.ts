import {
    formatTemp,
    fromDisplayRoR,
    fromDisplayTemp,
    fromDisplayTempDelta,
    rorUnitLabel,
    type TemperatureUnit,
    tempUnitLabel,
    toDisplayRoR,
    toDisplayTemp,
    toDisplayTempDelta,
} from '@shared/lib/temperature';

export {
    formatTemp,
    fromDisplayRoR,
    fromDisplayTemp,
    fromDisplayTempDelta,
    rorUnitLabel,
    type TemperatureUnit,
    tempUnitLabel,
    toDisplayRoR,
    toDisplayTemp,
    toDisplayTempDelta,
};

export const normalizeTemperatureTicks = (values: unknown): number[] | null =>
    Array.isArray(values) &&
    values.length <= 100 &&
    values.every((value) => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 500)
        ? [...new Set<number>(values)].sort((a, b) => a - b)
        : null;

export const parseTemperatureTicks = (input: string, unit: TemperatureUnit): number[] | null => {
    if (!input.trim()) return [];
    const values = input.split(',').map((value) => (value.trim() === '' ? Number.NaN : Number(value)));
    return normalizeTemperatureTicks(values.map((value) => fromDisplayTemp(value, unit)));
};

/** Stored °C/min. Negatives are allowed; the axis range is −100…300. */
export const normalizeRorTicks = (values: unknown): number[] | null =>
    Array.isArray(values) &&
    values.length <= 100 &&
    values.every((value) => typeof value === 'number' && Number.isFinite(value) && value >= -100 && value <= 300)
        ? [...new Set<number>(values)].sort((a, b) => a - b)
        : null;

export const parseRorTicks = (input: string, unit: TemperatureUnit): number[] | null => {
    if (!input.trim()) return [];
    const values = input.split(',').map((value) => (value.trim() === '' ? Number.NaN : Number(value)));
    return normalizeRorTicks(values.map((value) => fromDisplayRoR(value, unit)));
};
