import { useMachines } from '@entities/machine';
import { useBatchOrderAllocations } from '@entities/order';
import { useRoastProfiles } from '@entities/roast-profile';
import { cn } from '@shared/lib/cn';
import { downloadPdf } from '@shared/lib/download';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { logger } from '@shared/lib/logger';
import { useToastStore } from '@shared/store/toast';
import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { Button } from '@shared/ui/Button';
import { capsLabelCls, formErrorBoxCls, modalHeaderChrome } from '@shared/ui/form-styles';
import { ModalFooter } from '@shared/ui/modal-shell/ModalFooter';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { format } from 'date-fns';
import { Flame, Printer } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { composeWorkOrder, formatDuration, formatOrderRef, toWorkOrderProfile, type WorkOrder } from '../lib/compose';
import { composeWorkOrderPdf } from '../lib/export-pdf';
import type { WorkOrderPdfLabels } from '../lib/pdf-labels';

type Props = {
    open: boolean;
    onClose: () => void;
    userId: string;
    /** yyyy-MM-dd */
    date: string;
    batches: readonly PlanBatchWithProgress[];
    /** The schedule's own start path (Active Roast handoff). Never starts the roaster by itself. */
    onStart: (batch: PlanBatchWithProgress) => void;
};

const CHECKLIST_KEYS = ['preheat', 'lot', 'profile', 'weigh', 'clean'] as const;

/** Read-only operational view of one roast day: what to roast, in order, for which orders. */
export const WorkOrderModal = ({ open, onClose, userId, date, batches, onStart }: Props) => {
    if (!open) return null;
    return <WorkOrderBody onClose={onClose} userId={userId} date={date} batches={batches} onStart={onStart} />;
};

