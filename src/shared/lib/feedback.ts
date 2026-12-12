import type { ExtraSensorReading, ReadUnits } from '@shared/types/sidecar';
import { fromDisplayTemp, rorUnitLabel, type TemperatureUnit, toDisplayRoR, toDisplayTemp } from './temperature';

export type FeedbackRole = keyof ReadUnits;

export const feedbackUnit = (role: FeedbackRole, units?: ReadUnits): string =>
    units?.[role] ?? (role === 'drum' ? 'RPM' : '%');

export const feedbackLabel = (role: FeedbackRole, units?: ReadUnits): string =>
    role === 'fan' && units?.fan === 'Pa' ? 'Air pressure' : { heater: 'Heat', fan: 'Fan', drum: 'Drum' }[role];

/** A modern read map identifies absent channels; old recordings keep their legacy interpretation. */
export const feedbackValue = (
    value: number | null | undefined,
    role: FeedbackRole,
    units?: ReadUnits,
): number | null =>
    (units !== undefined && units[role] === undefined) || value == null || !Number.isFinite(value) ? null : value;

export const formatFeedback = (value: number, role: FeedbackRole, units?: ReadUnits): string =>
    `${Number(value.toFixed(2))}${feedbackUnit(role, units) ? ` ${feedbackUnit(role, units)}` : ''}`;

/** Older Loring sidecars omit units for their already-converted inlet and stack temperatures. */
export const formatExtraReading = (reading: ExtraSensorReading, unit: TemperatureUnit = 'C'): string => {
    if (reading.value == null || !Number.isFinite(reading.value)) return '—';
    const temperature =
        reading.unit === '°C' ||
        reading.unit === '°F' ||
        (reading.unit === '' && (reading.id === 'inlet' || reading.id === 'stack'));
    if (temperature) {
        const celsius = reading.unit === '°F' ? fromDisplayTemp(reading.value, 'F') : reading.value;
        return `${toDisplayTemp(celsius, unit).toFixed(1)} °${unit}`;
    }
    // Aillio probe and IBTS RoR. A rate is a delta: ×9/5 without the +32 offset.
    if (reading.unit === '°C/min')
        return `${Number(toDisplayRoR(reading.value, unit).toFixed(2))} ${rorUnitLabel(unit)}`;
    return `${reading.value}${reading.unit ? ` ${reading.unit}` : ''}`;
};
