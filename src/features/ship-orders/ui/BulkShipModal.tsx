import { useActiveWorkspace } from '@entities/organization';
import { CARRIER_OPTIONS, type ClientCarrierId } from '@shared/lib/carriers';
import { downloadCsv } from '@shared/lib/download';
import { Button } from '@shared/ui/Button';
import { FormSelect } from '@shared/ui/FormSelect';
import { checkboxCls, formErrorBoxCls, labelCls, modalHeaderChrome } from '@shared/ui/form-styles';
import { ModalFooter } from '@shared/ui/modal-shell/ModalFooter';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { format } from 'date-fns';
import { Download, Upload } from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { buildCourierSheet } from '../lib/courierSheet';
import { decodeTrackingFile, matchTracking, parseTrackingFile, type TrackingRow } from '../lib/trackingImport';
import { summarize } from '../model/runBulkDispatch';
import { useBulkDispatch } from '../model/useBulkDispatch';
import { useShippingQueue } from '../model/useShippingQueue';

type Props = {
    open: boolean;
    onClose: () => void;
};

/**
 * One screen for the daily shipping run:
 * 1. download the courier upload sheet for every order awaiting shipment,
 * 2. load the tracking file the courier program returns,
 * 3. mark everything shipped on the channels (and fulfil stock) in one run.
 */
export const BulkShipModal = ({ open, onClose }: Props) => {
    if (!open) return null;
    return <BulkShipModalBody onClose={onClose} />;
};

