import { fromDisplayTemp } from '@shared/lib/temperature';
import type {
    CropsterCell,
    CropsterImportErrorCode,
    CropsterImportedBatch,
    CropsterWorkbook,
} from '@shared/types/cropster-import';
import type { StoredRoastEvent } from '@shared/types/roast';
import { beanTemperatureLabels, exhaustTemperatureLabels, summaryLabels } from './cropster-labels';

export class CropsterImportError extends Error {
    constructor(
        public readonly code: CropsterImportErrorCode,
        message: string = code,
    ) {
        super(message);
        this.name = 'CropsterImportError';
    }
}

const fail = (code: CropsterImportErrorCode, detail: string): never => {
    throw new CropsterImportError(code, detail);
};
const text = (value: CropsterCell | undefined) => (typeof value === 'string' ? value.trim() : '');
const empty = (value: CropsterCell | undefined) => value == null || value === '';
const finite = (value: CropsterCell | undefined, field: string): number =>
    typeof value === 'number' && Number.isFinite(value) ? value : fail('invalid-data', field);
const optionalNumber = (value: CropsterCell | undefined, field: string) => (empty(value) ? null : finite(value, field));
const norm = (value: string) => value.normalize('NFKC').trim().toLowerCase();
const matches = (label: string, aliases: string[]) => aliases.some((alias) => norm(alias) === norm(label));
const celsiusUnit = (unit: string) => ['CELSIUS', '°C', 'C'].includes(unit);
const fahrenheitUnit = (unit: string) => ['FAHRENHEIT', '°F', 'F'].includes(unit);
const temperatureUnit = (unit: string) => celsiusUnit(unit) || fahrenheitUnit(unit);
const celsius = (value: number, unit: string) => fromDisplayTemp(value, fahrenheitUnit(unit) ? 'F' : 'C');

const seconds = (value: CropsterCell | undefined, field: string): number | null => {
    if (empty(value)) return null;
    if (typeof value === 'number') {
        if (!Number.isFinite(value) || value < 0 || value >= 1) return fail('invalid-data', field);
        return Math.round(value * 86_400_000) / 1000;
    }
    const parts = text(value).match(/^(?:(\d+):)?(\d{1,2}):(\d{2})(?:\.(\d+))?$/);
    if (!parts || Number(parts[3]) >= 60 || (parts[1] != null && Number(parts[2]) >= 60))
        return fail('invalid-data', field);
    return Number(parts[1] ?? 0) * 3600 + Number(parts[2]) * 60 + Number(parts[3]) + Number(`0.${parts[4] ?? 0}`);
};

const date = (value: CropsterCell | undefined, date1904: boolean): string | null => {
    if (empty(value)) return null;
    if (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value < 2_958_466) {
        const utc = new Date(Math.round((value - (date1904 ? 24_107 : 25_569)) * 86_400_000));
        // Cropster exports a wall clock without a zone; use this computer's local zone.
        const local = new Date(
            utc.getUTCFullYear(),
            utc.getUTCMonth(),
            utc.getUTCDate(),
            utc.getUTCHours(),
            utc.getUTCMinutes(),
            utc.getUTCSeconds(),
        );
        return local.toISOString();
    }
    if (
        typeof value === 'string' &&
        /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(value)
    ) {
        const parsed = new Date(value);
        if (Number.isFinite(parsed.getTime())) return parsed.toISOString();
    }
    return fail('invalid-data', 'date');
};

const weight = (value: CropsterCell | undefined, unit: CropsterCell | undefined, field: string) => {
    if (empty(value)) return null;
    const factors: Record<string, number> = { KG: 1000, G: 1, LBS: 453.59237, LB: 453.59237, OZ: 28.349523125 };
    const factor = factors[text(unit).toUpperCase()];
    const number = finite(value, field);
    if (number === 0) return 0;
    if (!factor || number < 0) return fail('invalid-data', field);
    return number * factor;
};

