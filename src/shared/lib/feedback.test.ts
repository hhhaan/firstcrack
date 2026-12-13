import { describe, expect, it } from 'vitest';
import { formatExtraReading } from './feedback';

describe('formatExtraReading', () => {
    it.each(['°C', ''])('formats raw Loring inlet and stack temperatures with %s metadata', (unit) => {
        const inlet = { id: 'inlet', label: 'inlet', unit, value: 267.1111111111111 };
        const stack = { id: 'stack', label: 'stack', unit, value: 232.1111111111111 };
        expect(formatExtraReading(inlet)).toBe('267.1 °C');
        expect(formatExtraReading(stack)).toBe('232.1 °C');
        expect(inlet.value).toBe(267.1111111111111);
    });

    it('converts temperature readings to the display preference before rounding', () => {
        const reading = { id: 'inlet', label: 'Inlet', unit: '°C', value: 267.1111111111111 };
        expect(formatExtraReading(reading, 'F')).toBe('512.8 °F');
        expect(formatExtraReading({ ...reading, unit: '°F', value: 512.8 })).toBe('267.1 °C');
    });

    it('converts RoR readings as a rate, without the +32 offset', () => {
        const ror = { id: 'probe_ror', label: 'Probe RoR', unit: '°C/min', value: 10.123 };
        expect(formatExtraReading(ror)).toBe('10.12 °C/min');
        expect(formatExtraReading(ror, 'F')).toBe('18.22 °F/min');
    });

    it('preserves non-temperature precision and units', () => {
        expect(formatExtraReading({ id: 'pressure', label: 'Pressure', unit: 'Pa', value: 1.234567 })).toBe(
            '1.234567 Pa',
        );
        expect(formatExtraReading({ id: 'stack', label: 'Stack pressure', unit: 'Pa', value: 1.234567 })).toBe(
            '1.234567 Pa',
        );
        expect(formatExtraReading({ id: 'other', label: 'Other', unit: '', value: 1.234567 })).toBe('1.234567');
    });

    it.each([null, Number.NaN, Number.POSITIVE_INFINITY])('leaves unavailable temperatures blank: %s', (value) => {
        expect(formatExtraReading({ id: 'inlet', label: 'Inlet', unit: '°C', value })).toBe('—');
    });
});
