import { reportTsvRestoreDroppedRows } from '@shared/lib/sentry';
import type { ExtraSensorReading, TemperatureProcessing } from '@shared/types/sidecar';
import { z } from 'zod';

/**
 * Largest curve file. The upload function uses the same limit. A sample row is up to about 1,500 bytes (Aillio R2
 * with 18 extra readings), so this holds the longest recordable roast, 100 minutes, at the fastest 500 ms rate.
 */
export const MAX_CURVE_BYTES = 20 * 1024 * 1024;
/** Over 4 hours at the fastest 500 ms rate and 8 at the default 1 s, far above any roast or 30-minute BBP. */
export const MAX_CURVE_ROWS = 30_000;
/** Machines report up to 18 extra readings. A Cropster import has up to 64 sheets, each one curve. */
export const MAX_EXTRA_SENSORS = 64;

const processingSchema: z.ZodType<TemperatureProcessing> = z.object({
    read_units: z
        .object({
            heater: z.enum(['', '%', 'Pa', 'Hz', 'RPM']).optional(),
            fan: z.enum(['', '%', 'Pa', 'Hz', 'RPM']).optional(),
            drum: z.enum(['', '%', 'Pa', 'Hz', 'RPM']).optional(),
        })
        .optional(),
    algorithm_version: z.string().min(1).max(200),
    temperature_unit: z.literal('C'),
    ror_unit: z.literal('C/min'),
    timestamp_clock: z.literal('sidecar-monotonic-seconds'),
    display_ema_alpha: z.number().positive().max(1),
    et_display_ema_alpha: z.number().positive().max(1).optional(),
    ror_ema_alpha: z.number().positive().max(1),
    et_ror_ema_alpha: z.number().positive().max(1).optional(),
    ror_window_sec: z.number().finite().positive(),
    ror_warmup_reads: z.number().int().nonnegative(),
});

const extraReadingsSchema: z.ZodType<ExtraSensorReading[]> = z.array(
    z.object({
        id: z.string().max(200),
        label: z.string().max(200),
        unit: z.string().max(200),
        value: z.number().finite().nullable(),
    }),
);

export interface TsvPoint {
    t: number;
    /** Optional BBP archive boundary; absent on legacy files. */
    bbpChargeOffsetSec?: number;
    bt: number;
    et: number | null;
    ror: number | null;
    heater: number | null;
    fan: number | null;
    drum: number | null;
    /** 사이드카가 쓴 heater 세트포인트(8열). 열이 생기기 전 기록에는 없다 */
    heaterSet?: number | null;
    /** 평활화 전 ET(9열). 차트·감지는 `et`를 쓴다. 열이 생기기 전 기록에는 없다 */
    etRaw?: number | null;
    /** 평활화 전 BT(10열). 차트는 `bt`를 쓴다. 구 기록에는 없다 */
    btRaw?: number | null;
    /** 사이드카가 계산한 ET RoR(11열). 구 기록에는 없다 */
    rorEt?: number | null;
    /** Sidecar monotonic sample time (seconds), unrelated to Charge-relative t. */
    sensorTimestamp?: number | null;
    /** Clock/connection segment; timestamps must not be compared across segments. */
    sensorClock?: string | null;
    processing?: TemperatureProcessing;
    extraReadings?: ExtraSensorReading[];
}

const optionalCol = (raw: string | undefined): number | null => {
    if (!raw) return null;
    const n = parseFloat(raw);
    return Number.isFinite(n) ? n : null;
};

/** `sensors` collects the distinct sensors of the file: each one becomes a chart channel and an export column. */
const extraReadingsCol = (raw: string, sensors: Set<string>): ExtraSensorReading[] | undefined => {
    try {
        const json: unknown = JSON.parse(raw);
        // Checked before zod, which would collect an issue for every invalid element.
        if (!Array.isArray(json) || json.length > MAX_EXTRA_SENSORS) return undefined;
        const parsed = extraReadingsSchema.safeParse(json);
        if (!parsed.success) return undefined;
        const added = new Set<string>();
        for (const { id, label, unit } of parsed.data) {
            const key = JSON.stringify([id, label, unit]);
            if (!sensors.has(key)) added.add(key);
        }
        if (sensors.size + added.size > MAX_EXTRA_SENSORS) return undefined;
        for (const key of added) sensors.add(key);
        return parsed.data;
    } catch {
        return undefined;
    }
};

// TSV 형식 (useSidecarPolling.ts:21):
// time\tbt\tet\tror\theater\tfan\tdrum\theater_set\tet_raw\tbt_raw\tror_et\tsensor_timestamp\tsensor_clock\textra_readings
// 8열 이후는 선택. '# processing\tJSON' 행은 이후 표본의 계산 설정이다.
// t는 charge 시점(=0) 기준 post-charge 상대 시간(초).
export const parseTsv = (text: string): TsvPoint[] => {
    // Any workspace member can replace a curve file. Fail instead of cutting it, so a partial curve never looks whole.
    if (text.length > MAX_CURVE_BYTES) throw new Error('Curve file is too large');
    const lines = text.split('\n');
    const points: TsvPoint[] = [];
    let processing: TemperatureProcessing | undefined;
    let bbpChargeOffsetSec: number | undefined;
    let droppedExtraReadings = 0;
    const sensors = new Set<string>();
    for (let i = 1; i < lines.length; i++) {
        const line = lines[i].replace(/\r$/, '');
        if (!line) continue;
        if (line.startsWith('# bbp_charge_offset_sec\t')) {
            const value = Number(line.slice('# bbp_charge_offset_sec\t'.length));
            if (line.slice('# bbp_charge_offset_sec\t'.length).trim() && Number.isFinite(value) && value >= 0)
                bbpChargeOffsetSec = value;
            continue;
        }
        if (line.startsWith('# processing\t')) {
            processing = undefined;
            try {
                const parsed = processingSchema.safeParse(JSON.parse(line.slice('# processing\t'.length)));
                if (parsed.success) processing = parsed.data;
            } catch {
                /* Malformed metadata must not discard valid temperature samples. */
            }
            continue;
        }
        const cols = line.split('\t');
        if (cols.length < 2) continue;
        const t = parseFloat(cols[0]);
        const bt = parseFloat(cols[1]);
        if (!Number.isFinite(t) || !Number.isFinite(bt)) continue;
        if (points.length >= MAX_CURVE_ROWS) throw new Error('Curve file has too many samples');
        const extraReadings = cols[13] ? extraReadingsCol(cols[13], sensors) : undefined;
        if (cols[13] && !extraReadings) droppedExtraReadings += 1;
        points.push({
            t,
            bt,
            ...(bbpChargeOffsetSec !== undefined ? { bbpChargeOffsetSec } : {}),
            et: optionalCol(cols[2]),
            ror: optionalCol(cols[3]),
            heater: optionalCol(cols[4]),
            fan: optionalCol(cols[5]),
            drum: optionalCol(cols[6]),
            heaterSet: optionalCol(cols[7]),
            etRaw: optionalCol(cols[8]),
            btRaw: optionalCol(cols[9]),
            rorEt: optionalCol(cols[10]),
            sensorTimestamp: optionalCol(cols[11]),
            sensorClock: /^[a-f0-9]{32}:\d+$/.test(cols[12] ?? '') ? cols[12] : null,
            ...(extraReadings !== undefined ? { extraReadings } : {}),
            ...(processing ? { processing } : {}),
        });
    }
    reportTsvRestoreDroppedRows(droppedExtraReadings);
    return points;
};