type Curve = {
    id: string;
    label: string;
    sourceUnit: string;
    unit: string;
    role: 'bt' | 'et' | null;
    values: Map<number, number>;
};
const eventLabels: Record<string, string[]> = {
    TP: [
        'Turning point',
        'Wendepunkt',
        'Point de balance',
        'Punto di flesso',
        'ターニングポイント',
        '터닝 포인트',
        'Temperatura de fondo',
        'Temperatura de fundo',
        'Поворотная точка',
        '回温点',
        '回温點',
    ],
    Yellow: summaryLabels.yellow,
    'FC Start': summaryLabels.firstCrack,
    'SC Start': ['Second crack'],
};
const gasLabels = ['Gas', 'Gaz', 'Gás', 'Газ', 'ガス', '火力', '가스'];
const airflowLabels = ['Airflow'];
const commentHeaders = [
    'Comment type',
    '备注类型',
    '備註類型',
    'Kommentartyp',
    'Type de commentaire',
    'Tipo commento',
    'コメントタイプ',
    '코멘트 타입',
    'Tipo de comentário',
    'Тип комментария',
    'Tipo de comentario',
];
const timeHeaders = [
    'Durata (s)',
    'Tempo (s)',
    'Temps (s)',
    'Tiempo(s)',
    'Time (s)',
    'Zeit (s)',
    'Время (с)',
    '時間（秒）',
    '次',
    '시간(초)',
];
const TSV_HEADER =
    'time\tbt\tet\tror\theater\tfan\tdrum\theater_set\tet_raw\tbt_raw\tror_et\tsensor_timestamp\tsensor_clock\textra_readings\n';

const curvesFrom = (sheets: CropsterWorkbook['sheets']): { curves: Curve[]; comments: CropsterCell[][] } => {
    const curves: Curve[] = [];
    let comments: CropsterCell[][] | null = null;
    for (const [index, sheet] of sheets.entries()) {
        const header = sheet.rows[0] ?? [];
        if (!matches(text(header[0]), timeHeaders)) return fail('unsupported-layout', `${sheet.name}: time unit`);
        if (matches(text(header[2]), commentHeaders)) {
            if (comments || header.length !== 4) return fail('unsupported-layout', sheet.name);
            comments = sheet.rows.slice(1).filter((row) => row.some((cell) => !empty(cell)));
            continue;
        }
        const unit = text(header[1])
            .match(/\(([^()]+)\)/)?.[1]
            .trim()
            .toUpperCase();
        const curveName =
            /^(?:Curve\s*-|Kurve\s*-|Courbe\s|Curva\s|カーブ\s*-|커브\s*-|Кривая\s*-|曲线\s*-|曲線\s*-)/i.test(
                sheet.name,
            );
        if (header.length !== 2 || !unit || !curveName || /PR-?\d+/i.test(sheet.name))
            return fail('unsupported-layout', sheet.name);
        const role = matches(sheet.name, beanTemperatureLabels)
            ? 'bt'
            : matches(sheet.name, exhaustTemperatureLabels) && !curves.some((curve) => curve.role === 'et')
              ? 'et'
              : null;
        if (role && !temperatureUnit(unit)) return fail('invalid-data', `${sheet.name}: temperature unit`);
        if (role === 'bt' && curves.some((curve) => curve.role === 'bt'))
            return fail('unsupported-layout', 'duplicate BT');
        const values = new Map<number, number>();
        for (const row of sheet.rows.slice(1)) {
            if (row.every(empty)) continue;
            if (row.length !== 2) return fail('invalid-data', sheet.name);
            const time = finite(row[0], `${sheet.name}: time`);
            const value = finite(row[1], `${sheet.name}: value`);
            if (values.has(time)) return fail('invalid-data', `${sheet.name}: duplicate time`);
            values.set(time, temperatureUnit(unit) ? celsius(value, unit) : value);
        }
        curves.push({
            id: `cropster-sheet-${index + 1}`,
            label: sheet.name,
            sourceUnit: unit,
            unit: temperatureUnit(unit) ? '°C' : unit,
            role,
            values,
        });
    }
    return { curves, comments: comments ?? [] };
};

