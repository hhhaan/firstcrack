import { beforeEach, expect, it, vi } from 'vitest';
import { readCropsterFile } from './readCropsterFile';

const native = vi.hoisted(() => ({ invoke: vi.fn(), isTauri: vi.fn() }));
vi.mock('@tauri-apps/api/core', () => native);
const magic = new Uint8Array([0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1]);
beforeEach(() => {
    vi.clearAllMocks();
    native.isTauri.mockReturnValue(true);
    native.invoke.mockResolvedValue({
        sheets: [
            {
                name: 'Summary',
                rows: [
                    ['Id-Tag', 'Date'],
                    ['PR-1', 45716],
                ],
            },
        ],
    });
});

it('validates XLS before calling the native decoder and converts its result', async () => {
    const batches = await readCropsterFile(new File([magic], 'history.xls'));
    expect(batches[0]).toMatchObject({ sourceId: 'PR-1', status: 'summary-only' });
    expect(native.invoke).toHaveBeenCalledWith('decode_cropster_workbook', { bytes: [...magic] });
    await expect(readCropsterFile(new File(['not xls'], 'history.xls'))).rejects.toMatchObject({ code: 'invalid-xls' });
    await expect(readCropsterFile(new File([magic], 'history.xlsx'))).rejects.toMatchObject({ code: 'invalid-xls' });
    expect(native.invoke).toHaveBeenCalledTimes(1);
});

it('rejects oversized and web-only imports with explicit codes', async () => {
    const oversized = new File([], 'history.xls');
    Object.defineProperty(oversized, 'size', { value: 21 * 1024 * 1024 });
    await expect(readCropsterFile(oversized)).rejects.toMatchObject({ code: 'file-too-large' });
    native.isTauri.mockReturnValue(false);
    await expect(readCropsterFile(new File([magic], 'history.xls'))).rejects.toMatchObject({
        code: 'desktop-required',
    });
    expect(native.invoke).not.toHaveBeenCalled();
});

it('returns a bounded parser error for corrupt native input', async () => {
    native.invoke.mockRejectedValue('invalid-data');
    await expect(readCropsterFile(new File([magic], 'history.xls'))).rejects.toMatchObject({ code: 'invalid-data' });
});
