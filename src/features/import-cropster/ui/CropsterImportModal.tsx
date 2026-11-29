import { useActiveWorkspace } from '@entities/organization';
import { mapServerBatchGateError, useWriteAccess } from '@shared/lib/features';
import { formatDateTimeShort, formatDuration } from '@shared/lib/format';
import { modalFooterChrome } from '@shared/ui/form-styles';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { PillButton } from '@shared/ui/PillButton';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { AlertTriangle, Check, FileUp, Minus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type CropsterImportRow, useCropsterImport } from '../model/useCropsterImport';

// PostgREST/Postgres codes for a function or column the server does not have yet.
const SERVER_OUTDATED = new Set(['PGRST202', 'PGRST204', 'PGRST205', '42883', '42703']);

const errorCode = (error: unknown): string => {
    const gate = mapServerBatchGateError(error);
    if (gate) return gate.code;
    if (!error || typeof error !== 'object') return '';
    const code = 'code' in error ? String(error.code) : '';
    if (SERVER_OUTDATED.has(code)) return 'server-outdated';
    if (code) return code;
    const message = 'message' in error ? String(error.message) : '';
    return /failed to fetch|load failed|networkerror/i.test(message) ? 'network' : '';
};

const grams = (value: number | null) => (value == null ? '—' : `${Number(value.toFixed(1))} g`);

const Track = ({ present, label }: { present: boolean; label: string }) => {
    const { t } = useTranslation();
    const state = t(present ? 'history.cropster.present' : 'history.cropster.absent');
    return (
        <span className="inline-flex items-center gap-1" title={state}>
            {present ? <Check size={13} aria-hidden="true" /> : <Minus size={13} aria-hidden="true" />}
            {label}
            <span className="sr-only">: {state}</span>
        </span>
    );
};

const CropsterBatchRow = ({
    row,
    status,
    error,
    disabled,
    onRetry,
}: {
    row: CropsterImportRow;
    status: string;
    error?: string;
    disabled: boolean;
    onRetry: () => void;
}) => {
    const { t } = useTranslation();
    const { batch, state, hasCurve, hasBbp } = row;
    const failed = state.status === 'failed' || state.status === 'invalid';
    const warnings = batch.warnings.filter((warning) => warning !== 'export-timezone-assumed-local');
    return (
        <tr className="border-t border-border align-top">
            <td className="px-3 py-3">
                <p className="m-0 break-words text-sm font-medium leading-5 text-primary">{batch.name}</p>
                <p className="m-0 truncate leading-5 text-muted" title={batch.fileName}>
                    <span className="font-mono">{batch.sourceId}</span> · {batch.fileName}
                </p>
            </td>
            <td className="px-3 py-3 leading-5 text-secondary">
                <p className="m-0" title={t('history.cropster.roastDate')}>
                    {batch.roastedAt ? formatDateTimeShort(batch.roastedAt) : '—'}
                </p>
                <p className="m-0 font-mono">
                    <span title={t('history.cropster.weights')}>
                        {grams(batch.weightGrams)} → {grams(batch.outputWeightGrams)}
                    </span>
                    {' · '}
                    <span title={t('history.cropster.duration')}>{formatDuration(batch.durationSeconds)}</span>
                </p>
                <p className="m-0 flex gap-3 text-muted">
                    <Track present={hasCurve} label={t('history.cropster.curve')} />
                    <Track present={hasBbp} label="BBP" />
                </p>
            </td>
            <td className="px-3 py-3 leading-5">
                <p className={`m-0 font-medium ${failed ? 'text-(--color-phase-danger)' : 'text-primary'}`}>
                    {t(`history.cropster.states.${status}`)}
                </p>
                {warnings.map((warning) => (
                    <p key={warning} className="m-0 text-muted">
                        {t(`history.cropster.warnings.${warning}`, { defaultValue: warning })}
                    </p>
                ))}
                {failed && (
                    <p role="alert" className="mt-1 mb-0 text-secondary">
                        {error}
                    </p>
                )}
                {state.status === 'failed' && (
                    <SurfaceButton className="mt-2" disabled={disabled} onClick={onRetry}>
                        {t('history.cropster.retry')}
                    </SurfaceButton>
                )}
            </td>
        </tr>
    );
};

