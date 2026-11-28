import type { CropsterWorkbook } from '@shared/types/cropster-import';
import { invoke, isTauri } from '@tauri-apps/api/core';
import { CropsterImportError, parseCropsterWorkbook } from '../lib/parseCropsterWorkbook';

export const readCropsterFile = async (file: File) => {
    if (file.size > 20 * 1024 * 1024) throw new CropsterImportError('file-too-large');
    const bytes = new Uint8Array(await file.arrayBuffer());
    const magic = [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1];
    if (!/\.xls$/i.test(file.name) || magic.some((value, index) => bytes[index] !== value))
        throw new CropsterImportError('invalid-xls');
    if (!isTauri()) throw new CropsterImportError('desktop-required');
    let workbook: CropsterWorkbook;
    try {
        workbook = await invoke<CropsterWorkbook>('decode_cropster_workbook', { bytes: Array.from(bytes) });
    } catch (error) {
        const code = String(error);
        if (
            code === 'invalid-xls' ||
            code === 'file-too-large' ||
            code === 'unsupported-layout' ||
            code === 'invalid-data'
        )
            throw new CropsterImportError(code);
        throw new CropsterImportError('decoder-unavailable');
    }
    return parseCropsterWorkbook(workbook, file.name);
};
