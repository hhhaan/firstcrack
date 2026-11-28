import { useActiveWorkspace } from '@entities/organization';
import { mapServerBatchGateError, useWriteAccess } from '@shared/lib/features';
import { formatDateTimeShort, formatDuration } from '@shared/lib/format';
import { modalFooterChrome } from '@shared/ui/form-styles';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { PillButton } from '@shared/ui/PillButton';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { Check, FileUp, Minus } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { type CropsterImportRow, useCropsterImport } from '../model/useCropsterImport';

const CropsterBatchRow = ({
    row,
    previewStatus,
    error,
    disabled,
    onRetry,
}: {
    row: CropsterImportRow;
    previewStatus: string;
    error?: string;
    disabled: boolean;
    onRetry: () => void;
}) => {
    const { t } = useTranslation();
    const { batch, state, hasCurve, hasBbp } = row;
    return (
        <tr className="border-t border-border align-top">
            <td className="px-3 py-3">
                <p className="m-0 break-words text-sm font-medium leading-5 text-primary">{batch.name}</p>
                <details className="mt-1 text-muted">
                    <summary
                        title={t('history.cropster.sourceDetails')}
                        className="cursor-pointer rounded-sm underline decoration-border underline-offset-4 focus-visible:outline-2 focus-visible:outline-strong-border"
                    >
                        <span className="font-mono">{batch.sourceId}</span>
                        <span className="sr-only"> · {t('history.cropster.sourceDetails')}</span>
                    </summary>
                    <p className="mt-2 mb-0 break-all leading-5">{batch.fileName}</p>
                    {batch.beanLabel && batch.beanLabel !== batch.name && (
                        <p className="mt-2 mb-0 break-words leading-5 text-secondary">{batch.beanLabel}</p>
                    )}
                    <dl className="mt-2 mb-0 space-y-1 leading-5">
                        <div>
                            <dt className="text-secondary">{t('history.cropster.weights')}</dt>
                            <dd className="m-0 break-words">
                                {batch.weightGrams == null ? '—' : `${batch.weightGrams} g`}
                                {' → '}
                                {batch.outputWeightGrams == null ? '—' : `${batch.outputWeightGrams} g`}
                            </dd>
                        </div>
                        {Object.entries(batch.provenance.summary).map(([label, value]) => (
                            <div key={label} className="break-words">
                                <dt className="text-secondary">{label}</dt>
                                <dd className="m-0">{value == null ? '—' : String(value)}</dd>
                            </div>
                        ))}
                    </dl>
                </details>
            </td>
            <td className="px-3 py-3 text-secondary">
                <p className="m-0 leading-5" title={t('history.cropster.roastDate')}>
                    {batch.roastedAt ? formatDateTimeShort(batch.roastedAt) : '—'}
                </p>
                <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 font-mono leading-5">
                    <span title={t('history.cropster.weights')}>
                        {batch.weightGrams == null ? '—' : `${Number(batch.weightGrams.toFixed(1))} g`}
                        {' → '}
                        {batch.outputWeightGrams == null ? '—' : `${Number(batch.outputWeightGrams.toFixed(1))} g`}
                    </span>
                    <span className="text-muted" aria-hidden="true">
                        ·
                    </span>
                    <span title={t('history.cropster.duration')}>{formatDuration(batch.durationSeconds)}</span>
                </div>
                <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-muted">
                    <span
                        className="inline-flex items-center gap-1"
                        title={t(hasCurve ? 'history.cropster.present' : 'history.cropster.absent')}
                    >
                        {hasCurve ? <Check size={13} aria-hidden="true" /> : <Minus size={13} aria-hidden="true" />}
                        {t('history.cropster.curve')}
                        <span className="sr-only">
                            : {t(hasCurve ? 'history.cropster.present' : 'history.cropster.absent')}
                        </span>
                    </span>
                    <span
                        className="inline-flex items-center gap-1"
                        title={t(hasBbp ? 'history.cropster.present' : 'history.cropster.absent')}
                    >
                        {hasBbp ? <Check size={13} aria-hidden="true" /> : <Minus size={13} aria-hidden="true" />}
                        BBP
                        <span className="sr-only">
                            : {t(hasBbp ? 'history.cropster.present' : 'history.cropster.absent')}
                        </span>
                    </span>
                </div>
            </td>
            <td className="px-3 py-3 text-secondary">
                <p className="m-0 font-medium leading-5 text-primary">
                    {t(`history.cropster.states.${state.status === 'ready' ? previewStatus : state.status}`)}
                </p>
                {batch.warnings.map((warning) =>
                    warning === 'export-timezone-assumed-local' ? null : (
                        <p key={warning} className="mt-1 mb-0 leading-5 text-muted">
                            {t(`history.cropster.warnings.${warning}`, {
                                defaultValue: warning,
                            })}
                        </p>
                    ),
                )}
                {(state.status === 'failed' || state.status === 'invalid') && (
                    <>
                        <p role="alert" className="mt-1 mb-2 text-(--color-phase-danger)">
                            {error}
                        </p>
                        {state.status === 'failed' && (
                            <SurfaceButton disabled={disabled} onClick={onRetry}>
                                {t('history.cropster.retry')}
                            </SurfaceButton>
                        )}
                    </>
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
    const visibleRows = rows.slice((safePage - 1) * pageSize, safePage * pageSize);
    const existingById = useMemo(
        () => new Map(matches.data?.map((match) => [match.import_external_id, match])),
        [matches.data],
    );
    const pending = rows.filter((row) => row.state.status === 'ready' || row.state.status === 'failed').length;
    const completed = rows.filter((row) =>
        ['imported', 'enriched', 'duplicate', 'failed'].includes(row.state.status),
    ).length;
    const usesLocalTimezone = rows.some(({ batch }) => batch.warnings.includes('export-timezone-assumed-local'));
    const close = () => {
        if (!busy) onClose();
    };
    const errorText = (error: unknown) => {
        const gate = mapServerBatchGateError(error);
        const code = gate?.code ?? (error && typeof error === 'object' && 'code' in error ? String(error.code) : '');
        return t(`history.cropster.errors.${code}`, { defaultValue: t('history.cropster.errors.failed') });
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
                            : t('history.cropster.progress', { completed, total: rows.length })}
                    </div>
                </div>
                {usesLocalTimezone && (
                    <p className="mt-3 mb-0 text-xs leading-5 text-muted">
                        {t('history.cropster.warnings.export-timezone-assumed-local')}
                    </p>
                )}
                {matches.isError && (
                    <p role="alert" className="text-xs text-muted">
                        {t('history.cropster.matchFailed')}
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
                                <col className="w-[37%]" />
                                <col className="w-[35%]" />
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
                                {visibleRows.map((row) => {
                                    const { id, batch, state, hasCurve, hasBbp } = row;
                                    const existing = existingById.get(batch.sourceId);
                                    const previewStatus = existing
                                        ? (!hasCurve || existing.tsv_path) && (!hasBbp || existing.bbp_tsv_path)
                                            ? 'duplicate-ready'
                                            : 'enrich-ready'
                                        : batch.status;
                                    return (
                                        <CropsterBatchRow
                                            key={id}
                                            row={row}
                                            previewStatus={previewStatus}
                                            error={
                                                state.status === 'failed' || state.status === 'invalid'
                                                    ? errorText(state.error)
                                                    : undefined
                                            }
                                            disabled={!!busy || !canWrite}
                                            onRetry={() => void importRows(id)}
                                        />
                                    );
                                })}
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
                <p className="mt-4 mb-0 text-xs leading-5 text-muted">{t('history.cropster.noStock')}</p>
                {!canWrite && <p className="mt-4 text-sm text-muted">{t('history.edit.readOnly')}</p>}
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
                    disabled={!!busy || !canWrite || pending === 0 || matches.isFetching}
                    onClick={() => void importRows()}
                >
                    {busy === 'importing'
                        ? t('history.cropster.importing')
                        : t('history.cropster.confirm', { count: pending })}
                </PillButton>
            </div>
        </ModalShell>
    );
};
