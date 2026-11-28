import type { StoredRoastEvent } from './roast';

export type CropsterCell = string | number | boolean | null;
export interface CropsterWorkbook {
    sheets: { name: string; rows: CropsterCell[][] }[];
    date1904?: boolean;
}

export type CropsterImportErrorCode =
    | 'desktop-required'
    | 'decoder-unavailable'
    | 'file-too-large'
    | 'invalid-xls'
    | 'unsupported-layout'
    | 'invalid-data'
    | 'missing-bean-temperature'
    | 'missing-roast-curve';

export interface CropsterImportedBatch {
    sourceId: string;
    fileName: string;
    status: 'curve-ready' | 'summary-only';
    name: string;
    beanLabel: string;
    roastedAt: string | null;
    weightGrams: number | null;
    outputWeightGrams: number | null;
    durationSeconds: number | null;
    events: StoredRoastEvent[];
    tsv: string | null;
    bbpTsv: string | null;
    bbpSeconds: number | null;
    warnings: string[];
    provenance: { sheet: string; row: number; sourceId: string; summary: Record<string, CropsterCell> };
    session: {
        roasted_at: string | null;
        batch_name: string;
        bean_label: string;
        weight_grams: number | null;
        output_weight_grams: number | null;
        duration_seconds: number | null;
        charge_temp_celsius: number | null;
        drop_temp_celsius: number | null;
        ambient_temp_celsius: number | null;
        ambient_humidity_pct: null;
        machine_name: string | null;
        notes: string | null;
        bbp_seconds: number | null;
        events: StoredRoastEvent[];
    };
}
