import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { parseTsv } from '@shared/lib/tsv';
import type { CropsterWorkbook } from '@shared/types/cropster-import';
import { describe, expect, it, vi } from 'vitest';
import { parseCropsterWorkbook } from './parseCropsterWorkbook';

vi.mock('@shared/lib/sentry', () => ({ reportTsvRestoreDroppedRows: vi.fn() }));

const workbook = (): CropsterWorkbook => ({
    sheets: [
        {
            name: 'Summary',
            rows: [
                [
                    'Id-Tag',
                    'Lot name',
                    'Profile',
                    'Green lots',
                    'Date',
                    'Start weight',
                    'Start weight unit',
                    'End weight',
                    'End weight unit',
                    'Duration',
                    'Start temp.',
                    'End temp.',
                ],
                [
                    'PR-2801',
                    'Test batch',
                    'Original profile',
                    '[PG-0034] Green coffee',
                    45716.347280092596,
                    6,
                    'KG',
                    5160,
                    'G',
                    579 / 86400,
                    181,
                    200.5,
                ],
            ],
        },
        {
            name: 'Comments',
            rows: [
                ['Time (s)', 'Temperature', 'Comment type', 'Comment'],
                [477, 192.8, 'First crack', null],
                [-10, 181, 'Gas', '25'],
            ],
        },
        {
            name: 'Curve - Bean temp.',
            rows: [
                ['Time (s)', 'Value (CELSIUS)'],
                [-268, 180],
                [-1, 181],
                [0, 181],
                [477, 192.8],
                [579, 200.5],
            ],
        },
        {
            name: 'Curve - Exhaust temp.',
            rows: [
                ['Time (s)', 'Value (FAHRENHEIT)'],
                [-268, 392],
                [0, 392],
                [579, 392],
            ],
        },
        {
            name: 'Curve - Gas',
            rows: [
                ['Time (s)', 'Value (PERCENT)'],
                [-268, 25],
                [0, 25],
                [477, 10],
            ],
        },
    ],
});
const parse = (book = workbook()) => parseCropsterWorkbook(book, 'test.xls');

