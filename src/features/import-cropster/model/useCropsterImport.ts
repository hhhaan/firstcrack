import {
    fetchCropsterImportMatches,
    importCropsterRoast,
    invalidateRoastSessionQueries,
    roastSessionKeys,
} from '@entities/roast';
import { byCodeUnit } from '@shared/lib/compare';
import type { CropsterImportedBatch } from '@shared/types/cropster-import';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { readCropsterFile } from '../api/readCropsterFile';

type ImportResult = Awaited<ReturnType<typeof importCropsterRoast>>;
type RowState =
    | { status: 'ready' | 'importing' }
    | { status: ImportResult['status'] }
    | { status: 'failed' | 'invalid'; error: unknown };

type BatchPreview = Omit<CropsterImportedBatch, 'tsv' | 'bbpTsv' | 'events' | 'session'>;
export type CropsterImportRow = {
    id: number;
    file: File;
    batch: BatchPreview;
    hasCurve: boolean;
    hasBbp: boolean;
    state: RowState;
};
type FileFailure = { file: File; error: unknown };

export const useCropsterImport = (ownerId: string, canWrite: boolean) => {
    const qc = useQueryClient();
    const [rows, setRows] = useState<CropsterImportRow[]>([]);
    const [fileFailures, setFileFailures] = useState<FileFailure[]>([]);
    const [busy, setBusy] = useState<'reading' | 'importing' | null>(null);
    const operation = useRef(false);
    const nextId = useRef(0);
    const previewOwner = useRef(ownerId);
    const active = useRef(true);
    const workspace = useRef({ ownerId, canWrite });
    workspace.current = { ownerId, canWrite };
    const isActiveWorkspace = () => active.current && workspace.current.ownerId === ownerId;
    const canContinueImport = () => isActiveWorkspace() && workspace.current.canWrite;
    const sourceIds = useMemo(() => [...new Set(rows.map((row) => row.batch.sourceId))].sort(byCodeUnit), [rows]);
    const matches = useQuery({
        queryKey: [...roastSessionKeys.all(ownerId), 'cropster-import-matches', sourceIds],
        queryFn: () => fetchCropsterImportMatches(ownerId, sourceIds),
        enabled: !!ownerId && sourceIds.length > 0 && busy !== 'reading',
    });

    useEffect(() => {
        active.current = true;
        return () => {
            active.current = false;
        };
    }, []);

    const readFiles = async (files: File[], retry = false) => {
        if (operation.current || !isActiveWorkspace()) return;
        operation.current = true;
        setBusy('reading');
        if (!retry) {
            previewOwner.current = ownerId;
            setRows([]);
            setFileFailures([]);
        }
        for (const file of files) {
            if (!isActiveWorkspace()) break;
            try {
                const batches = await readCropsterFile(file);
                if (!isActiveWorkspace()) break;
                setRows((previous) => [
                    ...previous,
                    ...batches.map(({ tsv, bbpTsv, events: _events, session: _session, ...batch }) => {
                        void _events;
                        void _session;
                        return {
                            id: nextId.current++,
                            file,
                            batch,
                            hasCurve: !!tsv,
                            hasBbp: !!bbpTsv,
                            state:
                                !batch.roastedAt || (batch.weightGrams != null && batch.weightGrams < 0)
                                    ? { status: 'invalid' as const, error: { code: 'invalid_summary' } }
                                    : { status: 'ready' as const },
                        };
                    }),
                ]);
                setFileFailures((previous) => previous.filter((failure) => failure.file !== file));
            } catch (error) {
                if (isActiveWorkspace())
                    setFileFailures((previous) => [
                        ...previous.filter((failure) => failure.file !== file),
                        { file, error },
                    ]);
            }
        }
        operation.current = false;
        if (active.current) setBusy(null);
    };

    const importRows = async (onlyId?: number) => {
        if (operation.current || !canContinueImport() || !ownerId || previewOwner.current !== ownerId) return;
        operation.current = true;
        setBusy('importing');
        const selected = rows.filter(
            (row) =>
                (onlyId == null || row.id === onlyId) &&
                (row.state.status === 'ready' || row.state.status === 'failed'),
        );
        const update = (id: number, state: RowState) => {
            if (isActiveWorkspace())
                setRows((previous) => previous.map((row) => (row.id === id ? { ...row, state } : row)));
        };
        try {
            for (const file of new Set(selected.map((row) => row.file))) {
                if (!canContinueImport()) break;
                const fileRows = selected.filter((row) => row.file === file);
                try {
                    // Retain only one decoded file while importing large historical archives.
                    const batches = await readCropsterFile(file);
                    for (const row of fileRows) {
                        if (!canContinueImport()) break;
                        update(row.id, { status: 'importing' });
                        try {
                            const batch = batches.find((candidate) => candidate.sourceId === row.batch.sourceId);
                            if (!batch)
                                throw Object.assign(new Error('Batch missing from file'), { code: 'invalid-data' });
                            if (!batch.roastedAt || (batch.weightGrams != null && batch.weightGrams < 0))
                                throw Object.assign(new Error('Missing historical date or invalid weight'), {
                                    code: 'invalid_summary',
                                });
                            const result = await importCropsterRoast(ownerId, batch);
                            update(row.id, { status: result.status });
                        } catch (error) {
                            update(row.id, { status: 'failed', error });
                        }
                    }
                } catch (error) {
                    for (const row of fileRows) update(row.id, { status: 'failed', error });
                }
            }
        } finally {
            // A failed upload can already have saved the summary.
            try {
                await invalidateRoastSessionQueries(qc, ownerId);
            } finally {
                operation.current = false;
                if (active.current) setBusy(null);
            }
        }
    };

    return { rows, fileFailures, busy, readFiles, importRows, matches };
};
