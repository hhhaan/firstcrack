import { useWorkspaceMembers } from '@entities/organization';
import {
    PACKAGING_CHECKLIST_KEYS,
    type PackagingRun,
    type PackagingRunInput,
    packagingErrorCode,
    useInspectPackaging,
    usePackagingWorkOrder,
    useRecordPackaging,
} from '@entities/packaging-run';
import { cn } from '@shared/lib/cn';
import { downloadPdf } from '@shared/lib/download';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { logger } from '@shared/lib/logger';
import { grindLabelKey } from '@shared/lib/product-grind';
import { useToastStore } from '@shared/store/toast';
import { Button } from '@shared/ui/Button';
import { confirmDialog } from '@shared/ui/confirm-dialog/confirmDialog';
import { capsLabelCls, formErrorBoxCls, modalHeaderChrome } from '@shared/ui/form-styles';
import { IconButton } from '@shared/ui/IconButton';
import { ModalFooter } from '@shared/ui/modal-shell/ModalFooter';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { SegmentedControl } from '@shared/ui/SegmentedControl';
import { format } from 'date-fns';
import { ChevronDown, ChevronUp, PackageCheck, Printer } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { composePackaging, formatLot, lotName, type PackagingRow, roastDate } from '../lib/compose';
import { composePackagingLabels, composePackagingSheet } from '../lib/export-pdf';
import { PackagingRunList } from './PackagingRunList';
import { PackRunForm } from './PackRunForm';

type Props = { open: boolean; onClose: () => void; userId: string };

const ERROR_KEYS = {
    packaging_source_failed_qc: 'sourceFailedQc',
    packaging_source_mismatch: 'sourceMismatch',
    packaging_product_not_found: 'productNotFound',
    packaging_already_inspected: 'alreadyInspected',
    work_assignee_not_member: 'assigneeNotMember',
} as const;

const EMPTY = { products: [], sources: [], runs: [] };
/** One label is one page; more than this is a job for the printer's own copy count. */
const MAX_LABELS = 500;

const kg = (grams: number) => (grams / 1000).toFixed(2);

/** What to pack for open orders, from which stock, and every completion with its inspection. */
export const PackagingModal = ({ open, onClose, userId }: Props) => {
    if (!open) return null;
    return <PackagingBody onClose={onClose} userId={userId} />;
};

