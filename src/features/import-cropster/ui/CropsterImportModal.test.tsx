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
        (button) => button.textContent === 'history.cropster.confirm',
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