export const CropsterImportModal = ({ onClose, onBack }: { onClose: () => void; onBack?: () => void }) => {
    const { t } = useTranslation();
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();
    const writeAccess = useWriteAccess();
    const canWrite = isWorkspaceReady && !!workspaceOwnerId && writeAccess;
    const { rows, fileFailures, busy, readFiles, importRows, matches } = useCropsterImport(workspaceOwnerId, canWrite);
    const input = useRef<HTMLInputElement>(null);
    const [page, setPage] = useState(1);
    const pageSize = 50;
    const totalPages = Math.max(1, Math.ceil(rows.length / pageSize));
    const safePage = Math.min(page, totalPages);
    const existingById = useMemo(
        () => new Map(matches.data?.map((match) => [match.import_external_id, match])),
        [matches.data],
    );
    const statusOf = ({ batch, state, hasCurve, hasBbp }: CropsterImportRow) => {
        if (state.status !== 'ready') return state.status;
        const existing = existingById.get(batch.sourceId);
        if (!existing) return batch.status;
        return (!hasCurve || existing.tsv_path) && (!hasBbp || existing.bbp_tsv_path)
            ? 'duplicate-ready'
            : 'enrich-ready';
    };
    const errorText = (error: unknown) =>
        t(`history.cropster.errors.${errorCode(error)}`, { defaultValue: t('history.cropster.errors.failed') });

    const statuses = rows.map(statusOf);
    const count = (...names: string[]) => statuses.filter((status) => names.includes(status)).length;
    const counts = [
        ['ready', count('curve-ready', 'summary-only', 'enrich-ready')],
        ['imported', count('imported', 'enriched')],
        ['skipped', count('duplicate', 'duplicate-ready')],
        ['failed', count('failed', 'invalid')],
    ] as const;
    const pending = rows.filter((row) => row.state.status === 'ready' || row.state.status === 'failed');
    const retryOnly = pending.length > 0 && pending.every((row) => row.state.status === 'failed');
    const serverOutdated = matches.isError && errorCode(matches.error) === 'server-outdated';
    const usesLocalTimezone = rows.some(({ batch }) => batch.warnings.includes('export-timezone-assumed-local'));
    const close = () => {
        if (!busy) onClose();
    };

    return (
        <ModalShell
            onClose={close}
            labelledBy="cropster-import-title"
            contentClassName={modalPanel.formXl}
            dismissable={!busy}
            data-testid="cropster-import-modal"
        >
            <div className="min-h-0 overflow-y-auto px-7 pt-6 pb-5">
                <ModalHeader
                    title={t('history.cropster.title')}
                    titleId="cropster-import-title"
                    onClose={close}
                    closeLabel={t('history.cropster.close')}
                />
                <p className="mb-5 text-sm leading-5 text-secondary">{t('history.cropster.description')}</p>
                <input
                    ref={input}
                    type="file"
                    accept=".xls"
                    multiple
                    className="hidden"
                    aria-label={t('history.cropster.chooseFiles')}
                    onChange={(event) => {
                        const files = Array.from(event.target.files ?? []);
                        event.target.value = '';
                        if (files.length) {
                            setPage(1);
                            void readFiles(files);
                        }
                    }}
                />
                <div className="flex items-center justify-between gap-4">
                    <SurfaceButton size="md" disabled={!!busy} onClick={() => input.current?.click()}>
                        <FileUp size={15} aria-hidden="true" />
                        {t('history.cropster.chooseFiles')}
                    </SurfaceButton>
                    <div aria-live="polite" role="status" className="text-xs text-muted">
                        {busy === 'reading'
                            ? t('history.cropster.reading')
                            : counts
                                  .filter(([, value]) => value > 0)
                                  .map(([key, value]) => t(`history.cropster.counts.${key}`, { count: value }))
                                  .join(' · ')}
                    </div>
                </div>
                {matches.isError && (
                    <p role="alert" className="mt-3 mb-0 flex items-start gap-2 text-xs leading-5 text-warning">
                        <AlertTriangle size={14} className="mt-0.5 shrink-0" aria-hidden="true" />
                        {t(serverOutdated ? 'history.cropster.errors.server-outdated' : 'history.cropster.matchFailed')}
                    </p>
                )}
                {fileFailures.map(({ file, error }) => (
                    <div key={file.name} role="alert" className="mt-3 rounded-xl border border-border p-3 text-sm">
                        <p className="m-0 break-words font-medium text-primary">{file.name}</p>
                        <p className="mt-1 mb-2 text-(--color-phase-danger)">{errorText(error)}</p>
                        <SurfaceButton disabled={!!busy} onClick={() => void readFiles([file], true)}>
                            {t('history.cropster.retry')}
                        </SurfaceButton>
                    </div>
                ))}
                {rows.length > 0 && (
                    <div className="mt-4 overflow-x-auto rounded-xl border border-border">
                        <table className="w-full table-fixed border-collapse text-left text-xs">
                            <colgroup>
                                <col className="w-[40%]" />
                                <col className="w-[32%]" />
                                <col className="w-[28%]" />
                            </colgroup>
                            <thead className="bg-surface text-muted">
                                <tr>
                                    <th className="px-3 py-2 font-medium">{t('history.cropster.batch')}</th>
                                    <th className="px-3 py-2 font-medium">{t('history.cropster.summary')}</th>
                                    <th className="px-3 py-2 font-medium">{t('history.cropster.status')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {rows.slice((safePage - 1) * pageSize, safePage * pageSize).map((row) => (
                                    <CropsterBatchRow
                                        key={row.id}
                                        row={row}
                                        status={statusOf(row)}
                                        error={'error' in row.state ? errorText(row.state.error) : undefined}
                                        disabled={!!busy || !canWrite}
                                        onRetry={() => void importRows(row.id)}
                                    />
                                ))}
                            </tbody>
                        </table>
                    </div>
                )}
                {totalPages > 1 && (
                    <div className="mt-3 flex items-center justify-between gap-3">
                        <span className="text-xs text-muted">
                            {t('history.pagination', {
                                start: (safePage - 1) * pageSize + 1,
                                end: Math.min(safePage * pageSize, rows.length),
                                total: rows.length,
                            })}
                        </span>
                        <div className="flex gap-2">
                            <SurfaceButton disabled={safePage === 1} onClick={() => setPage(safePage - 1)}>
                                {t('history.cropster.previous')}
                            </SurfaceButton>
                            <SurfaceButton disabled={safePage === totalPages} onClick={() => setPage(safePage + 1)}>
                                {t('history.cropster.next')}
                            </SurfaceButton>
                        </div>
                    </div>
                )}
                <div className="mt-4 space-y-1 text-xs leading-5 text-muted">
                    {usesLocalTimezone && (
                        <p className="m-0">{t('history.cropster.warnings.export-timezone-assumed-local')}</p>
                    )}
                    <p className="m-0">{t('history.cropster.noStock')}</p>
                    {!canWrite && <p className="m-0">{t('history.edit.readOnly')}</p>}
                </div>
            </div>
            <div className={`${modalFooterChrome} flex items-center justify-end gap-2 px-7`}>
                {onBack && (
                    <SurfaceButton size="md" onClick={onBack} disabled={!!busy} className="mr-auto">
                        {t('history.import.back')}
                    </SurfaceButton>
                )}
                <SurfaceButton size="md" onClick={close} disabled={!!busy}>
                    {t('history.cropster.close')}
                </SurfaceButton>
                <PillButton
                    disabled={!!busy || !canWrite || serverOutdated || pending.length === 0 || matches.isFetching}
                    onClick={() => void importRows()}
                >
                    {busy === 'importing'
                        ? t('history.cropster.importing')
                        : t(retryOnly ? 'history.cropster.retryFailed' : 'history.cropster.confirm', {
                              count: pending.length,
                          })}
                </PillButton>
            </div>
        </ModalShell>
    );
};
