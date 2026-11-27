// @vitest-environment jsdom
import type { CropsterImportedBatch } from '@shared/types/cropster-import';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { useCropsterImport } from './useCropsterImport';

const mocks = vi.hoisted(() => ({ read: vi.fn(), save: vi.fn(), invalidate: vi.fn(), matches: vi.fn() }));
vi.mock('../api/readCropsterFile', () => ({ readCropsterFile: mocks.read }));
vi.mock('@entities/roast', () => ({
    importCropsterRoast: mocks.save,
    invalidateRoastSessionQueries: mocks.invalidate,
    fetchCropsterImportMatches: mocks.matches,
    roastSessionKeys: { all: (owner: string) => ['roast_sessions', owner] },
}));

const batch = (sourceId: string): CropsterImportedBatch => ({
    sourceId,
    fileName: 'cropster.xls',
    status: 'curve-ready',
    name: sourceId,
    beanLabel: 'Coffee',
    roastedAt: '2026-01-01T10:00:00+09:00',
    weightGrams: 1000,
    outputWeightGrams: 850,
    durationSeconds: 600,
    events: [],
    tsv: 'real curve',
    bbpTsv: 'real bbp',
    bbpSeconds: 60,
    warnings: [],
    provenance: { sheet: 'Roasts', row: 2, sourceId, summary: {} },
    session: {
        roasted_at: '2026-01-01T10:00:00+09:00',
        batch_name: sourceId,
        bean_label: 'Coffee',
        weight_grams: 1000,
        output_weight_grams: 850,
        duration_seconds: 600,
        charge_temp_celsius: 200,
        drop_temp_celsius: 200,
        ambient_temp_celsius: null,
        ambient_humidity_pct: null,
        machine_name: null,
        notes: null,
        bbp_seconds: 60,
        events: [],
    },
});
const deferred = <T,>() => {
    let resolve!: (value: T) => void;
    const promise = new Promise<T>((done) => {
        resolve = done;
    });
    return { promise, resolve };
};
let cleanup = () => {};
beforeEach(() => {
    vi.clearAllMocks();
    mocks.matches.mockResolvedValue([]);
    mocks.invalidate.mockResolvedValue(undefined);
    mocks.save.mockResolvedValue({ sessionId: 'saved', status: 'imported' });
});
afterEach(() => cleanup());

const render = async () => {
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    let owner = 'workspace-a';
    let canWrite = true;
    let latest!: ReturnType<typeof useCropsterImport>;
    const Probe = () => {
        latest = useCropsterImport(owner, canWrite);
        return null;
    };
    const root = createRoot(document.createElement('div'));
    const paint = async () =>
        act(async () => root.render(createElement(QueryClientProvider, { client }, createElement(Probe))));
    cleanup = () => {
        act(() => root.unmount());
        client.clear();
    };
    await paint();
    return {
        get state() {
            return latest;
        },
        setWorkspace: async (next: string, writable = true) => {
            owner = next;
            canWrite = writable;
            await paint();
        },
    };
};

it('keeps lightweight preview, imports sequentially, retains failures and retries only the failed batch', async () => {
    const first = batch('PR-1');
    const second = batch('PR-2');
    mocks.read.mockResolvedValue([first, second]);
    const app = await render();
    await act(async () => app.state.readFiles([new File(['xls'], 'cropster.xls')]));
    expect(app.state.rows).toHaveLength(2);
    expect(app.state.rows[0].batch).not.toHaveProperty('tsv');
    expect(app.state.rows[0].batch).not.toHaveProperty('session');
    expect(app.state.rows[0].hasBbp).toBe(true);
    const firstSave = deferred<{ sessionId: string; status: 'imported' }>();
    mocks.save.mockImplementationOnce(() => firstSave.promise).mockRejectedValueOnce(new Error('R2 offline'));
    let running!: Promise<void>;
    await act(async () => {
        running = app.state.importRows();
        await Promise.resolve();
    });
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.save).toHaveBeenCalledWith('workspace-a', first);
    await act(async () => {
        firstSave.resolve({ sessionId: 'saved', status: 'imported' });
        await running;
    });
    expect(app.state.rows.map((row) => row.state.status)).toEqual(['imported', 'failed']);
    expect(mocks.invalidate).toHaveBeenLastCalledWith(expect.any(QueryClient), 'workspace-a');
    mocks.save.mockResolvedValueOnce({ sessionId: 'saved-2', status: 'enriched' });
    await act(async () => app.state.importRows());
    expect(mocks.save).toHaveBeenCalledTimes(3);
    expect(mocks.save).toHaveBeenLastCalledWith('workspace-a', second);
    expect(app.state.rows.map((row) => row.state.status)).toEqual(['imported', 'enriched']);
    expect(mocks.read).toHaveBeenCalledTimes(3);
});

