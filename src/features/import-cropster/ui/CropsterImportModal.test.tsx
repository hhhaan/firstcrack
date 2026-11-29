// @vitest-environment jsdom

import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { CropsterImportRow } from '../model/useCropsterImport';
import { CropsterImportModal } from './CropsterImportModal';

const mocks = vi.hoisted(() => ({ hook: vi.fn(), read: vi.fn(), run: vi.fn(), canWrite: true }));
vi.mock('../model/useCropsterImport', () => ({ useCropsterImport: mocks.hook }));
vi.mock('@entities/organization', () => ({
    useActiveWorkspace: () => ({ workspaceOwnerId: 'owner', isWorkspaceReady: true }),
}));
vi.mock('@shared/lib/features', async (original) => ({
    ...(await original<typeof import('@shared/lib/features')>()),
    useWriteAccess: () => mocks.canWrite,
}));
vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (key: string) => key }) }));
const row = (id: number): CropsterImportRow => ({
    id,
    file: new File(['xls'], 'Cropster.xls'),
    hasCurve: true,
    hasBbp: true,
    state: { status: 'ready' },
    batch: {
        sourceId: `PR-${id}`,
        fileName: 'Cropster.xls',
        status: 'curve-ready',
        name: `Batch ${id}`,
        beanLabel: 'Coffee',
        roastedAt: '2026-01-01T10:00:00+09:00',
        weightGrams: 1000,
        outputWeightGrams: 850,
        durationSeconds: 600,
        bbpSeconds: 30,
        warnings: [],
        provenance: { sheet: 'Roasts', row: id + 1, sourceId: `PR-${id}`, summary: {} },
    },
});
let cleanup = () => {};
beforeEach(() => {
    mocks.canWrite = true;
    vi.clearAllMocks();
    mocks.hook.mockReturnValue({
        rows: [row(1), row(2)],
        fileFailures: [],
        busy: null,
        readFiles: mocks.read,
        importRows: mocks.run,
        matches: {
            isError: false,
            isFetching: false,
            data: [
                { import_external_id: 'PR-1', tsv_path: 'curve', bbp_tsv_path: 'bbp' },
                { import_external_id: 'PR-2', tsv_path: null, bbp_tsv_path: null },
            ],
        },
    });
});
afterEach(() => cleanup());
const render = async () => {
    const host = document.createElement('div');
    document.body.appendChild(host);
    const root = createRoot(host);
    const close = vi.fn();
    await act(async () => root.render(createElement(CropsterImportModal, { onClose: close })));
    cleanup = () => {
        act(() => root.unmount());
        host.remove();
    };
    const dialog = document.querySelector<HTMLDivElement>('[role="dialog"]');
    if (!dialog) throw new Error('Import dialog missing');
    return { close, dialog };
};

it('previews source IDs, summaries, both tracks and existing duplicate/enrichment status', async () => {
    const { dialog, close } = await render();
    expect(dialog.textContent).toContain('PR-1');
    expect(dialog.textContent).toContain('1000 g');
    expect(dialog.textContent).toContain('history.cropster.states.duplicate-ready');
    expect(dialog.textContent).toContain('history.cropster.states.enrich-ready');
    const fileInput = dialog.querySelector<HTMLInputElement>('input[type="file"]');
    if (!fileInput) throw new Error('File input missing');
    expect(fileInput.multiple).toBe(true);
    expect(fileInput.accept).toBe('.xls');
    const file = new File(['xls'], 'chosen.xls');
    Object.defineProperty(fileInput, 'files', { value: [file], configurable: true });
    act(() => fileInput.dispatchEvent(new Event('change', { bubbles: true })));
    expect(mocks.read).toHaveBeenCalledWith([file]);
    act(() =>
        Array.from(dialog.querySelectorAll('button'))
            .find((button) => button.textContent === 'history.cropster.confirm')
            ?.click(),
    );
    expect(mocks.run).toHaveBeenCalledWith();
    act(() => dialog.querySelector<HTMLButtonElement>('button[aria-label="history.cropster.close"]')?.click());
    expect(close).toHaveBeenCalledOnce();
});

it('shows per-batch retry and blocks importing when workspace write access is unavailable', async () => {
    const failed = row(1);
    failed.state = { status: 'failed', error: { code: 'upload-failed' } };
    mocks.hook.mockReturnValue({
        rows: [failed],
        fileFailures: [],
        busy: null,
        readFiles: mocks.read,
        importRows: mocks.run,
        matches: { data: [], isError: false, isFetching: false },
    });
    mocks.canWrite = false;
    const { dialog } = await render();
    expect(dialog.textContent).toContain('history.cropster.errors.upload-failed');
    const retry = Array.from(dialog.querySelectorAll('button')).find(
        (button) => button.textContent === 'history.cropster.retry',
    );
    const confirm = Array.from(dialog.querySelectorAll('button')).find(
        (button) => button.textContent === 'history.cropster.retryFailed',
    );
    expect(retry?.disabled).toBe(true);
    expect(confirm?.disabled).toBe(true);
    expect(dialog.textContent).toContain('history.edit.readOnly');
});

