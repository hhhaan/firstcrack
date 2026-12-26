import { i18n } from '@shared/i18n';
import { sessionRoastMetrics } from '@shared/lib/roast-delta';
import { computeRoastWeights } from '@shared/lib/roastWeight';
import { sessionBeanName } from '@shared/lib/sessionBeanName';
import { sessionDistinctTitle } from '@shared/lib/sessionRoastTitle';
import type { TsvPoint } from '@shared/lib/tsv';
import type { Json, RoastSessionWithRelations } from '@shared/types/database.types';
import type { Row, Sheet } from 'write-excel-file/browser';

export class WorkbookRowLimitError extends Error {}

/** Every sample writes a cell per sensor column. One machine adds at most 18, a Cropster import a few dozen. */
const MAX_EXTRA_COLUMNS = 300;
const MAX_EXTRA_CELLS = 20_000_000;

const sensorKey = (sensor: { id: string; label: string; unit: string }) =>
    JSON.stringify([sensor.id, sensor.label, sensor.unit]);

export type ExportBatch = { session: RoastSessionWithRelations; curve: TsvPoint[]; bbp: TsvPoint[] };

const row = (values: (string | number | null | undefined)[]): Row =>
    values.map((value) =>
        value == null || (typeof value === 'number' && !Number.isFinite(value))
            ? null
            : typeof value === 'number'
              ? { type: Number, value }
              : { type: String, value },
    );

const jsonRows = (value: Json | undefined) =>
    Array.isArray(value)
        ? value.filter((item): item is { [key: string]: Json | undefined } =>
              Boolean(item && typeof item === 'object' && !Array.isArray(item)),
          )
        : [];

const scalar = (value: Json | undefined) => (typeof value === 'string' || typeof value === 'number' ? value : null);