it('isolates unreadable files and allows retry without dropping other previews', async () => {
    const good = new File(['xls'], 'good.xls');
    const bad = new File(['xls'], 'bad.xls');
    mocks.read.mockRejectedValueOnce({ code: 'invalid-xls' }).mockResolvedValueOnce([batch('PR-1')]);
    const app = await render();
    await act(async () => app.state.readFiles([bad, good]));
    expect(app.state.fileFailures[0].file).toBe(bad);
    expect(app.state.rows).toHaveLength(1);
    mocks.read.mockResolvedValueOnce([batch('PR-2')]);
    await act(async () => app.state.readFiles([bad], true));
    expect(app.state.fileFailures).toEqual([]);
    expect(app.state.rows.map((row) => row.batch.sourceId)).toEqual(['PR-1', 'PR-2']);
});

it('stops remaining writes on workspace change and never applies the old preview to the new workspace', async () => {
    mocks.read.mockResolvedValue([batch('PR-1'), batch('PR-2')]);
    const app = await render();
    await act(async () => app.state.readFiles([new File(['xls'], 'cropster.xls')]));
    const firstSave = deferred<{ sessionId: string; status: 'imported' }>();
    mocks.save.mockImplementationOnce(() => firstSave.promise);
    let running!: Promise<void>;
    await act(async () => {
        running = app.state.importRows();
        await Promise.resolve();
    });
    await app.setWorkspace('workspace-b');
    await act(async () => {
        firstSave.resolve({ sessionId: 'saved', status: 'imported' });
        await running;
    });
    await act(async () => app.state.importRows());
    expect(mocks.save).toHaveBeenCalledTimes(1);
    expect(mocks.invalidate).toHaveBeenLastCalledWith(expect.any(QueryClient), 'workspace-a');
});

it('blocks invalid historical summaries and read-only writes', async () => {
    mocks.read.mockResolvedValue([{ ...batch('PR-1'), roastedAt: null }, batch('PR-2')]);
    const app = await render();
    await act(async () => app.state.readFiles([new File(['xls'], 'cropster.xls')]));
    expect(app.state.rows[0].state).toEqual({ status: 'invalid', error: { code: 'invalid_summary' } });
    await app.setWorkspace('workspace-a', false);
    await act(async () => app.state.importRows());
    expect(mocks.save).not.toHaveBeenCalled();
});

it('preserves a source zero weight without inventing historical measurements', async () => {
    const original = batch('PR-0');
    original.weightGrams = 0;
    original.session.weight_grams = 0;
    mocks.read.mockResolvedValue([original]);
    const app = await render();
    await act(async () => app.state.readFiles([new File(['xls'], 'cropster.xls')]));
    expect(app.state.rows[0].state.status).toBe('ready');
    await act(async () => app.state.importRows());
    expect(mocks.save).toHaveBeenCalledWith('workspace-a', original);
});

it('permits an omitted source weight and retains the missing-weight warning', async () => {
    const original = batch('PR-3');
    original.weightGrams = null;
    original.session.weight_grams = null;
    original.warnings = ['missing-start-weight'];
    mocks.read.mockResolvedValue([original]);
    const app = await render();
    await act(async () => app.state.readFiles([new File(['xls'], 'cropster.xls')]));
    expect(app.state.rows[0].state.status).toBe('ready');
    expect(app.state.rows[0].batch.warnings).toContain('missing-start-weight');
    await act(async () => app.state.importRows());
    expect(mocks.save).toHaveBeenCalledWith('workspace-a', original);
});