const tsv = (curves: Curve[], times: number[], origin = 0, chargeOffset?: number): string => {
    const bt = curves.find((curve) => curve.role === 'bt');
    const et = curves.find((curve) => curve.role === 'et');
    const extra = curves.filter((curve) => curve.role == null);
    const metadata = curves.map(({ id, label, unit, sourceUnit, role }) => ({ id, label, unit, sourceUnit, role }));
    return (
        TSV_HEADER +
        (chargeOffset == null ? '' : `# bbp_charge_offset_sec\t${chargeOffset}\n`) +
        `# cropster_channels\t${JSON.stringify(metadata)}\n` +
        times
            .map((time) =>
                [
                    time - origin,
                    bt?.values.get(time),
                    et?.values.get(time) ?? '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    '',
                    JSON.stringify(
                        extra.map((curve) => ({
                            id: curve.id,
                            label: curve.label,
                            unit: curve.unit,
                            value: curve.values.get(time) ?? null,
                        })),
                    ),
                ].join('\t'),
            )
            .join('\n') +
        '\n'
    );
};

export const parseCropsterWorkbook = (workbook: CropsterWorkbook, fileName: string): CropsterImportedBatch[] => {
    const general = workbook.sheets[0];
    if (!general || general.rows.length < 2 || workbook.sheets.length > 64)
        return fail('unsupported-layout', 'summary');
    const header = general.rows[0];
    const columns = new Map<keyof typeof summaryLabels, number>();
    for (const [key, aliases] of Object.entries(summaryLabels)) {
        const indices = header.flatMap((cell, index) => (matches(text(cell), aliases) ? [index] : []));
        if (indices.length > 1) return fail('unsupported-layout', `duplicate header: ${key}`);
        if (indices.length === 1) columns.set(key as keyof typeof summaryLabels, indices[0]);
    }
    for (const field of ['sourceId', 'date'] as const) {
        if (!columns.has(field)) return fail('unsupported-layout', `missing header: ${field}`);
    }
    const rows = general.rows
        .slice(1)
        .map((row, index) => ({ row, index: index + 2 }))
        .filter(({ row }) => row.some((cell) => !empty(cell)));
    if (!rows.length || (rows.length > 1 && workbook.sheets.length > 1))
        return fail('unsupported-layout', 'multiple batches with unlinked sheets');
    const { curves, comments } = curvesFrom(workbook.sheets.slice(1));
    const bt = curves.find((curve) => curve.role === 'bt');
    if (curves.length && !bt) return fail('missing-bean-temperature', 'BT curve');
    const times = [...(bt?.values.keys() ?? [])].sort((a, b) => a - b);
    const roastTimes = times.filter((time) => time >= 0);
    const bbpTimes = times.filter((time) => time < 0);
    if (bt && !roastTimes.length) return fail('missing-roast-curve', 'no post-Charge BT samples');
    for (const curve of curves) {
        if ([...curve.values.keys()].some((time) => !bt?.values.has(time)))
            return fail('unsupported-layout', `${curve.label}: samples outside BT timeline`);
    }
    const seen = new Set<string>();
    return rows.map(({ row, index }) => {
        const get = (key: keyof typeof summaryLabels) => row[columns.get(key) ?? -1];
        const sourceId = text(get('sourceId'));
        if (!/^PR-?\d{1,20}$/.test(sourceId) || seen.has(sourceId))
            return fail('invalid-data', 'missing/duplicate PR identity');
        seen.add(sourceId);
        const name = text(get('name')) || sourceId;
        const beanLabel = text(get('greenLots')) || name;
        const roastedAt = date(get('date'), workbook.date1904 ?? false);
        const weightGrams = weight(get('weight'), get('weightUnit'), 'start weight');
        const outputWeightGrams = weight(get('outputWeight'), get('outputWeightUnit'), 'end weight');
        const durationSeconds = seconds(get('duration'), 'duration');
        const warnings = ['export-timezone-assumed-local'];
        if (!roastedAt) warnings.push('missing-roast-date');
        if (weightGrams == null || weightGrams <= 0) warnings.push('missing-start-weight');
        if (!bt) warnings.push('summary-only');
        const temp = (value: CropsterCell | undefined, field: string) => {
            const number = optionalNumber(value, field);
            return number == null || !bt ? null : celsius(number, bt.sourceUnit);
        };
        const events: StoredRoastEvent[] = comments.map((cells, i) => {
            if (cells.length !== 4) return fail('invalid-data', 'comment row');
            const [time, temperature, rawType, rawNote] = cells;
            const timeSec = finite(time, 'comment time');
            if ((!empty(rawType) && typeof rawType !== 'string') || (!empty(rawNote) && typeof rawNote !== 'string'))
                return fail('invalid-data', 'comment text');
            const sourceType = typeof rawType === 'string' ? rawType : '';
            const note = typeof rawNote === 'string' ? rawNote : '';
            const type = Object.entries(eventLabels).find(([, aliases]) => matches(sourceType, aliases))?.[0] ?? 'Note';
            const observation = matches(sourceType, gasLabels)
                ? { gas: note }
                : matches(sourceType, airflowLabels)
                  ? { airflow: note }
                  : {};
            return {
                id: `cropster-event-${i + 1}`,
                type,
                time_sec: timeSec,
                temp_c: temp(temperature, 'comment temperature'),
                note: type === 'Note' && sourceType ? `${sourceType}${note ? `: ${note}` : ''}` : note,
                ...observation,
                ...{
                    source_type: sourceType,
                    source_note: note,
                    source_temperature: temperature,
                    source_temperature_unit: bt?.sourceUnit ?? null,
                },
            };
        });
        const chargeTemp = temp(get('startTemperature'), 'start temperature');
        const dropTemp = temp(get('endTemperature'), 'end temperature');
        const summaryEvent = (type: string, time: number | null, temperature: number | null) => {
            if (time != null && !events.some((event) => event.type === type))
                events.push({
                    id: `cropster-summary-${type}`,
                    type,
                    time_sec: time,
                    temp_c: temperature,
                    note: '',
                    ...{ source: 'cropster-summary' },
                });
        };
        summaryEvent('Charge', 0, chargeTemp ?? bt?.values.get(0) ?? null);
        summaryEvent('Drop', durationSeconds, dropTemp);
        summaryEvent('FC Start', seconds(get('firstCrack'), 'first crack'), null);
        summaryEvent('Yellow', seconds(get('yellow'), 'color change'), null);
        events.sort((a, b) => a.time_sec - b.time_sec);
        const bbpSeconds = bbpTimes.length ? bbpTimes[bbpTimes.length - 1] - bbpTimes[0] : null;
        return {
            sourceId,
            fileName,
            status: bt ? 'curve-ready' : 'summary-only',
            name,
            beanLabel,
            roastedAt,
            weightGrams,
            outputWeightGrams,
            durationSeconds,
            events,
            tsv: bt ? tsv(curves, roastTimes) : null,
            bbpTsv: bbpTimes.length ? tsv(curves, bbpTimes, bbpTimes[0], -bbpTimes[0]) : null,
            bbpSeconds,
            warnings,
            provenance: {
                sheet: general.name,
                row: index,
                sourceId,
                summary: Object.fromEntries(header.map((cell, i) => [String(cell ?? ''), row[i] ?? null])),
            },
            session: {
                roasted_at: roastedAt,
                batch_name: name,
                bean_label: beanLabel,
                weight_grams: weightGrams,
                output_weight_grams: outputWeightGrams,
                duration_seconds: durationSeconds,
                charge_temp_celsius: chargeTemp,
                drop_temp_celsius: dropTemp,
                ambient_temp_celsius: temp(get('ambientTemperature'), 'ambient temperature'),
                ambient_humidity_pct: null,
                machine_name: text(get('machineName')) || null,
                notes: text(get('notes')) || null,
                bbp_seconds: bbpSeconds,
                events,
            },
        };
    });
};