export const buildRoastWorkbook = (batches: ExportBatch[]): Sheet<Blob>[] => {
    const curveCount = batches.reduce((sum, batch) => sum + batch.curve.length + batch.bbp.length, 0);
    const eventCount = batches.reduce(
        (sum, { session }) => sum + jsonRows(session.events).length + jsonRows(session.heater_events).length,
        0,
    );
    if (Math.max(batches.length, curveCount, eventCount) > 1_048_575) throw new WorkbookRowLimitError();
    const extraColumns = new Map<string, string>();
    for (const { curve, bbp } of batches) {
        for (const point of [...curve, ...bbp]) {
            for (const sensor of point.extraReadings ?? []) {
                const key = sensorKey(sensor);
                if (extraColumns.has(key)) continue;
                extraColumns.set(key, `${sensor.label} [${sensor.id}]${sensor.unit ? ` (${sensor.unit})` : ''}`);
                if (extraColumns.size > MAX_EXTRA_COLUMNS || extraColumns.size * curveCount > MAX_EXTRA_CELLS)
                    throw new WorkbookRowLimitError();
            }
        }
    }
    const summary = [
        row([
            'Batch ID',
            'Date',
            'Bean',
            'Origin',
            'Profile',
            'Green (g)',
            'Input (kg)',
            'Output (kg)',
            'Loss Rate (%)',
            'Loss Basis',
            'Roast Level',
            'Drop Temp (°C)',
            'Duration (s)',
            'Notes',
            'Roast Title',
            'Profile Batch Number',
            'Total Batch Number',
            'Development (s)',
            'DTR (%)',
            'Charge Temp (°C)',
            'Machine',
            'Import Source',
            'Source Batch ID',
            'Curve Samples',
            'BBP Samples',
            'Curve Status',
            'BBP Status',
        ]),
    ];
    const curves = [
        row([
            'Batch ID',
            'Track',
            'Time from Charge (s)',
            'Archive Time (s)',
            'BT (°C)',
            'ET (°C)',
            'BT RoR (°C/min)',
            'Heat Feedback',
            'Fan',
            'Drum',
            'Heat Set',
            'ET Probe Measurement (°C)',
            'BT Probe Measurement (°C)',
            'ET RoR (°C/min)',
            'Sensor Timestamp (s)',
            'Sensor Clock',
            'Processing (JSON)',
            'BBP Charge Offset (s)',
            ...extraColumns.values(),
        ]),
    ];
    const events = [
        row([
            'Batch ID',
            'Source',
            'Event ID',
            'Type',
            'Time (s)',
            'BT (°C)',
            'Note',
            'Gas',
            'Airflow',
            'Drum',
            'Heat Set',
            'Trigger',
            'Payload (JSON)',
        ]),
    ];

    for (const { session: s, curve, bbp } of batches) {
        const weights = computeRoastWeights(s.weight_grams, s.output_weight_grams, s.roast_level);
        const metrics = sessionRoastMetrics(s);
        summary.push(
            row([
                s.id,
                s.roasted_at,
                sessionBeanName(s),
                s.beans?.origin,
                s.roast_profiles?.name,
                s.weight_grams,
                weights.inputKg,
                weights.outputKg,
                weights.lossRate,
                weights.measured ? 'measured' : 'estimated',
                s.roast_level,
                s.drop_temp_celsius,
                metrics.roastDurationSec,
                s.notes,
                sessionDistinctTitle(s),
                s.profile_batch_number,
                s.total_batch_number,
                metrics.devTimeSec,
                metrics.dtrPct,
                s.charge_temp_celsius,
                s.machine_name,
                s.import_source,
                s.import_external_id,
                curve.length,
                bbp.length,
                s.tsv_path ? 'recorded' : 'not recorded',
                s.bbp_tsv_path ? 'recorded' : 'not recorded',
            ]),
        );
        const bbpOffset = bbp[0]?.bbpChargeOffsetSec ?? bbp.reduce((max, p) => Math.max(max, p.t), s.bbp_seconds ?? 0);
        // Preserve every archived sample alongside its Charge-relative time.
        for (const [track, points] of [
            ['roast', curve],
            ['bbp', bbp],
        ] as const) {
            for (const p of points) {
                const extras = new Map<string, number | null>();
                for (const sensor of p.extraReadings ?? []) {
                    const key = sensorKey(sensor);
                    if (!extras.has(key)) extras.set(key, sensor.value);
                }
                curves.push(
                    row([
                        s.id,
                        track,
                        track === 'bbp' ? p.t - bbpOffset : p.t,
                        p.t,
                        p.bt,
                        p.et,
                        p.ror,
                        p.heater,
                        p.fan,
                        p.drum,
                        p.heaterSet,
                        p.etRaw,
                        p.btRaw,
                        p.rorEt,
                        p.sensorTimestamp,
                        p.sensorClock,
                        p.processing ? JSON.stringify(p.processing) : null,
                        p.bbpChargeOffsetSec,
                        ...[...extraColumns.keys()].map((key) => extras.get(key)),
                    ]),
                );
            }
        }
        // Keep saved heat edits separate from the originally recorded log and Heat Set samples.
        for (const [source, values] of [
            ['events', s.events],
            ['heater_events', s.heater_events],
        ] as const) {
            for (const e of jsonRows(values))
                events.push(
                    row([
                        s.id,
                        source,
                        scalar(e.id),
                        source === 'events' ? scalar(e.type) : 'Heater',
                        scalar(source === 'events' ? e.time_sec : e.t),
                        scalar(source === 'events' ? e.temp_c : e.bt),
                        scalar(e.note),
                        scalar(e.gas),
                        scalar(e.airflow),
                        scalar(e.drum),
                        scalar(e.heater),
                        scalar(e.trigger),
                        JSON.stringify(e),
                    ]),
                );
        }
    }

    return [
        { sheet: i18n.t('history.xlsxSheets.summary'), data: summary },
        { sheet: i18n.t('history.xlsxSheets.curves'), data: curves },
        { sheet: i18n.t('history.xlsxSheets.events'), data: events },
    ];
};

export const composeRoastWorkbook = async (batches: ExportBatch[]): Promise<Blob> => {
    const { default: writeXlsxFile } = await import('write-excel-file/browser');
    return writeXlsxFile(buildRoastWorkbook(batches)).toBlob();
};