describe('Cropster workbook conversion', () => {
    it('splits at Charge and retains the actual BBP boundary and independent units', () => {
        const batch = parse()[0];
        const roast = parseTsv(batch.tsv ?? '');
        const bbp = parseTsv(batch.bbpTsv ?? '');
        expect(roast.map((point) => point.t)).toEqual([0, 477, 579]);
        expect(bbp.map((point) => [point.t, point.bbpChargeOffsetSec])).toEqual([
            [0, 268],
            [267, 268],
        ]);
        expect(batch.bbpSeconds).toBe(267);
        expect(roast[0].et).toBeCloseTo(200);
        expect(roast[1].et).toBeNull();
        expect(roast[2].extraReadings?.[0]).toMatchObject({ unit: 'PERCENT', value: null });
        expect(batch.events.find((event) => event.type === 'FC Start')).toMatchObject({ time_sec: 477, temp_c: 192.8 });
        expect(batch.session).toMatchObject({ weight_grams: 6000, output_weight_grams: 5160, duration_seconds: 579 });
        expect(batch.beanLabel).toBe('[PG-0034] Green coffee');
        expect(batch.provenance.summary.Profile).toBe('Original profile');
        expect(batch.tsv).toContain('"sourceUnit":"FAHRENHEIT"');
        expect(roast.every((point) => point.heater == null && point.heaterSet == null && point.ror == null)).toBe(true);
    });

    it('keeps operator observations as notes without making replay commands', () => {
        const gas = parse()[0].events.find((event) => event.time_sec === -10);
        expect(gas).toMatchObject({ type: 'Note', gas: '25', note: 'Gas: 25', source_type: 'Gas', source_note: '25' });
        expect(gas).not.toHaveProperty('applied_control');
    });

    it('imports every recognized summary row, including more than 500 historical rows', () => {
        const book = workbook();
        book.sheets = book.sheets.slice(0, 1);
        const row = book.sheets[0].rows[1];
        book.sheets[0].rows = [
            book.sheets[0].rows[0],
            ...Array.from({ length: 501 }, (_, i) => [`PR-${i}`, ...row.slice(1)]),
        ];
        const batches = parse(book);
        expect(batches).toHaveLength(501);
        expect(batches[500]).toMatchObject({ sourceId: 'PR-500', status: 'summary-only', tsv: null, bbpTsv: null });
    });

    it('rejects multibatch workbooks with unlinked curves without returning a partial batch', () => {
        const book = workbook();
        book.sheets[0].rows.push(['PR-2802', ...book.sheets[0].rows[1].slice(1)]);
        expect(() => parse(book)).toThrow('multiple batches with unlinked sheets');
    });

    it.each([
        'missing-bt',
        'negative-only',
        'off-grid',
        'duplicate-time',
        'invalid-number',
        'unknown-sheet',
        'invalid-id',
    ])('rejects %s explicitly', (kind) => {
        const book = workbook();
        if (kind === 'missing-bt') book.sheets.splice(2, 1);
        if (kind === 'negative-only') book.sheets[2].rows = book.sheets[2].rows.slice(0, 3);
        if (kind === 'off-grid') book.sheets[4].rows.push([12.5, 20]);
        if (kind === 'duplicate-time') book.sheets[2].rows.push([0, 185]);
        if (kind === 'invalid-number') book.sheets[2].rows[1][1] = Number.NaN;
        if (kind === 'unknown-sheet') book.sheets.push({ name: 'Unknown batch', rows: [['PR-9999']] });
        if (kind === 'invalid-id') book.sheets[0].rows[1][0] = 'arbitrary string';
        expect(() => parse(book)).toThrow();
    });

    it('accepts selected-field summaries with omitted weights, name and duration', () => {
        const book: CropsterWorkbook = {
            sheets: [
                {
                    name: 'Summary',
                    rows: [
                        ['Id-Tag', 'Date'],
                        ['PR-42', 45716],
                    ],
                },
            ],
        };
        expect(parse(book)[0]).toMatchObject({
            sourceId: 'PR-42',
            name: 'PR-42',
            weightGrams: null,
            outputWeightGrams: null,
            durationSeconds: null,
            status: 'summary-only',
        });
        expect(parse(book)[0].warnings).toContain('missing-start-weight');
    });

    it('does not require a weight unit for an explicit source zero', () => {
        const book: CropsterWorkbook = {
            sheets: [
                {
                    name: 'Summary',
                    rows: [
                        ['Id-Tag', 'Date', 'Start weight'],
                        ['PR-42', 45716, 0],
                    ],
                },
            ],
        };
        expect(parse(book)[0].weightGrams).toBe(0);
        book.sheets[0].rows[1][2] = 5;
        expect(() => parse(book)).toThrow('start weight');
    });

    it('does not tie summary fields to a column count or position', () => {
        const book = workbook();
        book.sheets[0].rows = book.sheets[0].rows.map((row) => [...row].reverse());
        expect(parse(book)[0]).toMatchObject({ sourceId: 'PR-2801', weightGrams: 6000, durationSeconds: 579 });
    });

    it('supports the workbook 1904 date epoch without changing the wall clock', () => {
        const original = parse()[0].roastedAt;
        const book = workbook();
        book.date1904 = true;
        book.sheets[0].rows[1][4] = 45716.347280092596 - 1462;
        expect(parse(book)[0].roastedAt).toBe(original);
    });
});

