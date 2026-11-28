import { useActiveWorkspace } from '@entities/organization';
import { mapServerBatchGateError, useWriteAccess } from '@shared/lib/features';
import { formatDateTimeShort, formatDuration } from '@shared/lib/format';
import { modalFooterChrome } from '@shared/ui/form-styles';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { PillButton } from '@shared/ui/PillButton';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { FileUp } from 'lucide-react';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useCropsterImport } from '../model/useCropsterImport';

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
            <div className="overflow-y-auto px-7 pt-6 pb-5">
                <ModalHeader
                    title={t('history.cropster.title')}
                    titleId="cropster-import-title"
                    onClose={close}
                    closeLabel={t('history.cropster.close')}
                />
                <p className="mb-2 text-sm leading-6 text-secondary">{t('history.cropster.description')}</p>
                <p className="mb-5 text-xs leading-5 text-muted">{t('history.cropster.noStock')}</p>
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
                <SurfaceButton size="md" disabled={!!busy} onClick={() => input.current?.click()}>
                    <FileUp size={15} aria-hidden="true" />
                    {t('history.cropster.chooseFiles')}
                </SurfaceButton>
                <div aria-live="polite" role="status" className="mt-3 text-xs text-muted">
                    {busy === 'reading'
                        ? t('history.cropster.reading')
                        : t('history.cropster.progress', { completed, total: rows.length })}
                </div>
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
                        <table className="w-full border-collapse text-left text-xs">
                            <thead className="bg-surface text-muted">
                                <tr>
                                    <th className="px-3 py-2 font-medium">{t('history.cropster.batch')}</th>
                                    <th className="px-3 py-2 font-medium">{t('history.cropster.summary')}</th>
                                    <th className="px-3 py-2 font-medium">{t('history.cropster.curve')}</th>
                                    <th className="px-3 py-2 font-medium">BBP</th>
                                    <th className="px-3 py-2 font-medium">{t('history.cropster.status')}</th>
                                </tr>
                            </thead>
                            <tbody>
                                {visibleRows.map(({ id, batch, state, hasCurve, hasBbp }) => {
                                    const existing = existingById.get(batch.sourceId);
                                    const previewStatus = existing
                                        ? (!hasCurve || existing.tsv_path) && (!hasBbp || existing.bbp_tsv_path)
                                            ? 'duplicate-ready'
                                            : 'enrich-ready'
                                        : batch.status;
                                    return (
                                        <tr key={id} className="border-t border-border align-top">
                                            <td className="max-w-52 px-3 py-3">
                                                <p className="m-0 break-words font-medium text-primary">{batch.name}</p>
                                                <p className="mt-1 mb-0 break-words text-muted">{batch.fileName}</p>
                                                <p className="mt-1 mb-0 font-mono text-muted">{batch.sourceId}</p>
                                            </td>
                                            <td className="px-3 py-3 text-secondary">
                                                <p className="m-0">{batch.beanLabel || '—'}</p>
                                                <p className="mt-1 mb-0 whitespace-nowrap">
                                                    {batch.roastedAt ? formatDateTimeShort(batch.roastedAt) : '—'}
                                                </p>
                                                <p className="mt-1 mb-0 font-mono">
                                                    {batch.weightGrams == null ? '—' : `${batch.weightGrams} g`}
                                                    {' / '}
                                                    {formatDuration(batch.durationSeconds)}
                                                </p>
                                            </td>
                                            <td className="px-3 py-3 text-secondary">
                                                {t(hasCurve ? 'history.cropster.present' : 'history.cropster.absent')}
                                            </td>
                                            <td className="px-3 py-3 text-secondary">
                                                {t(hasBbp ? 'history.cropster.present' : 'history.cropster.absent')}
                                            </td>
                                            <td className="max-w-56 px-3 py-3 text-secondary">
                                                <p className="m-0">
                                                    {t(
                                                        `history.cropster.states.${state.status === 'ready' ? previewStatus : state.status}`,
                                                    )}
                                                </p>
                                                {batch.warnings.map((warning) => (
                                                    <p key={warning} className="mt-1 mb-0 text-muted">
                                                        {t(`history.cropster.warnings.${warning}`, {
                                                            defaultValue: warning,
                                                        })}
                                                    </p>
                                                ))}
                                                {(state.status === 'failed' || state.status === 'invalid') && (
                                                    <>
                                                        <p
                                                            role="alert"
                                                            className="mt-1 mb-2 text-(--color-phase-danger)"
                                                        >
                                                            {errorText(state.error)}
                                                        </p>
                                                        {state.status === 'failed' && (
                                                            <SurfaceButton
                                                                disabled={!!busy || !canWrite}
                                                                onClick={() => void importRows(id)}
                                                            >
                                                                {t('history.cropster.retry')}
                                                            </SurfaceButton>
                                                        )}
                                                    </>
                                                )}
                                            </td>
                                        </tr>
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
