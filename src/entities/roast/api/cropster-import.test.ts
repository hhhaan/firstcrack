import type { CropsterImportedBatch } from '@shared/types/cropster-import';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({ rpc: vi.fn(), upload: vi.fn(), fetch: vi.fn() }));
vi.mock('@shared/lib/supabase', () => ({ supabase: { rpc: mocks.rpc } }));
vi.mock('@shared/lib/r2', () => ({
    requestUploadUrl: mocks.upload,
    profileKeyForUser: (owner: string, id: string) => `profiles/${owner}/${id}.tsv`,
    bbpKeyForUser: (owner: string, id: string) => `profiles/${owner}/${id}.bbp.tsv`,
}));

import { CropsterImportError, importCropsterRoast } from './cropster-import';

const id = '00000000-0000-4000-8000-000000000001';
const row = (
    imported: boolean,
    enriched = false,
    tsv_path: string | null = null,
    bbp_tsv_path: string | null = null,
) => ({ data: { session_id: id, imported, enriched, tsv_path, bbp_tsv_path }, error: null });
const batch = (): CropsterImportedBatch => ({
    sourceId: 'PR-0007',
    fileName: 'cropster.xls',
    status: 'summary-only',
    name: 'Historic',
    beanLabel: 'Green',
    roastedAt: '2023-01-02T03:04:00Z',
    weightGrams: null,
    outputWeightGrams: null,
    durationSeconds: 120,
    events: [],
    tsv: null,
    bbpTsv: null,
    bbpSeconds: null,
    warnings: [],
    provenance: { sheet: 'Roasts', row: 1, sourceId: 'PR-0007', summary: {} },
    session: {
        roasted_at: '2023-01-02T03:04:00Z',
        batch_name: 'Historic',
        bean_label: 'Green',
        weight_grams: null,
        output_weight_grams: null,
        duration_seconds: 120,
        charge_temp_celsius: null,
        drop_temp_celsius: 200.5,
        ambient_temp_celsius: null,
        ambient_humidity_pct: null,
        machine_name: null,
        notes: null,
        bbp_seconds: null,
        events: [],
    },
});

beforeEach(() => {
    vi.resetAllMocks();
    vi.stubGlobal('fetch', mocks.fetch);
    mocks.upload.mockResolvedValue('https://upload.invalid');
    mocks.fetch.mockResolvedValue({ ok: true });
});

describe('Cropster import persistence', () => {
    it('imports historical summary, preserving unknown weight as zero without an upload', async () => {
        mocks.rpc.mockResolvedValue(row(true));
        expect(await importCropsterRoast('owner', batch())).toEqual({ sessionId: id, status: 'imported' });
        expect(mocks.rpc).toHaveBeenCalledWith(
            'import_cropster_roast',
            expect.objectContaining({
                p_external_id: 'PR-0007',
                p_session: expect.objectContaining({
                    weight_grams: 0,
                    roasted_at: '2023-01-02T03:04:00Z',
                    drop_temp_celsius: 200.5,
                }),
            }),
        );
        expect(mocks.upload).not.toHaveBeenCalled();
    });

    it('reserves hashes and retries the same summary after a failed BBP upload', async () => {
        const input = { ...batch(), status: 'curve-ready' as const, tsv: 'roast', bbpTsv: 'bbp' };
        mocks.rpc.mockResolvedValueOnce(row(true)).mockResolvedValueOnce(row(false, true, 'already.tsv'));
        mocks.fetch.mockResolvedValueOnce({ ok: true }).mockResolvedValueOnce({ ok: false, status: 503 });
        await expect(importCropsterRoast('owner', input)).rejects.toMatchObject({ code: 'curve-upload-failed' });
        expect(mocks.rpc).toHaveBeenCalledTimes(2);
        const hashes = mocks.rpc.mock.calls[0]?.[1];
        expect(hashes).toEqual(
            expect.objectContaining({
                p_tsv_sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
                p_bbp_sha256: expect.stringMatching(/^[a-f0-9]{64}$/),
            }),
        );
        mocks.rpc.mockResolvedValueOnce(row(false, false, 'already.tsv')).mockResolvedValueOnce(row(false, true));
        mocks.upload.mockClear();
        expect(await importCropsterRoast('owner', input)).toEqual({ sessionId: id, status: 'enriched' });
        expect(mocks.rpc).toHaveBeenLastCalledWith(
            'import_cropster_roast',
            expect.objectContaining({
                p_bbp_tsv_path: `profiles/owner/${id}.bbp.tsv`,
                p_tsv_sha256: hashes.p_tsv_sha256,
                p_bbp_sha256: hashes.p_bbp_sha256,
            }),
        );
        expect(mocks.upload).toHaveBeenCalledExactlyOnceWith(id, 'bbp', 'owner', input.bbpTsv);
    });

    it('does not overwrite existing tracks when a duplicate is selected', async () => {
        mocks.rpc.mockResolvedValue(row(false, false, 'already.tsv', 'already.bbp.tsv'));
        expect(await importCropsterRoast('owner', { ...batch(), tsv: 'roast', bbpTsv: 'bbp' })).toEqual({
            sessionId: id,
            status: 'duplicate',
        });
        expect(mocks.upload).not.toHaveBeenCalled();
    });

    it('exposes source conflicts without uploading anything', async () => {
        mocks.rpc.mockResolvedValue({
            data: null,
            error: { message: 'Cropster source conflicts with previously imported roast' },
        });
        await expect(importCropsterRoast('owner', batch())).rejects.toBeInstanceOf(CropsterImportError);
        expect(mocks.upload).not.toHaveBeenCalled();
    });

    it('rejects missing dates and negative weights before making a write', async () => {
        await expect(importCropsterRoast('owner', { ...batch(), roastedAt: null })).rejects.toThrow(
            'original roast date',
        );
        await expect(importCropsterRoast('owner', { ...batch(), weightGrams: -1 })).rejects.toThrow('charge weight');
        expect(mocks.rpc).not.toHaveBeenCalled();
    });
});
