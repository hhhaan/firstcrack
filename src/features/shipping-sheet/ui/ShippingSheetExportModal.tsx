import type { OrderWithLines } from '@entities/order';
import { useFetchShippingRecipients } from '@entities/order-dispatch';
import { CARRIER_OPTIONS, type ClientCarrierId } from '@shared/lib/carriers';
import { downloadBlob } from '@shared/lib/download';
import { buildShippingSheetRows } from '@shared/lib/shipping-sheet/sheet';
import { FormSelect } from '@shared/ui/FormSelect';
import { formErrorBoxCls, labelCls, modalHeaderChrome } from '@shared/ui/form-styles';
import { ModalFooter } from '@shared/ui/modal-shell/ModalFooter';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { format } from 'date-fns';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

type Props = {
    /** Orders already filtered with `isSheetEligible`. */
    orders: OrderWithLines[];
    onClose: () => void;
};

const MAX_PER_REQUEST = 300;

/** Mounted fresh on open, so carrier and result reset each time. */
export const ShippingSheetExportModal = ({ orders, onClose }: Props) => {
    const { t, i18n } = useTranslation();
    const fetchRecipients = useFetchShippingRecipients();
    const [carrier, setCarrier] = useState<ClientCarrierId>('cj');
    const [error, setError] = useState<string | null>(null);
    const [skipped, setSkipped] = useState<{ platformOrderId: string; reason: string }[]>([]);
    const ko = i18n.language?.startsWith('ko');

    const exportSheet = async () => {
        setError(null);
        setSkipped([]);
        try {
            const ids = orders.map((o) => o.id);
            const rows = [];
            const missing = [];
            for (let i = 0; i < ids.length; i += MAX_PER_REQUEST) {
                const res = await fetchRecipients.mutateAsync(ids.slice(i, i + MAX_PER_REQUEST));
                rows.push(...res.rows);
                missing.push(...res.missing);
            }
            const byId = new Map(orders.map((o) => [o.id, o]));
            setSkipped(
                missing.map((m) => ({
                    platformOrderId: byId.get(m.orderId)?.platform_order_id ?? m.orderId,
                    reason: m.reason,
                })),
            );
            if (!rows.length) {
                setError(t('orders.shippingSheet.noRecipients'));
                return;
            }
            const grid = buildShippingSheetRows(rows, new Map(orders.map((o) => [o.id, o.order_lines])));
            const { default: writeXlsxFile } = await import('write-excel-file/browser');
            // Every cell is text: order and tracking numbers must keep their digits and leading zeros.
            const blob = await writeXlsxFile([
                {
                    sheet: t('orders.shippingSheet.sheetName'),
                    data: grid.map((r) => r.map((value) => ({ type: String, value }))),
                },
            ]).toBlob();
            const label = CARRIER_OPTIONS.find((c) => c.id === carrier);
            downloadBlob(
                blob,
                `${t('orders.shippingSheet.filePrefix')}_${ko ? label?.labelKo : label?.labelEn}_${format(new Date(), 'yyyyMMdd-HHmm')}.xlsx`,
            );
            if (!missing.length) onClose();
        } catch (e) {
            setError(e instanceof Error ? e.message : String(e));
        }
    };

    return (
        <ModalShell onClose={onClose} labelledBy="shipping-sheet-title" contentClassName={modalPanel.formSm}>
            <div className={modalHeaderChrome}>
                <ModalHeader
                    titleId="shipping-sheet-title"
                    title={t('orders.shippingSheet.title')}
                    subtitle={
                        <p className="mt-1 text-[13px] tracking-[0.14px] text-muted">
                            {t('orders.shippingSheet.subtitle', { n: orders.length })}
                        </p>
                    }
                    onClose={onClose}
                    className="px-8 pt-6 pb-5"
                />
            </div>

            <ModalScrollBody contentClassName="p-8 space-y-5">
                <div>
                    <label className={labelCls} htmlFor="shipping-sheet-carrier">
                        {t('orders.dispatch.carrier')}
                    </label>
                    <FormSelect
                        id="shipping-sheet-carrier"
                        value={carrier}
                        onChange={(e) => setCarrier(e.target.value as ClientCarrierId)}
                    >
                        {CARRIER_OPTIONS.map((c) => (
                            <option key={c.id} value={c.id}>
                                {ko ? c.labelKo : c.labelEn}
                            </option>
                        ))}
                    </FormSelect>
                </div>
                <p className="text-[13px] leading-5 text-secondary">{t('orders.shippingSheet.howTo')}</p>
                {skipped.length ? (
                    <div className={formErrorBoxCls}>
                        <p>{t('orders.shippingSheet.skipped', { n: skipped.length })}</p>
                        <ul className="mt-1 list-disc pl-4">
                            {skipped.slice(0, 10).map((s) => (
                                <li key={s.platformOrderId}>
                                    {s.platformOrderId}:{' '}
                                    {t(`orders.shippingSheet.reason.${s.reason}`, { defaultValue: s.reason })}
                                </li>
                            ))}
                        </ul>
                    </div>
                ) : null}
                {error ? <p className={formErrorBoxCls}>{error}</p> : null}
            </ModalScrollBody>

            <ModalFooter
                onCancel={onClose}
                cancelLabel={skipped.length ? t('common.close') : undefined}
                onPrimary={() => void exportSheet()}
                primaryDisabled={fetchRecipients.isPending || !orders.length}
                primaryLabel={
                    fetchRecipients.isPending ? t('orders.shippingSheet.exporting') : t('orders.shippingSheet.export')
                }
            />
        </ModalShell>
    );
};
