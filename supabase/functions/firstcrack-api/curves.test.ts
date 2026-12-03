import { describe, expect, it } from 'vitest';
import { MAX_CURVE_POINTS, parseCurveTsv, readCapped } from './curves.ts';

const names = (text: string) => {
    const parsed = parseCurveTsv(text);
    if ('error' in parsed) throw new Error(parsed.error);
    return parsed.curves.map((curve) => curve.name);
};

describe('parseCurveTsv', () => {
    it('skips comment lines anywhere, including before the header', () => {
        const parsed = parseCurveTsv('# bbp_charge_offset_sec\t30\ntime\tbt\tet\n# processing\tnull\n0.5\t200\t230\n');
        expect(parsed).toEqual({
            curves: [
                { name: 'bean_temperature', unit: 'CELSIUS', points: [{ time_ms: 500, value: 200 }] },
                { name: 'environment_temperature', unit: 'CELSIUS', points: [{ time_ms: 500, value: 230 }] },
            ],
        });
    });

    it('omits an ET channel that is empty or the -1 "no channel" sentinel throughout', () => {
        expect(names('time\tbt\tet\tror\n0\t200\t\t1\n1\t199\t\t2\n')).toEqual(['bean_temperature']);
        expect(names('time\tbt\tet\n0\t200\t-1\n1\t199\t-1\n')).toEqual(['bean_temperature']);
    });

    it('reads an older, shorter column layout and short rows by header name', () => {
        expect(names('time\tbt\tet\tror\theater\tfan\tdrum\n0\t200\t230\t1\t80\t50\t60\n')).toEqual([
            'bean_temperature',
            'environment_temperature',
        ]);
        const parsed = parseCurveTsv('time\tbt\tet\theater_set\n0\t200\n1\t201\t231\n');
        expect(parsed).toEqual({
            curves: [
                {
                    name: 'bean_temperature',
                    unit: 'CELSIUS',
                    points: [
                        { time_ms: 0, value: 200 },
                        { time_ms: 1000, value: 201 },
                    ],
                },
                { name: 'environment_temperature', unit: 'CELSIUS', points: [{ time_ms: 1000, value: 231 }] },
            ],
        });
    });

    it('finds columns by name when the order differs and accepts CRLF', () => {
        const parsed = parseCurveTsv('et\tror\ttime\tbt\r\n230\t5\t2.004\t200\r\n');
        expect(parsed).toEqual({
            curves: [
                { name: 'bean_temperature', unit: 'CELSIUS', points: [{ time_ms: 2004, value: 200 }] },
                { name: 'environment_temperature', unit: 'CELSIUS', points: [{ time_ms: 2004, value: 230 }] },
            ],
        });
    });

    it('never exposes RoR, control, set, raw, clock, or extra columns', () => {
        const header =
            'time\tbt\tet\tror\theater\tfan\tdrum\theater_set\tet_raw\tbt_raw\tror_et\tsensor_timestamp\tsensor_clock\textra_readings';
        const row =
            '0\t200\t230\t9\t80\t50\t60\t80\t231\t201\t3\t12\tabc:1\t[{"id":"p","label":"P","unit":"Pa","value":1}]';
        const text = JSON.stringify(parseCurveTsv(`${header}\n${row}\n`));
        expect(text).not.toMatch(/ror|heater|fan|drum|raw|sensor|extra|"Pa"/);
    });

    it('skips rows with an unreadable time or value', () => {
        expect(parseCurveTsv('time\tbt\nabc\t200\n1\tx\n2\t201\n')).toEqual({
            curves: [{ name: 'bean_temperature', unit: 'CELSIUS', points: [{ time_ms: 2000, value: 201 }] }],
        });
    });

    it('treats a file with no time column as having no curve', () => {
        expect(parseCurveTsv('bt\tet\n200\t230\n')).toEqual({ error: 'curve_not_found' });
        expect(parseCurveTsv('# only comments\n')).toEqual({ error: 'curve_not_found' });
    });

    it('accepts exactly the point limit and rejects one more', () => {
        const rows = (n: number) => Array.from({ length: n }, (_, i) => `${i}\t200`).join('\n');
        expect('curves' in parseCurveTsv(`time\tbt\n${rows(MAX_CURVE_POINTS)}`)).toBe(true);
        expect(parseCurveTsv(`time\tbt\n${rows(MAX_CURVE_POINTS + 1)}`)).toEqual({ error: 'curve_too_large' });
    });
});

describe('readCapped', () => {
    it('returns the bytes when under the cap and null when over it', async () => {
        const stream = (text: string) => new Response(text).body as ReadableStream<Uint8Array>;
        expect(new TextDecoder().decode((await readCapped(stream('hello'), 5)) ?? undefined)).toBe('hello');
        expect(await readCapped(stream('hello!'), 5)).toBeNull();
    });
});
