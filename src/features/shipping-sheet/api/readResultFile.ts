import { decodeCsvBytes, parseCsv } from '@shared/lib/shipping-sheet/sheet';
import { readXlsxRows } from '@shared/lib/shipping-sheet/xlsx-read';
import { invoke, isTauri } from '@tauri-apps/api/core';

export class ResultFileError extends Error {
    constructor(readonly code: 'too_large' | 'unsupported' | 'unreadable' | 'desktop_required') {
        super(code);
    }
}

const XLS_MAGIC = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];

/** Carrier result file (.xlsx, .xls or .csv) → first sheet as rows of cells. */
export const readResultFile = async (file: File): Promise<unknown[][]> => {
    if (file.size > 20 * 1024 * 1024) throw new ResultFileError('too_large');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const name = file.name.toLowerCase();
    try {
        if (name.endsWith('.csv')) return parseCsv(decodeCsvBytes(bytes));
        if (name.endsWith('.xlsx')) return await readXlsxRows(bytes);
        if (name.endsWith('.xls') && XLS_MAGIC.every((v, i) => bytes[i] === v)) {
            if (!isTauri()) throw new ResultFileError('desktop_required');
            // The native .xls decoder is generic (first written for Cropster); only the first sheet is used.
            const book = await invoke<{ sheets: { rows: unknown[][] }[] }>('decode_cropster_workbook', {
                bytes: Array.from(bytes),
            });
            return book.sheets[0]?.rows ?? [];
        }
    } catch (e) {
        if (e instanceof ResultFileError) throw e;
        throw new ResultFileError('unreadable');
    }
    throw new ResultFileError('unsupported');
};
