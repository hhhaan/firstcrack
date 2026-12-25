import {
    parseStoredRoastEvents,
    sessionDropTime,
    storedEventsToControlChanges,
} from '@features/active-roast/lib/serialize-roast-events';
import { holdControlSamples } from '@features/active-roast/lib/virtual-controls';
import { editedHeatSet, withEditedHeaterLog } from '@features/machine-control/lib/heater-events';
import { combineBbpCurve, curveThroughDrop } from '@shared/lib/roast-curve';
import type { TsvPoint } from '@shared/lib/tsv';
import type { StoredRoastEvent } from '@shared/types/roast';

/** The saved roast a curve belongs to. */
export type SavedCurveRecord = {
    events?: unknown;
    duration_seconds?: number | null;
    heater_events?: unknown;
};

export type SavedCurveInput = {
    /** Stored samples (R2 TSV). They are never changed; only what is drawn is. */
    points: TsvPoint[];
    /** Null = a synthetic curve with no record behind it: drawn as given. */
    record: SavedCurveRecord | null;
    /** Join these BBP samples before Charge. Omit to draw the roast alone. */
    bbp?: { points: TsvPoint[]; seconds?: number | null };
    /** Replace the recorded Heat set with the record's edited heat plan. */
    editedHeat?: boolean;
};

export type SavedCurve = {
    points: TsvPoint[];
    bbpRange: { start: number; end: number } | undefined;
    /** Heat set per drawn sample, parallel to `points`. */
    heatSet: (number | null)[];
};

/**
 * The BBP file has no Heat set column, so BBP samples take the last acknowledged app write.
 * Samples before the first write stay empty. A roast without any Heat set is left alone: PDF
 * would otherwise swap its measured heat line for a BBP-only one.
 */
const withBbpHeatSet = (points: TsvPoint[], heatSet: (number | null)[], events: unknown): (number | null)[] => {
    if (!points.some((point) => point.t < 0) || !points.some((point, i) => point.t >= 0 && heatSet[i] != null))
        return heatSet;
    const held = holdControlSamples(
        points.map((point) => point.t),
        storedEventsToControlChanges(parseStoredRoastEvents(events)),
        'heater',
    );
    return heatSet.map((value, i) => (points[i].t < 0 ? (value ?? held[i]) : value));
};

/**
 * Displayed roast curve of a saved roast. Order matters:
 * 1. cut at the End mark, else Drop, so samples after a mark moved earlier are not drawn;
 * 2. join BBP before Charge;
 * 3. overlay the edited heat plan on [0, Drop mark, else duration);
 * 4. fill the Heat set of BBP samples from the recorded app writes.
 * The cut and the Heat set end use different marks on purpose.
 */
export const savedRoastCurve = ({ points, record, bbp, editedHeat = false }: SavedCurveInput): SavedCurve => {
    const cut = record ? curveThroughDrop(points, record.events) : points;
    const joined = bbp ? combineBbpCurve(cut, bbp.points, bbp.seconds) : { points: cut, bbpRange: undefined };
    const edited =
        editedHeat && record
            ? editedHeatSet(
                  joined.points,
                  sessionDropTime({ events: record.events, duration_seconds: record.duration_seconds ?? null }),
                  record.heater_events,
              )
            : null;
    return {
        points: joined.points,
        bbpRange: joined.bbpRange,
        heatSet: withBbpHeatSet(
            joined.points,
            edited ?? joined.points.map((point) => point.heaterSet ?? null),
            record?.events,
        ),
    };
};

/** The record's events as drawn: Heater rows after Charge come from the edited heat plan. */
export const savedRoastEvents = (record: SavedCurveRecord, heaterUnit: string): StoredRoastEvent[] =>
    withEditedHeaterLog(parseStoredRoastEvents(record.events), record.heater_events, heaterUnit);
