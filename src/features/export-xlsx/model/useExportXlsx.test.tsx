// @vitest-environment jsdom
import { fetchTsvFromR2 } from '@shared/lib/r2';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { WorkbookRowLimitError } from '../lib/workbook';
import { useExportXlsx } from './useExportXlsx';

const mocks = vi.hoisted(() => ({ download: vi.fn(), confirm: vi.fn(), toast: vi.fn(), capture: vi.fn() }));
const workbook = vi.hoisted(() => ({ start: vi.fn(), add: vi.fn(), finish: vi.fn(), close: vi.fn() }));
vi.mock('@shared/lib/download', () => ({ downloadBlob: mocks.download }));
vi.mock('@shared/lib/r2', () => ({ fetchTsvFromR2: vi.fn() }));
vi.mock('@shared/lib/logger', () => ({ logger: { capture: mocks.capture } }));
vi.mock('@shared/store/toast', () => ({ useToastStore: { getState: () => ({ show: mocks.toast }) } }));
vi.mock('@tauri-apps/api/path', () => ({
    downloadDir: async () => '/Downloads',
    join: async (...p: string[]) => p.join('/'),
}));
vi.mock('@tauri-apps/plugin-dialog', () => ({ confirm: mocks.confirm, message: vi.fn() }));
vi.mock('react-i18next', () => ({
    useTranslation: () => ({ t: (key: string, values?: unknown) => `${key}:${JSON.stringify(values)}` }),
}));
vi.mock('../lib/workbookWorker', () => ({ startWorkbook: workbook.start }));

let cleanup = () => {};
beforeEach(() => {
    vi.clearAllMocks();
    vi.mocked(fetchTsvFromR2).mockResolvedValue('time\tbt\tet\tror\theater\tfan\tdrum\n0\t200\t\t\t\t0\t\n');
    workbook.start.mockReturnValue(workbook);
    workbook.finish.mockResolvedValue(new Blob(['xlsx']));
});
afterEach(() => {
    cleanup();
    Reflect.deleteProperty(window, '__TAURI_INTERNALS__');
});

const session = (patch: Partial<RoastSessionWithRelations> = {}) =>
    ({
        id: 'batch-1',
        batch_name: 'Morning',
        tsv_path: 'batch.tsv',
        bbp_tsv_path: null,
        ...patch,
    }) as RoastSessionWithRelations;

const render = async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let latest!: ReturnType<typeof useExportXlsx>;
    const Probe = () => {
        latest = useExportXlsx();
        return null;
    };
    const root = createRoot(document.createElement('div'));
    cleanup = () => {
        act(() => root.unmount());
        client.clear();
    };
    await act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(Probe))));
    return {
        client,
        run: async (sessions: RoastSessionWithRelations[]) => act(async () => latest.exportSessions(sessions)),
    };
};

it('downloads one XLSX only after all real curves load and expires new bulk cache entries', async () => {
    const { client, run } = await render();
    await run([session(), session({ id: 'batch-2', tsv_path: null })]);
    expect(fetchTsvFromR2).toHaveBeenCalledExactlyOnceWith('batch.tsv');
    expect(workbook.add.mock.calls).toEqual([
        [
            {
                session: expect.objectContaining({ id: 'batch-1' }),
                curve: [expect.objectContaining({ bt: 200, et: null, fan: 0 })],
                bbp: [],
            },
        ],
        [{ session: expect.objectContaining({ id: 'batch-2' }), curve: [], bbp: [] }],
    ]);
    expect(workbook.finish).toHaveBeenCalledExactlyOnceWith({
        summary: 'history.xlsxSheets.summary:undefined',
        curves: 'history.xlsxSheets.curves:undefined',
        events: 'history.xlsxSheets.events:undefined',
    });
    expect(workbook.close).toHaveBeenCalledOnce();
    expect(mocks.download).toHaveBeenCalledWith(expect.any(Blob), expect.stringMatching(/^roast-history-.*\.xlsx$/));
    expect(client.getQueryCache().find({ queryKey: ['roast_curve', 'batch.tsv'] })?.gcTime).toBe(300000);
});

it('cancels before fetching or downloading on the desktop', async () => {
    Object.defineProperty(window, '__TAURI_INTERNALS__', { value: {}, configurable: true });
    mocks.confirm.mockResolvedValue(false);
    const { run } = await render();
    await run([session()]);
    expect(fetchTsvFromR2).not.toHaveBeenCalled();
    expect(workbook.start).not.toHaveBeenCalled();
    expect(mocks.download).not.toHaveBeenCalled();
});

it.each(['network failure', 'empty curve'])('aborts with the batch identity on %s', async (mode) => {
    if (mode === 'network failure') vi.mocked(fetchTsvFromR2).mockRejectedValue(new Error('offline'));
    else vi.mocked(fetchTsvFromR2).mockResolvedValue('time\tbt\n');
    const { run } = await render();
    await run([session()]);
    expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('Morning (batch-1)'), 'error');
    expect(workbook.finish).not.toHaveBeenCalled();
    expect(workbook.close).toHaveBeenCalledOnce();
    expect(mocks.download).not.toHaveBeenCalled();
    expect(mocks.capture).toHaveBeenCalledTimes(mode === 'network failure' ? 0 : 1);
});

it.each([
    ['a worker failure', new Error('Workbook worker failed to run'), 'history.exportXlsxFailed', 1],
    ['the Excel row limit', new WorkbookRowLimitError(), 'history.exportXlsxTooLarge', 0],
])('ends the export and tells the operator about %s', async (_name, error, text, captures) => {
    workbook.finish.mockRejectedValue(error);
    const { run } = await render();
    await run([session()]);
    expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining(text), 'error');
    expect(mocks.capture).toHaveBeenCalledTimes(captures);
    expect(workbook.close).toHaveBeenCalledOnce();
    expect(mocks.download).not.toHaveBeenCalled();
    // The button is usable again.
    workbook.finish.mockResolvedValue(new Blob(['xlsx']));
    await run([session()]);
    expect(mocks.download).toHaveBeenCalledOnce();
});

it('stops loading curves once the worker has failed, without blaming the batch', async () => {
    workbook.add.mockRejectedValueOnce(new Error('Workbook worker failed to run'));
    const { run } = await render();
    await run([session(), session({ id: 'batch-2', tsv_path: 'second.tsv' })]);
    expect(fetchTsvFromR2).toHaveBeenCalledExactlyOnceWith('batch.tsv');
    expect(workbook.finish).not.toHaveBeenCalled();
    expect(mocks.toast).toHaveBeenCalledWith(expect.stringContaining('history.exportXlsxFailed'), 'error');
});
