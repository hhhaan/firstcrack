import { describe, expect, it } from 'vitest';
import { channelCalibration, type DisplayUnit, type LinearReading, parseLinearFormula } from './artisanFormula';

const x: LinearReading = { input: 1, a: 1, b: 0 };
const parse = (text: string) =>
    parseLinearFormula(text, (name) => (name === 'x' ? x : name === 'Y3' ? { input: 3, a: 1, b: 0 } : null));

describe('parseLinearFormula', () => {
    it.each([
        ['x', 1, 0],
        ['x-1', 1, -1],
        [' x / 10 ', 0.1, 0],
        ['-1*x', -1, 0],
        ['2*(x+3)-x', 1, 6],
        ['(x*0.2-196)/1.9', 0.2 / 1.9, -196 / 1.9],
        ['.5*x+1e1', 0.5, 10],
    ])('reads %s', (text, a, b) => {
        const value = parse(text);
        expect(value?.input).toBe(1);
        expect(value?.a).toBeCloseTo(a, 12);
        expect(value?.b).toBeCloseTo(b, 12);
    });

    it.each([
        '',
        'x*x',
        'x**2',
        '1/x',
        'x/0',
        'x+Y3',
        'max(x,0)',
        'round(x)',
        'Y3[-1]',
        'x if x>0 else 0',
        '2x',
        '(x',
        'x)',
        'x+',
        'unknown',
        `x${'+0'.repeat(200)}`,
    ])('rejects %j', (text) => {
        expect(parse(text)).toBeNull();
    });
});

const toC = (value: number, unit: DisplayUnit) => (unit === 'F' ? ((value - 32) * 5) / 9 : value);
const fromC = (value: number, unit: DisplayUnit) => (unit === 'F' ? value * 1.8 + 32 : value);

describe('channelCalibration', () => {
    const units: DisplayUnit[] = ['C', 'F'];
    const cases = units.flatMap((channel) =>
        units.flatMap((display) =>
            [
                [1, 0],
                [1, 5],
                [1, -2.5],
                [0.1, 0],
                [2, 3],
                [-1, 400],
                [0.9, -4],
            ].map(([a, b]) => ({ channel, display, a, b })),
        ),
    );

    it.each(cases)('gives Artisan’s temperature: $channel input, $display display, $a·x + $b', (item) => {
        const { channel, display, a, b } = item;
        const fields = channelCalibration({ input: 1, a, b }, channel, display);
        expect(fields).not.toBeNull();
        for (const raw of [0, 100, 212, 1234.5]) {
            // Artisan: convert to the display unit, then the formula.
            const artisan = toC(a * fromC(toC(raw, channel), display) + b, display);
            // FC sidecar: scale, °F → °C, then the correction (adapters/scaling.py).
            const scaled = (raw - (fields?.raw_offset ?? 0)) / (fields?.multiplier ?? 1);
            expect(toC(scaled, channel) + (fields?.compensation ?? 0)).toBeCloseTo(artisan, 6);
        }
    });

    it('leaves a reading that is not a temperature in its own unit', () => {
        expect(channelCalibration({ input: 1, a: 1, b: 9 }, null, 'F')).toMatchObject({ compensation: 9 });
    });

    it('refuses values the sidecar would reject', () => {
        expect(channelCalibration({ input: 1, a: 0, b: 5 }, 'C', 'C')).toBeNull();
        expect(channelCalibration({ input: 1, a: 1, b: 2_000_000 }, 'C', 'C')).toBeNull();
    });
});