const PackagingBody = ({ onClose, userId }: Omit<Props, 'open'>) => {
    const { t } = useTranslation();
    const query = usePackagingWorkOrder(userId);
    const work = query.data ?? EMPTY;
    const { data: members = EMPTY_ARRAY } = useWorkspaceMembers(userId);
    const record = useRecordPackaging(userId);
    const inspect = useInspectPackaging(userId);
    const [view, setView] = useState<'product' | 'order'>('product');
    const [expanded, setExpanded] = useState<string | null>(null);
    const [printing, setPrinting] = useState(false);
    const composed = useMemo(() => composePackaging(work), [work]);
    const ready = composed.rows.filter((r) => r.readyUnits > 0);
    const busy = record.isPending || inspect.isPending;

    // Names only: contact details never stand in for a name.
    const assignees = useMemo(
        () => [
            { id: userId, label: t('schedule.workOrder.owner') },
            ...members
                .filter((m) => m.user_id !== userId)
                .map((m) => ({
                    id: m.user_id,
                    label:
                        m.display_name ||
                        m.business_name ||
                        t('schedule.workOrder.member', { id: m.user_id.slice(0, 8) }),
                })),
        ],
        [members, userId, t],
    );
    const assigneeName = (id: string) => assignees.find((a) => a.id === id)?.label ?? null;

    const toast = (key: string, tone: 'success' | 'error') =>
        useToastStore.getState().show(t(`orders.packaging.${key}`), tone);
    // The mutation cache already reported it; this only tells the user.
    const onError = (err: unknown) => {
        const code = packagingErrorCode(err);
        toast(`error.${code ? ERROR_KEYS[code] : 'saveFailed'}`, 'error');
    };

    const save = (runs: PackagingRunInput[]) =>
        record.mutate(runs, {
            onSuccess: () => {
                setExpanded(null);
                toast('saved', 'success');
            },
            onError,
        });

    const packAllReady = async () => {
        const units = ready.reduce((sum, r) => sum + r.readyUnits, 0);
        const confirmed = await confirmDialog({
            title: t('orders.packaging.packReadyTitle', { units }),
            message: ready.map((r) => `${r.name} × ${r.readyUnits}`).join('\n'),
            confirmLabel: t('orders.packaging.form.submit'),
        });
        if (confirmed) save(ready.map((r) => ({ product_id: r.product_id, units_packed: r.readyUnits })));
    };

    const spec = (r: Pick<PackagingRow, 'net_weight_grams' | 'grind' | 'package_material'>) =>
        [`${r.net_weight_grams} g`, t(grindLabelKey(r.grind)), r.package_material].filter(Boolean).join(' · ');
    const totals = t('orders.packaging.totals', {
        left: composed.unitsLeft,
        ready: composed.unitsReady,
        orders: composed.orders.length,
    });

    const print = async (filename: string, compose: () => Promise<Uint8Array>) => {
        setPrinting(true);
        try {
            downloadPdf(await compose(), filename);
            useToastStore.getState().show(t('schedule.workOrder.saved', { filename }), 'success');
        } catch (err) {
            logger.capture(err, { context: 'packaging-work-order.pdf' });
            toast('error.printFailed', 'error');
        } finally {
            setPrinting(false);
        }
    };

    const col = (key: string) => t(`orders.packaging.col.${key}`);
    const printSheet = () =>
        print(`PK-${format(new Date(), 'yyyyMMdd-HHmm')}.pdf`, () =>
            composePackagingSheet({
                title: t('orders.packaging.title'),
                meta: [`${t('schedule.workOrder.printedAt')} ${format(new Date(), 'yyyy-MM-dd HH:mm')}`],
                totals,
                columns: {
                    product: col('product'),
                    spec: col('spec'),
                    ordered: col('ordered'),
                    onHand: col('onHand'),
                    left: col('left'),
                    ready: col('ready'),
                    lots: col('lots'),
                    orders: col('orders'),
                    packed: col('packed'),
                    done: t('schedule.workOrder.col.done'),
                },
                rows: composed.rows.map((r) => ({
                    id: r.product_id,
                    product: [r.name, r.source_name].filter(Boolean).join('\n'),
                    spec: spec(r),
                    ordered: String(r.ordered_units),
                    onHand: String(r.on_hand_units),
                    left: String(r.shortfall_units),
                    ready: String(r.readyUnits),
                    lots: r.lots.slice(0, 3).map(formatLot).join('\n') || '—',
                    orders: r.orders.map((o) => `${o.platform_order_id} × ${o.units}`).join('\n'),
                })),
                checklistTitle: t('orders.packaging.checklistTitle'),
                checklist: PACKAGING_CHECKLIST_KEYS.map((k) => t(`orders.packaging.checklist.${k}`)),
                signatures: [t('orders.packaging.form.assignee'), t('schedule.workOrder.checkedBy')],
            }),
        );

    const printLabels = (run: PackagingRun) => {
        const dates = [...new Set(run.sources.map(roastDate).filter(Boolean))].join(', ');
        const lots = run.sources.map(lotName).join(', ');
        return print(`labels-${run.id.slice(0, 8)}.pdf`, () =>
            composePackagingLabels({
                name: run.product_name,
                spec: [`${run.net_weight_grams} g`, run.grind ? t(grindLabelKey(run.grind)) : null]
                    .filter(Boolean)
                    .join(' · '),
                lines: [
                    dates ? `${t('orders.packaging.label.roasted')} ${dates}` : null,
                    lots ? `${t('orders.packaging.label.lot')} ${lots}` : null,
                    `${t('orders.packaging.label.packed')} ${format(new Date(run.created_at), 'yyyy-MM-dd')}`,
                ].filter((line) => line != null),
                copies: Math.min(MAX_LABELS, run.units_packed - (run.inspection_failed_units ?? 0)),
            }),
        );
    };

    const th = cn(capsLabelCls, 'pb-2 pr-3');
    const num = 'py-2.5 pr-3 text-right font-mono';
    return (
        <ModalShell onClose={onClose} labelledBy="packaging-title" contentClassName={modalPanel.compare}>
            <div className={modalHeaderChrome}>
                <ModalHeader
                    titleId="packaging-title"
                    title={t('orders.packaging.title')}
                    subtitle={<p className="mt-1 text-[13px] text-muted">{totals}</p>}
                    onClose={onClose}
                    className="px-8 pt-6 pb-5"
                />
            </div>
            <ModalScrollBody contentClassName="p-8">
                {query.isError ? (
                    <p role="alert" className={cn(formErrorBoxCls, 'mb-4')}>
                        {t('orders.packaging.error.loadFailed')}
                    </p>
                ) : null}
                <div className="mb-4 flex items-center justify-between">
                    <SegmentedControl
                        aria-label={t('orders.packaging.view.label')}
                        value={view}
                        onValueChange={setView}
                        options={(['product', 'order'] as const).map((value) => ({
                            value,
                            label: t(`orders.packaging.view.${value}`),
                        }))}
                    />
                    <Button
                        size="sm"
                        variant="secondary"
                        className="gap-1.5"
                        disabled={busy || ready.length === 0}
                        onClick={() => void packAllReady()}
                    >
                        <PackageCheck size={14} />
                        {t('orders.packaging.packReady', { units: composed.unitsReady })}
                    </Button>
                </div>

                {query.isLoading ? (
                    <p role="status" className="text-[13px] text-muted">
                        {t('orders.packaging.loading')}
                    </p>
                ) : composed.rows.length === 0 ? (
                    query.isError ? null : (
                        <p className="text-[13px] text-muted">{t('orders.packaging.empty')}</p>
                    )
                ) : view === 'order' ? (
                    <ul className="divide-y divide-border-subtle">
                        {composed.orders.map((o) => (
                            <li key={o.orderId} className="flex gap-6 py-2.5 text-[13px]">
                                <span className="w-56 shrink-0 font-mono text-primary">
                                    {o.number}
                                    <span className="ml-2 text-xs text-muted">{o.platform}</span>
                                </span>
                                <span className="text-secondary">
                                    {o.items.map((i) => `${i.name} × ${i.units}`).join(', ')}
                                </span>
                            </li>
                        ))}
                    </ul>
                ) : (
                    <table className="w-full border-collapse text-left">
                        <thead>
                            <tr className="border-b border-border-subtle">
                                <th className={th}>{col('product')}</th>
                                <th className={th}>{col('spec')}</th>
                                <th className={cn(th, 'text-right')}>{col('ordered')}</th>
                                <th className={cn(th, 'text-right')}>{col('onHand')}</th>
                                <th className={cn(th, 'text-right')}>{col('left')}</th>
                                <th className={cn(th, 'text-right')}>{col('ready')}</th>
                                <th className={cn(th, 'text-right')}>{col('bulk')}</th>
                                <th className={th}>{col('status')}</th>
                                <th className={th}>{col('orders')}</th>
                                <th className="pb-2" aria-label={t('orders.packaging.record')} />
                            </tr>
                        </thead>
                        <tbody>
                            {composed.rows.map((r) => {
                                const open = expanded === r.product_id;
                                return (
                                    <Fragment key={r.product_id}>
                                        <tr className="border-b border-border-subtle align-top text-[13px] last:border-0">
                                            <td className="py-2.5 pr-3">
                                                <div className="font-medium text-primary">{r.name}</div>
                                                {r.source_name ? (
                                                    <div className="text-xs text-muted">{r.source_name}</div>
                                                ) : null}
                                            </td>
                                            <td className="py-2.5 pr-3 text-secondary">{spec(r)}</td>
                                            <td className={num}>{r.ordered_units}</td>
                                            <td className={num}>{r.on_hand_units}</td>
                                            <td className={cn(num, 'font-semibold')}>{r.shortfall_units}</td>
                                            <td className={num}>{r.bulk_grams == null ? '—' : r.readyUnits}</td>
                                            <td className={cn(num, (r.bulk_grams ?? 0) < 0 && 'text-danger')}>
                                                {r.bulk_grams == null ? '—' : `${kg(r.bulk_grams)} kg`}
                                            </td>
                                            <td className="py-2.5 pr-3">
                                                <div
                                                    className={
                                                        r.status === 'covered' ? 'text-success' : 'text-secondary'
                                                    }
                                                >
                                                    {t(`orders.packaging.status.${r.status}`)}
                                                </div>
                                                {r.waitingFor ? (
                                                    <div className="text-xs text-warning">
                                                        {t(`orders.packaging.waiting.${r.waitingFor}`)}
                                                    </div>
                                                ) : null}
                                            </td>
                                            <td className="py-2.5 pr-3 font-mono">
                                                {r.orders.map((o) => (
                                                    <div key={o.order_id}>
                                                        {o.platform_order_id} × {o.units}
                                                    </div>
                                                ))}
                                            </td>
                                            <td className="py-2.5 text-right">
                                                <IconButton
                                                    aria-label={t('orders.packaging.record')}
                                                    aria-expanded={open}
                                                    onClick={() => setExpanded(open ? null : r.product_id)}
                                                >
                                                    {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                                </IconButton>
                                            </td>
                                        </tr>
                                        {open ? (
                                            <tr className="border-b border-border-subtle">
                                                <td colSpan={10} className="pb-3">
                                                    <PackRunForm
                                                        row={r}
                                                        assignees={assignees}
                                                        saving={busy}
                                                        onSubmit={(input) => save([input])}
                                                    />
                                                </td>
                                            </tr>
                                        ) : null}
                                    </Fragment>
                                );
                            })}
                        </tbody>
                    </table>
                )}

                {query.data ? (
                    <PackagingRunList
                        runs={work.runs}
                        assigneeName={assigneeName}
                        saving={busy}
                        printing={printing}
                        onInspect={(runId, failedUnits, note) =>
                            inspect.mutate({ runId, failedUnits, note }, { onError })
                        }
                        onPrintLabels={(run) => void printLabels(run)}
                    />
                ) : null}
            </ModalScrollBody>
            <ModalFooter
                onCancel={onClose}
                cancelLabel={t('common.close')}
                onPrimary={() => void printSheet()}
                primaryDisabled={printing || !query.data || query.isError || composed.rows.length === 0}
                primaryLabel={
                    <span className="inline-flex items-center gap-1.5">
                        <Printer size={14} />
                        {t(printing ? 'schedule.workOrder.printing' : 'schedule.workOrder.print')}
                    </span>
                }
            />
        </ModalShell>
    );
};
