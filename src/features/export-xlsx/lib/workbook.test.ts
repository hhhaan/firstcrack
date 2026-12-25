import { i18n } from '@shared/i18n';
import ko from '@shared/i18n/locales/ko.json';
import type { TsvPoint } from '@shared/lib/tsv';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { beforeAll, describe, expect, it } from 'vitest';
import { buildRoastWorkbook, composeRoastWorkbook, type ExportBatch, WorkbookRowLimitError } from './workbook';

const session = (patch: Partial<RoastSessionWithRelations> = {}) =>
    ({
        id: 'batch-1',
        roasted_at: '2026-07-01T10:00:00Z',
        weight_grams: 10000,
        roast_level: 'Medium',
        notes: '=SUM(A1:A2)',
        beans: { name: 'Ethiopia', origin: 'Yirgacheffe' },
        roast_profiles: { name: 'City+' },
        batch_name: 'Morning',
        profile_batch_number: 9,
        total_batch_number: 13,
        duration_seconds: 660,
        events: [
            { id: 'fc', type: 'FC Start', time_sec: 480 },
            { id: 'drop', type: 'Drop', time_sec: 600, temp_c: 205 },
            { id: 'end', type: 'End', time_sec: 660 },
            { id: 'control', type: 'Control', time_sec: 60, applied_control: { heater: 40 }, virtual: { custom: '1' } },
        ],
        heater_events: [{ t: 80, bt: 160, heater: 35, trigger: 'time' }],
        ...patch,
    }) as RoastSessionWithRelations;

const point: TsvPoint = {
    t: 700,
    bt: 190.12,
    et: null,
    ror: 2.5,
    heater: 39,
    heaterSet: 40,
    fan: 0,
    drum: null,
    btRaw: 191,
    etRaw: null,
    rorEt: null,
    sensorTimestamp: 123,
    sensorClock: 'connection-1',
    extraReadings: [{ id: 'it', label: 'Inlet', unit: '°C', value: 210.5 }],
};
const batch = (patch: Partial<ExportBatch> = {}): ExportBatch => ({
    session: session(),
    curve: [point],
    bbp: [],
    ...patch,
});
const values = (data: ReturnType<typeof buildRoastWorkbook>[number]['data']) =>
    data.map((r) => r.map((c) => (c && typeof c === 'object' && 'value' in c ? c.value : c)));

describe('roast XLSX workbook', () => {
    beforeAll(async () => {
        await i18n.init({ lng: 'ko', resources: { ko: { translation: ko } } });
    });

    it('joins numeric batch summaries, every recorded curve sample and all event payloads by batch ID', () => {
        const sheets = buildRoastWorkbook([
            batch(),
            batch({ session: session({ id: 'batch-2', output_weight_grams: 8400, events: [], heater_events: null }) }),
        ]);
        expect(sheets.map((s) => s.sheet)).toEqual(['배치 요약', '곡선', '이벤트']);
        const [summary, curves, events] = sheets.map((s) => values(s.data));
        expect(summary[1].slice(0, 5)).toEqual(['batch-1', '2026-07-01T10:00:00Z', 'Ethiopia', 'Yirgacheffe', 'City+']);
        expect(summary[1].slice(6, 10)).toEqual([10, 8.5, 15, 'estimated']);
        expect(summary[2].slice(6, 10)).toEqual([10, 8.4, 16, 'measured']);
        expect(summary[1].slice(12, 19)).toEqual([600, '=SUM(A1:A2)', 'Morning', 9, 13, 120, 20]);
        expect(curves[1].slice(0, 11)).toEqual(['batch-1', 'roast', 700, 700, 190.12, null, 2.5, 39, 0, null, 40]);
        expect(curves[1][curves[1].length - 1]).toBe(210.5);
        expect(curves[2][0]).toBe('batch-2');
        expect(events).toHaveLength(6);
        expect(events[4][events[4].length - 1]).toContain('"applied_control":{"heater":40}');
        expect(events[5].slice(0, 6)).toEqual(['batch-1', 'heater_events', null, 'Heater', 80, 160]);
        expect(sheets[0].data[1][13]).toEqual({ type: String, value: '=SUM(A1:A2)' });
        expect(sheets[0].data[1][12]).toEqual({ type: Number, value: 600 });
    });

    it('preserves missing channels, marks absent recordings and keeps BBP archive and Charge clocks distinct', () => {
        const sheets = buildRoastWorkbook([
            batch({
                session: session({ tsv_path: null, bbp_tsv_path: 'bbp.tsv', events: [], heater_events: null }),
                curve: [],
                bbp: [
                    {
                        ...point,
                        t: 5,
                        bbpChargeOffsetSec: 30,
                        extraReadings: [{ id: 'it', label: 'Inlet', unit: '°C', value: null }],
                    },
                ],
            }),
        ]);
        const [summary, curves, events] = sheets.map((s) => values(s.data));
        expect(summary[1].slice(-4)).toEqual([0, 1, 'not recorded', 'recorded']);
        expect(curves[1].slice(0, 6)).toEqual(['batch-1', 'bbp', -25, 5, 190.12, null]);
        expect(curves[1][curves[1].length - 1]).toBeNull();
        expect(events).toHaveLength(1);
    });

    it('rejects Excel row overflow before serializing or truncating samples', () => {
        const curve = new Array<TsvPoint>(1_048_576);
        expect(() => buildRoastWorkbook([batch({ curve })])).toThrow(WorkbookRowLimitError);
    });

    it('exports Cropster provenance separately from First Crack batch numbers', () => {
        const [summary] = buildRoastWorkbook([
            batch({ session: session({ import_source: 'cropster', import_external_id: 'PR-123' }) }),
        ]).map((sheet) => values(sheet.data));
        expect(summary[0].slice(21, 23)).toEqual(['Import Source', 'Source Batch ID']);
        expect(summary[1].slice(21, 23)).toEqual(['cropster', 'PR-123']);
        expect(summary[1].slice(15, 17)).toEqual([9, 13]);
    });

    it('generates an actual ZIP-based XLSX file', async () => {
        const blob = await composeRoastWorkbook([batch()]);
        expect(blob.type).toBe('application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
        expect([...new Uint8Array(await blob.arrayBuffer()).slice(0, 4)]).toEqual([80, 75, 3, 4]);
    });
});

it('refuses more sensor columns than a sheet can hold and keeps the first of two equal readings', () => {
    const withSensors = (prefix: string, count: number) =>
        batch({
            curve: [
                {
                    ...point,
                    extraReadings: Array.from({ length: count }, (_, i) => ({
                        id: `${prefix}${i}`,
                        label: 'L',
                        unit: '',
                        value: i,
                    })),
                },
            ],
        });
    expect(() => buildRoastWorkbook(['a', 'b', 'c', 'd', 'e'].map((p) => withSensors(p, 60)))).not.toThrow();
    expect(() => buildRoastWorkbook(['a', 'b', 'c', 'd', 'e', 'f'].map((p) => withSensors(p, 60)))).toThrow(
        WorkbookRowLimitError,
    );
    const reading = { id: 'it', label: 'Inlet', unit: '°C' };
    const curves = values(
        buildRoastWorkbook([
            batch({
                curve: [
                    {
                        ...point,
                        extraReadings: [
                            { ...reading, value: 1 },
                            { ...reading, value: 2 },
                        ],
                    },
                ],
            }),
        ])[1].data,
    );
    expect(curves[1][curves[1].length - 1]).toBe(1);
});
