import { fromDisplayTemp, type TemperatureUnit } from '@shared/lib/temperature';

/** Shared checks for the Artisan, Cropster, and Firescope graph-settings importers. */
export const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** Imported temperature axis (display unit) → stored °C, or null when the unit is unknown, a bound is missing or reversed, or it leaves −100…500 °C. */
export const importedTempAxisC = (
    min: unknown,
    max: unknown,
    unit: TemperatureUnit | null,
): { minC: number; maxC: number } | null => {
    if (!unit || !isFiniteNumber(min) || !isFiniteNumber(max) || min >= max) return null;
    const minC = fromDisplayTemp(min, unit);
    const maxC = fromDisplayTemp(max, unit);
    return minC >= -100 && maxC <= 500 ? { minC, maxC } : null;
};