const WorkOrderBody = ({ onClose, userId, date, batches, onStart }: Omit<Props, 'open'>) => {
    const { t } = useTranslation();
    const profilesQuery = useRoastProfiles(userId);
    const profileRows = profilesQuery.data ?? EMPTY_ARRAY;
    const machines = useMachines((s) => s.machines);
    const batchIds = useMemo(() => batches.map((b) => b.id), [batches]);
    const allocationsQuery = useBatchOrderAllocations(batchIds);
    const allocations = allocationsQuery.data ?? EMPTY_ARRAY;
    // Printing before these arrive (or after they fail) would hand out a sheet with no orders or times.
    const loading = profilesQuery.isLoading || allocationsQuery.isLoading;
    const loadFailed = profilesQuery.isError || allocationsQuery.isError;
    const [printing, setPrinting] = useState(false);

    const workOrder = useMemo(() => {
        const machineById = new Map(machines.map((m) => [m.id, m.name || m.displayName]));
        return composeWorkOrder({
            date,
            batches,
            profiles: profileRows.map(toWorkOrderProfile),
            machineName: (id) => machineById.get(id) ?? null,
            allocations,
        });
    }, [date, batches, profileRows, machines, allocations]);

    const batchById = useMemo(() => new Map(batches.map((b) => [b.id, b])), [batches]);

    const totalsText = (wo: WorkOrder) =>
        t('schedule.workOrder.totals', {
            batches: wo.totals.batches,
            remaining: wo.totals.remainingBatches,
            green: wo.totals.greenKg.toFixed(2),
            roasted: wo.totals.targetRoastedKg.toFixed(2),
            duration: formatDuration(wo.totals.durationSeconds),
        });

    const pdfLabels = (wo: WorkOrder): WorkOrderPdfLabels => ({
        title: t('schedule.workOrder.title'),
        number: t('schedule.workOrder.number'),
        date: t('schedule.workOrder.date'),
        printedAt: t('schedule.workOrder.printedAt'),
        totals: totalsText(wo),
        sequence: '#',
        bean: t('schedule.workOrder.col.bean'),
        machine: t('schedule.workOrder.col.machine'),
        batches: t('schedule.workOrder.col.batches'),
        input: t('schedule.workOrder.col.input'),
        target: t('schedule.workOrder.col.target'),
        loss: t('schedule.workOrder.col.loss'),
        profile: t('schedule.workOrder.col.profile'),
        duration: t('schedule.workOrder.col.duration'),
        orders: t('schedule.workOrder.col.orders'),
        orderClosed: t('schedule.workOrder.orderClosed'),
        notes: t('schedule.workOrder.col.notes'),
        done: t('schedule.workOrder.col.done'),
        roaster: t('schedule.workOrder.roaster'),
        checkedBy: t('schedule.workOrder.checkedBy'),
        checklistTitle: t('schedule.workOrder.checklistTitle'),
        checklist: CHECKLIST_KEYS.map((k) => t(`schedule.workOrder.checklist.${k}`)),
        empty: t('schedule.workOrder.empty'),
    });

    const print = async () => {
        setPrinting(true);
        try {
            const bytes = await composeWorkOrderPdf({
                workOrder,
                labels: pdfLabels(workOrder),
                printedAt: format(new Date(), 'yyyy-MM-dd HH:mm'),
            });
            const filename = `${workOrder.number}.pdf`;
            downloadPdf(bytes, filename);
            useToastStore.getState().show(t('schedule.workOrder.saved', { filename }), 'success');
        } catch (err) {
            logger.capture(err, { context: 'roast-work-order.pdf' });
            useToastStore.getState().show(t('schedule.workOrder.printFailed'), 'error');
        } finally {
            setPrinting(false);
        }
    };

    const th = cn(capsLabelCls, 'pb-2 pr-3');
    return (
        <ModalShell onClose={onClose} labelledBy="work-order-title" contentClassName={modalPanel.compare}>
            <div className={modalHeaderChrome}>
                <ModalHeader
                    titleId="work-order-title"
                    title={t('schedule.workOrder.title')}
                    subtitle={
                        <p className="mt-1 text-[13px] text-muted">
                            {workOrder.number} · {date} · {totalsText(workOrder)}
                        </p>
                    }
                    onClose={onClose}
                    className="px-8 pt-6 pb-5"
                />
            </div>
            <ModalScrollBody contentClassName="p-8">
                {loadFailed ? (
                    <p role="alert" className={cn(formErrorBoxCls, 'mb-4')}>
                        {t('schedule.workOrder.loadFailed')}
                    </p>
                ) : null}
                {workOrder.rows.length === 0 ? (
                    <p className="text-[13px] text-muted">{t('schedule.workOrder.empty')}</p>
                ) : (
                    <table className="w-full border-collapse text-left">
                        <thead>
                            <tr className="border-b border-border-subtle">
                                <th className={th}>#</th>
                                <th className={th}>{t('schedule.workOrder.col.bean')}</th>
                                <th className={th}>{t('schedule.workOrder.col.machine')}</th>
                                <th className={cn(th, 'text-right')}>{t('schedule.workOrder.col.batches')}</th>
                                <th className={cn(th, 'text-right')}>{t('schedule.workOrder.col.input')}</th>
                                <th className={cn(th, 'text-right')}>{t('schedule.workOrder.col.target')}</th>
                                <th className={cn(th, 'text-right')}>{t('schedule.workOrder.col.loss')}</th>
                                <th className={th}>{t('schedule.workOrder.col.profile')}</th>
                                <th className={cn(th, 'text-right')}>{t('schedule.workOrder.col.duration')}</th>
                                <th className={th}>{t('schedule.workOrder.col.orders')}</th>
                                <th className={th}>{t('schedule.workOrder.col.notes')}</th>
                                <th className="pb-2" aria-label={t('schedule.workOrder.col.action')} />
                            </tr>
                        </thead>
                        <tbody>
                            {workOrder.rows.map((r) => {
                                const batch = batchById.get(r.batchId);
                                const done = r.status === 'done';
                                return (
                                    <tr
                                        key={r.batchId}
                                        className={cn(
                                            'border-b border-border-subtle align-top text-[13px] last:border-0',
                                            done && 'text-muted',
                                        )}
                                    >
                                        <td className="py-2.5 pr-3 font-mono">{r.sequence}</td>
                                        <td className="py-2.5 pr-3">
                                            <div className="font-medium text-primary">{r.beanName}</div>
                                            {r.greenLot ? <div className="text-muted">{r.greenLot}</div> : null}
                                        </td>
                                        <td className="py-2.5 pr-3">{r.machineName ?? '—'}</td>
                                        <td className="py-2.5 pr-3 text-right font-mono">
                                            {r.completedSessions}/{r.batchCount}
                                        </td>
                                        <td className="py-2.5 pr-3 text-right font-mono">{r.batchSizeKg.toFixed(2)}</td>
                                        <td className="py-2.5 pr-3 text-right font-mono">
                                            {r.targetRoastedKg.toFixed(2)}
                                        </td>
                                        <td className="py-2.5 pr-3 text-right font-mono">
                                            {r.expectedLossPct.toFixed(1)}%
                                        </td>
                                        <td className="py-2.5 pr-3">{r.profileName ?? '—'}</td>
                                        <td className="py-2.5 pr-3 text-right font-mono">
                                            {formatDuration(r.durationSeconds)}
                                        </td>
                                        <td className="py-2.5 pr-3">
                                            {r.orders.length
                                                ? r.orders.map((o) => (
                                                      <div
                                                          key={o.label}
                                                          className={cn(
                                                              'font-mono',
                                                              o.closed && 'text-muted line-through',
                                                          )}
                                                      >
                                                          {formatOrderRef(o, t('schedule.workOrder.orderClosed'))}
                                                      </div>
                                                  ))
                                                : '—'}
                                        </td>
                                        <td className="max-w-[200px] py-2.5 pr-3 whitespace-pre-wrap">{r.notes}</td>
                                        <td className="py-2.5 text-right">
                                            {batch && !done ? (
                                                <Button size="sm" onClick={() => onStart(batch)} className="gap-1">
                                                    <Flame size={13} />
                                                    {t('schedule.workOrder.start')}
                                                </Button>
                                            ) : null}
                                        </td>
                                    </tr>
                                );
                            })}
                        </tbody>
                    </table>
                )}
            </ModalScrollBody>
            <ModalFooter
                onCancel={onClose}
                cancelLabel={t('common.close')}
                onPrimary={() => void print()}
                primaryDisabled={printing || loading || loadFailed || workOrder.rows.length === 0}
                primaryLabel={
                    <span className="inline-flex items-center gap-1.5">
                        <Printer size={14} />
                        {printing || loading ? t('schedule.workOrder.printing') : t('schedule.workOrder.print')}
                    </span>
                }
            />
        </ModalShell>
    );
};
