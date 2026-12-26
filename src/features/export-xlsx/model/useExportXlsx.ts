import { downloadBlob } from '@shared/lib/download';
import { logger } from '@shared/lib/logger';
import { curveQueryConfig } from '@shared/lib/roast-curve';
import { sessionRoastTitle } from '@shared/lib/sessionRoastTitle';
import { useToastStore } from '@shared/store/toast';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { useQueryClient } from '@tanstack/react-query';
import { downloadDir, join } from '@tauri-apps/api/path';
import { confirm, message } from '@tauri-apps/plugin-dialog';
import { format } from 'date-fns';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { WorkbookRowLimitError } from '../lib/workbook';
import { startWorkbook } from '../lib/workbookWorker';

export const useExportXlsx = () => {
    const { t } = useTranslation();
    const queryClient = useQueryClient();
    const [exporting, setExporting] = useState(false);
    const running = useRef(false);

    const exportSessions = useCallback(
        async (sessions: RoastSessionWithRelations[]) => {
            if (running.current) return;
            running.current = true;
            setExporting(true);
            let loadingBatch: RoastSessionWithRelations | null = null;
            let queryFailed = false;
            let workbook: ReturnType<typeof startWorkbook> | null = null;
            try {
                if (!sessions.length) {
                    await message(t('history.exportNoSessions'), { title: t('history.exportTitle'), kind: 'info' });
                    return;
                }
                const filename = `roast-history-${format(new Date(), 'yyyy-MM-dd')}.xlsx`;
                if ('__TAURI_INTERNALS__' in window || '__TAURI__' in window) {
                    const path = await join(await downloadDir(), filename);
                    if (
                        !(await confirm(t('history.exportConfirm', { path, count: sessions.length }), {
                            title: t('history.exportTitle'),
                            kind: 'info',
                            okLabel: t('history.exportOkLabel'),
                            cancelLabel: t('history.exportCancelLabel'),
                        }))
                    )
                        return;
                }
                workbook = startWorkbook();
                for (const session of sessions) {
                    loadingBatch = session;
                    const results = await Promise.allSettled(
                        [session.tsv_path, session.bbp_tsv_path].map((path) =>
                            queryClient.fetchQuery({
                                ...curveQueryConfig(path),
                                retry: false,
                                gcTime: 5 * 60 * 1000,
                                meta: { feature: 'export-xlsx', silentError: true },
                            }),
                        ),
                    );
                    const [curve, bbp] = results.map((result) => {
                        if (result.status === 'rejected') {
                            queryFailed = true;
                            throw result.reason;
                        }
                        return result.value;
                    });
                    if ((session.tsv_path && !curve.length) || (session.bbp_tsv_path && !bbp.length)) {
                        throw new Error('Referenced curve has no valid samples');
                    }
                    // From here a failure is the worker's, not this batch's curve.
                    loadingBatch = null;
                    await workbook.add({ session, curve, bbp });
                }
                const blob = await workbook.finish({
                    summary: t('history.xlsxSheets.summary'),
                    curves: t('history.xlsxSheets.curves'),
                    events: t('history.xlsxSheets.events'),
                });
                downloadBlob(blob, filename);
            } catch (error) {
                // Curve fetches already report through QueryCache.
                if (!queryFailed && !(error instanceof WorkbookRowLimitError))
                    logger.capture(error, { feature: 'export-xlsx' });
                useToastStore.getState().show(
                    error instanceof WorkbookRowLimitError
                        ? t('history.exportXlsxTooLarge')
                        : loadingBatch
                          ? t('history.exportCurveFailed', {
                                batch: `${sessionRoastTitle(loadingBatch) ?? ''} (${loadingBatch.id})`,
                            })
                          : t('history.exportXlsxFailed'),
                    'error',
                );
            } finally {
                workbook?.close();
                running.current = false;
                setExporting(false);
            }
        },
        [queryClient, t],
    );

    return { exportSessions, exporting };
};