it('pages a large preview without hiding access to later batches', async () => {
    mocks.hook.mockReturnValue({
        rows: Array.from({ length: 51 }, (_, index) => row(index + 1)),
        fileFailures: [],
        busy: null,
        readFiles: mocks.read,
        importRows: mocks.run,
        matches: { data: [], isError: false, isFetching: false },
    });
    const { dialog } = await render();
    expect(dialog.querySelectorAll('tbody tr')).toHaveLength(50);
    expect(dialog.textContent).not.toContain('PR-51');
    act(() =>
        Array.from(dialog.querySelectorAll('button'))
            .find((button) => button.textContent === 'history.cropster.next')
            ?.click(),
    );
    expect(dialog.querySelectorAll('tbody tr')).toHaveLength(1);
    expect(dialog.textContent).toContain('PR-51');
});

it('shows the authoritative plan-limit cause returned by the server', async () => {
    const failed = row(1);
    failed.state = {
        status: 'failed',
        error: { code: 'P0001', message: 'monthly_batch_cap', details: 'used=500 cap=500' },
    };
    mocks.hook.mockReturnValue({
        rows: [failed],
        fileFailures: [],
        busy: null,
        readFiles: mocks.read,
        importRows: mocks.run,
        matches: { data: [], isError: false, isFetching: false },
    });
    const { dialog } = await render();
    expect(dialog.textContent).toContain('history.cropster.errors.monthly_batch_cap');
});

it('shows shared timezone guidance once and keeps each row to one compact summary', async () => {
    const batches = [row(1), row(2)];
    for (const batch of batches) {
        batch.batch.fileName = 'A very long original Cropster export filename.xls';
        batch.batch.warnings = ['export-timezone-assumed-local', 'missing-start-weight'];
        batch.batch.provenance.summary = { 'Green lots': 'Original coffee label', 'Start weight': null };
    }
    mocks.hook.mockReturnValue({ ...mocks.hook(), rows: batches });
    const { dialog } = await render();
    const timezoneText = 'history.cropster.warnings.export-timezone-assumed-local';
    expect(dialog.textContent?.split(timezoneText)).toHaveLength(2);
    expect(dialog.querySelector('tbody')?.textContent).not.toContain(timezoneText);
    for (const batchRow of dialog.querySelectorAll('tbody tr')) {
        expect(batchRow.textContent).toContain('history.cropster.warnings.missing-start-weight');
        expect(batchRow.textContent).toContain('850 g');
        expect(batchRow.querySelector('[title="A very long original Cropster export filename.xls"]')).not.toBeNull();
        // Raw workbook cells are saved as provenance, not repeated in the preview.
        expect(batchRow.textContent).not.toContain('Original coffee label');
    }
});

it('names a server without the import function instead of a generic failure, and blocks importing', async () => {
    const failed = row(1);
    failed.state = { status: 'failed', error: { code: 'PGRST202', message: 'function not found' } };
    mocks.hook.mockReturnValue({
        ...mocks.hook(),
        rows: [failed, row(2)],
        matches: { data: undefined, isError: true, error: { code: '42703' }, isFetching: false },
    });
    const { dialog } = await render();
    expect(dialog.textContent?.split('history.cropster.errors.server-outdated')).toHaveLength(3);
    expect(dialog.textContent).not.toContain('history.cropster.matchFailed');
    const confirm = Array.from(dialog.querySelectorAll('button')).find(
        (button) => button.textContent === 'history.cropster.confirm',
    );
    expect(confirm?.disabled).toBe(true);
});

it('keeps absent tracks and unknown summary values explicit', async () => {
    const summary = row(1);
    summary.hasCurve = false;
    summary.hasBbp = false;
    summary.batch.status = 'summary-only';
    summary.batch.weightGrams = null;
    summary.batch.outputWeightGrams = null;
    summary.batch.durationSeconds = null;
    summary.batch.warnings = ['summary-only', 'missing-start-weight'];
    mocks.hook.mockReturnValue({ ...mocks.hook(), rows: [summary], matches: { data: [] } });
    const { dialog } = await render();
    expect(dialog.textContent).toContain('history.cropster.states.summary-only');
    expect(dialog.textContent).toContain('history.cropster.warnings.missing-start-weight');
    expect(dialog.querySelector('[title="history.cropster.weights"]')?.textContent).toBe('— → —');
    expect(dialog.querySelector('[title="history.cropster.duration"]')?.textContent).toBe('—');
    expect(dialog.querySelectorAll('[title="history.cropster.absent"]')).toHaveLength(2);
});

it('retries the affected batch and the original failed file independently', async () => {
    const failed = row(1);
    failed.state = { status: 'failed', error: { code: 'invalid-data' } };
    const file = new File(['xls'], 'Failed.xls');
    mocks.hook.mockReturnValue({
        ...mocks.hook(),
        rows: [failed],
        fileFailures: [{ file, error: { code: 'invalid-xls' } }],
    });
    const { dialog } = await render();
    expect(dialog.textContent).toContain('history.cropster.errors.invalid-xls');
    expect(dialog.textContent).toContain('history.cropster.errors.invalid-data');
    const retries = Array.from(dialog.querySelectorAll('button')).filter(
        (button) => button.textContent === 'history.cropster.retry',
    );
    act(() => retries[0].click());
    expect(mocks.read).toHaveBeenCalledWith([file], true);
    act(() => retries[1].click());
    expect(mocks.run).toHaveBeenCalledWith(1);
});

it('rounds converted weights for scanning', async () => {
    const batch = row(1);
    batch.batch.weightGrams = 2267.96185;
    batch.batch.outputWeightGrams = 283.49523125;
    mocks.hook.mockReturnValue({ ...mocks.hook(), rows: [batch] });
    const { dialog } = await render();
    expect(dialog.querySelector('[title="history.cropster.weights"]')?.textContent).toBe('2268 g → 283.5 g');
});