const validationDir = process.env.CROPSTER_VALIDATION_DIR;
const nativeDir = validationDir ? join(validationDir, 'production-decoded') : '';
describe.skipIf(!validationDir || !existsSync(nativeDir))(
    'native binary XLS → production converter, 30 public files',
    () => {
        it('preserves every reading, source event, independent unit and BBP timestamp', () => {
            const files = readdirSync(nativeDir).filter((file) => file.endsWith('.json'));
            expect(files).toHaveLength(30);
            let readings = 0;
            let sourceEvents = 0;
            let points = 0;
            for (const file of files) {
                const book: CropsterWorkbook = JSON.parse(readFileSync(join(nativeDir, file), 'utf8'));
                const source = JSON.parse(
                    readFileSync(join(validationDir ?? '', 'converted', file.replace('.json', '.source.json')), 'utf8'),
                );
                const expected = JSON.parse(
                    readFileSync(
                        join(validationDir ?? '', 'converted', file.replace('.json', '.expected.json')),
                        'utf8',
                    ),
                );
                const batch = parseCropsterWorkbook(book, file.replace('.json', '.xls'))[0];
                const convertedDir = join(validationDir ?? '', 'production-converted');
                mkdirSync(convertedDir, { recursive: true });
                writeFileSync(join(convertedDir, file), JSON.stringify(batch, null, 2));
                expect(batch.weightGrams).toBeCloseTo(expected.metadata.start_weight_kg * 1000, 8);
                expect(batch.outputWeightGrams).toBeCloseTo(expected.metadata.end_weight_kg * 1000, 8);
                expect(batch.durationSeconds).toBe(expected.metadata.duration_sec);
                const bbp = parseTsv(batch.bbpTsv ?? '');
                const curve = [
                    ...bbp.map((point) => ({ ...point, t: point.t - (point.bbpChargeOffsetSec ?? 0) })),
                    ...parseTsv(batch.tsv ?? ''),
                ];
                points += curve.length;
                const metadataLine = batch.tsv?.split('\n').find((line) => line.startsWith('# cropster_channels\t'));
                const channels: { label: string; role: string | null }[] = metadataLine
                    ? JSON.parse(metadataLine.slice('# cropster_channels\t'.length))
                    : [];
                for (const sheet of source.sheets.slice(2)) {
                    const unit = sheet.rows[0][1].match(/\(([^)]+)\)/)[1];
                    const expectedCurve = channels.find((channel) => channel.label === sheet.name);
                    if (!expectedCurve) throw new Error(`Missing source channel: ${sheet.name}`);
                    for (const [time, value] of sheet.rows.slice(1)) {
                        const point = curve.find((point) => point.t === time);
                        expect(point, `${file}/${sheet.name}/${time}`).toBeDefined();
                        const reading =
                            expectedCurve.role === 'bt'
                                ? point?.bt
                                : expectedCurve.role === 'et'
                                  ? point?.et
                                  : point?.extraReadings?.find((reading) => reading.label === sheet.name)?.value;
                        expect(reading, `${file}/${sheet.name}/${time}/${expectedCurve.role}`).toBeCloseTo(
                            unit === 'FAHRENHEIT' ? ((value - 32) * 5) / 9 : value,
                            9,
                        );
                        readings++;
                    }
                }
                const actualEvents = batch.events.filter((event) => 'source_type' in event);
                expect(actualEvents).toHaveLength(expected.events.length);
                sourceEvents += actualEvents.length;
                for (const event of expected.events)
                    expect(actualEvents).toContainEqual(
                        expect.objectContaining({
                            time_sec: event.time_sec,
                            source_type: event.source_type,
                            source_note: event.note,
                            temp_c: event.temp_c,
                        }),
                    );
                if (file.includes('2801_ko')) {
                    expect(bbp).toHaveLength(268);
                    expect(parseTsv(batch.tsv ?? '')).toHaveLength(580);
                    expect(bbp[0]).toMatchObject({ t: 0, bbpChargeOffsetSec: 268 });
                    expect(batch.bbpSeconds).toBe(267);
                    expect(batch.events.find((event) => event.type === 'FC Start')).toMatchObject({
                        time_sec: 477,
                        temp_c: 192.8,
                    });
                }
            }
            expect({ readings, sourceEvents, points }).toEqual({ readings: 108081, sourceEvents: 105, points: 15812 });
        });
    },
);
