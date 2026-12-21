import { type BulkDispatchOutcome, useBulkDispatchOrders, useFindOrdersByPlatformIds } from '@entities/order-dispatch';
import { useActiveWorkspace } from '@entities/organization';
import { CARRIER_OPTIONS, type ClientCarrierId } from '@shared/lib/carriers';
import { salesChannelInfo } from '@shared/lib/sales-channels';
import { matchResultEntries, parseResultRows, type ResultMatch } from '@shared/lib/shipping-sheet/sheet';
import { confirmDialog } from '@shared/ui/confirm-dialog/confirmDialog';
import { FormSelect } from '@shared/ui/FormSelect';
import { formErrorBoxCls, labelCls, modalHeaderChrome } from '@shared/ui/form-styles';
import { ModalFooter } from '@shared/ui/modal-shell/ModalFooter';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { FileUp } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ResultFileError, readResultFile } from '../api/readResultFile';

type Props = { onClose: () => void };

type Preview = ResultMatch & { fileName: string; skippedRows: number[]; cancelled: string[] };

/** Mounted fresh on open. Reads a carrier result file and marks every matched order shipped. */
export const TrackingImportModal = ({ onClose }: Props) => {
    const { t, i18n } = useTranslation();
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const findOrders = useFindOrdersByPlatformIds(userId);
    const bulkDispatch = useBulkDispatchOrders(userId);
    const input = useRef<HTMLInputElement>(null);
    const [carrier, setCarrier] = useState<ClientCarrierId>('cj');
    const [preview, setPreview] = useState<Preview | null>(null);
    const [error, setError] = useState<string | null>(null);
    const [progress, setProgress] = useState(0);
    const [outcomes, setOutcomes] = useState<BulkDispatchOutcome[] | null>(null);
    const ko = i18n.language?.startsWith('ko');
    const busy = findOrders.isPending || bulkDispatch.isPending;

    const readFile = async (file: File) => {
        setError(null);
        setPreview(null);
        setOutcomes(null);
        try {
            const parsed = parseResultRows(await readResultFile(file));
            if (!parsed.ok) {
                setError(t(`orders.trackingImport.parse.${parsed.reason}`));
                return;
            }
            const numbers = [...new Set(parsed.entries.map((e) => e.orderNumber))];
            const found = numbers.length ? await findOrders.mutateAsync(numbers) : [];
            const cancelled = found.filter((o) => o.status === 'cancelled' || o.status === 'refunded');
            const live = found.filter((o) => !cancelled.includes(o));
            const match = matchResultEntries(parsed.entries, live);
            setPreview({
                ...match,
                // Cancelled orders are known, not unknown: keep them out of both lists' counts.
                unknown: match.unknown.filter(
                    (u) =>
                        !cancelled.some(
                            (c) =>
                                c.platform_order_id === u.orderNumber &&
                                (u.platform == null || c.platform === u.platform),
                        ),
                ),
                cancelled: cancelled.map((c) => c.platform_order_id),
                fileName: file.name,
                skippedRows: parsed.skippedRows,
            });
        } catch (e) {
            setError(
                e instanceof ResultFileError
                    ? t(`orders.trackingImport.file.${e.code}`)
                    : e instanceof Error
                      ? e.message
                      : String(e),
            );
        }
    };

    const send = async () => {
        if (!preview?.matched.length) return;
        const label = CARRIER_OPTIONS.find((c) => c.id === carrier);
        const ok = await confirmDialog({
            title: t('orders.trackingImport.confirmTitle', { n: preview.matched.length }),
            message: t('orders.trackingImport.confirmBody', { carrier: ko ? label?.labelKo : label?.labelEn }),
            confirmLabel: t('orders.trackingImport.send', { n: preview.matched.length }),
            cancelLabel: t('common.cancel'),
        });
        if (!ok) return;
        setProgress(0);
        const result = await bulkDispatch.mutateAsync({
            carrier,
            items: preview.matched.map((m) => ({
                orderId: m.orderId,
                trackingNumber: m.trackingNumber,
                trackingNumbers: m.trackingNumbers,
            })),
            onProgress: setProgress,
        });
        setOutcomes(result);
    };

    const numberOf = (orderId: string) =>
        preview?.matched.find((m) => m.orderId === orderId)?.platformOrderId ?? orderId;
    const failed = outcomes?.filter((o) => !o.ok) ?? [];
    // Smart Store and Cafe24 show one tracking number per product line; extra boxes stay in the app.
    const firstBoxOnly = preview?.multiBox.filter((m) => !salesChannelInfo(m.platform)?.multiTracking) ?? [];
    const sent = outcomes ? outcomes.length - failed.length : 0;

    return (
        <ModalShell
            onClose={onClose}
            labelledBy="tracking-import-title"
            contentClassName={modalPanel.formSm}
            dismissable={!bulkDispatch.isPending}
        >
            <div className={modalHeaderChrome}>
                <ModalHeader
                    titleId="tracking-import-title"
                    title={t('orders.trackingImport.title')}
                    subtitle={
                        <p className="mt-1 text-[13px] tracking-[0.14px] text-muted">
                            {t('orders.trackingImport.subtitle')}
                        </p>
                    }
                    onClose={onClose}
                    className="px-8 pt-6 pb-5"
                />
            </div>

            <ModalScrollBody contentClassName="p-8 space-y-5">
                <div>
                    <label className={labelCls} htmlFor="tracking-import-carrier">
                        {t('orders.dispatch.carrier')}
                    </label>
                    <FormSelect
                        id="tracking-import-carrier"
                        value={carrier}
                        disabled={busy || !!outcomes}
                        onChange={(e) => setCarrier(e.target.value as ClientCarrierId)}
                    >
                        {CARRIER_OPTIONS.map((c) => (
                            <option key={c.id} value={c.id}>
                                {ko ? c.labelKo : c.labelEn}
                            </option>
                        ))}
                    </FormSelect>
                </div>

                <input
                    ref={input}
                    type="file"
                    accept=".xlsx,.xls,.csv"
                    className="hidden"
                    aria-label={t('orders.trackingImport.chooseFile')}
                    onChange={(event) => {
                        const file = event.target.files?.[0];
                        event.target.value = '';
                        if (file) void readFile(file);
                    }}
                />
                <SurfaceButton size="md" disabled={busy} onClick={() => input.current?.click()}>
                    <FileUp size={15} aria-hidden="true" />
                    {preview ? preview.fileName : t('orders.trackingImport.chooseFile')}
                </SurfaceButton>

                {preview && !outcomes ? (
                    <ul className="space-y-1 text-[13px] leading-5 text-secondary">
                        <li className="font-medium text-primary">
                            {t('orders.trackingImport.matched', { n: preview.matched.length })}
                        </li>
                        {preview.unknown.length ? (
                            <li>
                                {t('orders.trackingImport.unknown', {
                                    n: preview.unknown.length,
                                    list: preview.unknown
                                        .slice(0, 5)
                                        .map((u) => u.orderNumber)
                                        .join(', '),
                                })}
                            </li>
                        ) : null}
                        {preview.cancelled.length ? (
                            <li>{t('orders.trackingImport.cancelled', { n: preview.cancelled.length })}</li>
                        ) : null}
                        {preview.multiBox.length ? (
                            <li>
                                {t('orders.trackingImport.multiBox', {
                                    n: preview.multiBox.length,
                                    list: preview.multiBox
                                        .slice(0, 5)
                                        .map((m) => `${m.matchKey} (${m.count})`)
                                        .join(', '),
                                })}
                            </li>
                        ) : null}
                        {firstBoxOnly.length ? (
                            <li>{t('orders.trackingImport.firstBoxOnly', { n: firstBoxOnly.length })}</li>
                        ) : null}
                        {preview.tooMany.length ? (
                            <li>
                                {t('orders.trackingImport.tooMany', {
                                    n: preview.tooMany.length,
                                    list: preview.tooMany.slice(0, 5).join(', '),
                                })}
                            </li>
                        ) : null}
                        {preview.ambiguous.length ? (
                            <li>
                                {t('orders.trackingImport.ambiguous', {
                                    n: preview.ambiguous.length,
                                    list: preview.ambiguous.slice(0, 5).join(', '),
                                })}
                            </li>
                        ) : null}
                        {preview.skippedRows.length ? (
                            <li>
                                {t('orders.trackingImport.skippedRows', {
                                    list: preview.skippedRows.slice(0, 10).join(', '),
                                })}
                            </li>
                        ) : null}
                    </ul>
                ) : null}

                {bulkDispatch.isPending && preview ? (
                    <p aria-live="polite" className="text-[13px] text-secondary">
                        {t('orders.trackingImport.progress', { done: progress, total: preview.matched.length })}
                    </p>
                ) : null}

                {outcomes ? (
                    <div className="space-y-2 text-[13px] leading-5">
                        <p className="font-medium text-primary">
                            {t('orders.trackingImport.done', { sent, failed: failed.length })}
                        </p>
                        {failed.length ? (
                            <ul className={formErrorBoxCls}>
                                {failed.slice(0, 20).map((f) => (
                                    <li key={f.orderId}>
                                        {numberOf(f.orderId)}: {f.error ?? t('orders.dispatch.failed')}
                                    </li>
                                ))}
                            </ul>
                        ) : null}
                        {outcomes.some((o) => o.fulfillError) ? (
                            <p className="text-secondary">{t('orders.trackingImport.fulfillPending')}</p>
                        ) : null}
                    </div>
                ) : null}

                {error ? <p className={formErrorBoxCls}>{error}</p> : null}
            </ModalScrollBody>

            <ModalFooter
                onCancel={onClose}
                cancelLabel={outcomes ? t('common.close') : undefined}
                onPrimary={() => void send()}
                primaryDisabled={busy || !!outcomes || !preview?.matched.length}
                primaryLabel={
                    bulkDispatch.isPending
                        ? t('orders.dispatch.submitting')
                        : t('orders.trackingImport.send', { n: preview?.matched.length ?? 0 })
                }
            />
        </ModalShell>
    );
};
