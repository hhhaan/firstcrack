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

it.each(['invalid-xls', 'file-too-large', 'unsupported-layout', 'invalid-data'])(
    'preserves native decoder error %s',
    async (code) => {
        native.invoke.mockRejectedValue(code);
        await expect(readCropsterFile(new File([magic], 'history.xls'))).rejects.toMatchObject({ code });
    },
);

it.each([
    'decode_cropster_workbook not allowed',
    'Command decode_cropster_workbook not found',
    new Error('IPC failed'),
])('reports an unavailable app decoder without blaming the file (%s)', async (error) => {
    native.invoke.mockRejectedValue(error);
    await expect(readCropsterFile(new File([magic], 'history.xls'))).rejects.toMatchObject({
        code: 'decoder-unavailable',
    });
});