const BulkShipModalBody = ({ onClose }: { onClose: () => void }) => {
    const { t, i18n } = useTranslation();
    const ko = i18n.language?.startsWith('ko');
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const queue = useShippingQueue(userId, null, true);
    const bulk = useBulkDispatch(userId);
    const [carrier, setCarrier] = useState<ClientCarrierId>('cj');
    const [autoFulfill, setAutoFulfill] = useState(true);
    const [rows, setRows] = useState<TrackingRow[] | null>(null);
    const [fileError, setFileError] = useState<string | null>(null);
    const [exportNote, setExportNote] = useState<string | null>(null);

    const orders = queue.data ?? [];
    const liveMatch = useMemo(() => (rows ? matchTracking(rows, orders, carrier) : null), [rows, orders, carrier]);
    // Frozen at submit: shipping removes the orders from the queue, and re-matching the same file
    // afterwards would report every shipped order as "no matching order".
    const [submitted, setSubmitted] = useState<NonNullable<typeof liveMatch> | null>(null);
    const match = submitted ?? liveMatch;
    const resultRef = useRef<HTMLElement>(null);
    const summary = bulk.data ? summarize(bulk.data) : null;
    const running = bulk.isPending;

    const exportSheet = () => {
        const sheet = buildCourierSheet(orders);
        downloadCsv(sheet.csv, `courier-upload-${format(new Date(), 'yyyyMMdd-HHmm')}.csv`);
        setExportNote(
            sheet.missingRecipient
                ? t('orders.ship.exportMissing', { n: orders.length, missing: sheet.missingRecipient })
                : t('orders.ship.exported', { n: orders.length }),
        );
    };

    const loadFile = async (file: File | undefined) => {
        setFileError(null);
        setRows(null);
        setSubmitted(null);
        bulk.reset();
        if (!file) return;
        const parsed = parseTrackingFile(decodeTrackingFile(await file.arrayBuffer()));
        if (!parsed.ok) {
            setFileError(t(parsed.error === 'empty' ? 'orders.ship.fileEmpty' : 'orders.ship.fileColumns'));
            return;
        }
        setRows(parsed.rows);
    };

    const submit = () => {
        if (!match?.matched.length) return;
        setSubmitted(match);
        bulk.mutate({
            items: match.matched.map((m) => ({
                orderId: m.order.id,
                carrier: m.carrier,
                trackingNumber: m.trackingNumber,
            })),
            autoFulfill,
        });
    };

    const failures = (bulk.data ?? []).filter((r) => r.status === 'failed' || r.status === 'deferred');
    const orderNoById = useMemo(
        () => new Map((submitted?.matched ?? []).map((m) => [m.order.id, m.order.platform_order_id])),
        [submitted],
    );

    useEffect(() => {
        if (summary) resultRef.current?.scrollIntoView({ block: 'nearest' });
    }, [summary]);

    return (
        <ModalShell
            onClose={running ? () => {} : onClose}
            labelledBy="bulk-ship-title"
            contentClassName={modalPanel.formMd}
        >
            <div className={modalHeaderChrome}>
                <ModalHeader
                    titleId="bulk-ship-title"
                    title={t('orders.ship.title')}
                    subtitle={
                        <p className="mt-1 text-[13px] tracking-[0.14px] text-muted">{t('orders.ship.subtitle')}</p>
                    }
                    onClose={running ? () => {} : onClose}
                    className="px-8 pt-6 pb-5"
                />
            </div>

            <ModalScrollBody contentClassName="p-8 space-y-6">
                <section className="space-y-2">
                    <p className={labelCls}>{t('orders.ship.step1')}</p>
                    <div className="flex items-center gap-3">
                        <Button
                            variant="secondary"
                            onClick={exportSheet}
                            disabled={queue.isLoading || !orders.length || running}
                        >
                            <Download className="size-4" aria-hidden />
                            {t('orders.ship.export')}
                        </Button>
                        <span className="text-[13px] text-muted">
                            {queue.isLoading ? t('orders.ship.loading') : t('orders.ship.queue', { n: orders.length })}
                        </span>
                    </div>
                    {queue.error ? <p className={formErrorBoxCls}>{t('orders.ship.queueFailed')}</p> : null}
                    {exportNote ? <p className="text-[13px] text-muted">{exportNote}</p> : null}
                </section>

                <section className="space-y-2">
                    <p className={labelCls}>{t('orders.ship.step2')}</p>
                    <label className="inline-flex cursor-pointer items-center gap-2 rounded-lg border border-border px-3 py-2 text-[13px]">
                        <Upload className="size-4" aria-hidden />
                        {t('orders.ship.upload')}
                        <input
                            type="file"
                            accept=".csv,text/csv"
                            className="sr-only"
                            disabled={running}
                            onChange={(e) => void loadFile(e.target.files?.[0])}
                        />
                    </label>
                    <p className="text-xs text-muted">{t('orders.ship.uploadHint')}</p>
                    {fileError ? <p className={formErrorBoxCls}>{fileError}</p> : null}
                    {match ? (
                        <ul className="space-y-1 text-[13px]">
                            <li>{t('orders.ship.matched', { n: match.matched.length })}</li>
                            {match.unmatched.length ? (
                                <li className="text-warning">
                                    {t('orders.ship.unmatched', {
                                        n: match.unmatched.length,
                                        sample: match.unmatched
                                            .slice(0, 3)
                                            .map((r) => r.orderNo)
                                            .join(', '),
                                    })}
                                </li>
                            ) : null}
                            {match.invalid.length ? (
                                <li className="text-warning">
                                    {t('orders.ship.invalid', {
                                        n: match.invalid.length,
                                        rows: match.invalid
                                            .slice(0, 5)
                                            .map((r) => r.rowNumber)
                                            .join(', '),
                                    })}
                                </li>
                            ) : null}
                            {match.mangled.length ? (
                                <li className="text-warning">
                                    {t('orders.ship.mangled', {
                                        n: match.mangled.length,
                                        rows: match.mangled
                                            .slice(0, 5)
                                            .map((r) => r.rowNumber)
                                            .join(', '),
                                    })}
                                </li>
                            ) : null}
                            {match.duplicates.length ? (
                                <li className="text-warning">
                                    {t('orders.ship.duplicates', { n: match.duplicates.length })}
                                </li>
                            ) : null}
                        </ul>
                    ) : null}
                </section>

                <section className="space-y-3">
                    <p className={labelCls}>{t('orders.ship.step3')}</p>
                    <div>
                        <label className={labelCls} htmlFor="bulk-ship-carrier">
                            {t('orders.ship.defaultCarrier')}
                        </label>
                        <FormSelect
                            id="bulk-ship-carrier"
                            value={carrier}
                            disabled={running}
                            onChange={(e) => setCarrier(e.target.value as ClientCarrierId)}
                        >
                            {CARRIER_OPTIONS.map((c) => (
                                <option key={c.id} value={c.id}>
                                    {ko ? c.labelKo : c.labelEn}
                                </option>
                            ))}
                        </FormSelect>
                    </div>
                    <label className="flex items-start gap-2 text-[13px]">
                        <input
                            type="checkbox"
                            className={checkboxCls}
                            checked={autoFulfill}
                            disabled={running}
                            onChange={(e) => setAutoFulfill(e.target.checked)}
                        />
                        <span>
                            {t('orders.ship.autoFulfill')}
                            <span className="block text-xs text-muted">{t('orders.ship.autoFulfillHint')}</span>
                        </span>
                    </label>
                </section>

                {bulk.progress && (running || summary) ? (
                    <section className="space-y-2" aria-live="polite">
                        <progress
                            className="h-2 w-full"
                            max={bulk.progress.total}
                            value={bulk.progress.done}
                            aria-label={t('orders.ship.progressLabel')}
                        />
                        <p className="text-[13px] text-muted">
                            {t('orders.ship.progress', {
                                done: bulk.progress.done,
                                total: bulk.progress.total,
                                waiting: bulk.progress.waiting,
                            })}
                        </p>
                    </section>
                ) : null}

                {summary ? (
                    <section ref={resultRef} className="space-y-1 text-[13px]" aria-live="polite">
                        <p>{t('orders.ship.resultSent', { n: summary.sent, fulfilled: summary.fulfilled })}</p>
                        {summary.fulfillFailed ? (
                            <p className="text-warning">
                                {t('orders.ship.resultFulfillFailed', { n: summary.fulfillFailed })}
                            </p>
                        ) : null}
                        {failures.length ? (
                            <div className={formErrorBoxCls}>
                                <p>{t('orders.ship.resultFailed', { n: failures.length })}</p>
                                <ul className="mt-1 max-h-32 overflow-auto">
                                    {failures.slice(0, 50).map((f) => (
                                        <li key={f.orderId}>
                                            {orderNoById.get(f.orderId) ?? f.orderId}: {f.error ?? f.status}
                                        </li>
                                    ))}
                                </ul>
                            </div>
                        ) : null}
                    </section>
                ) : null}
                {bulk.error ? <p className={formErrorBoxCls}>{String(bulk.error)}</p> : null}
            </ModalScrollBody>

            <ModalFooter
                onCancel={running ? bulk.cancel : onClose}
                cancelLabel={running ? t('orders.ship.stop') : summary ? t('common.close') : undefined}
                onPrimary={submit}
                primaryDisabled={running || !match?.matched.length || !!summary}
                primaryLabel={
                    running ? t('orders.ship.submitting') : t('orders.ship.submit', { n: match?.matched.length ?? 0 })
                }
            />
        </ModalShell>
    );
};
