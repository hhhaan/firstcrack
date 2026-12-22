import { useMachines } from '@entities/machine';
import { useBatchOrderAllocations } from '@entities/order';
import { useWorkspaceMembers } from '@entities/organization';
import {
    type BatchWorkStatePatch,
    type RoastQcDecision,
    roastQcErrorCode,
    useBatchSessions,
    useBatchWorkStates,
    useRecordRoastQc,
    useRoastQcStates,
    useSaveBatchWorkState,
} from '@entities/plan';
import { useRoastProfiles } from '@entities/roast-profile';
import { cn } from '@shared/lib/cn';
import { downloadPdf } from '@shared/lib/download';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { logger } from '@shared/lib/logger';
import { useToastStore } from '@shared/store/toast';
import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { Button } from '@shared/ui/Button';
import { capsLabelCls, formErrorBoxCls, modalHeaderChrome } from '@shared/ui/form-styles';
import { IconButton } from '@shared/ui/IconButton';
import { ModalFooter } from '@shared/ui/modal-shell/ModalFooter';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { format } from 'date-fns';
import { ChevronDown, ChevronUp, Flame, PauseCircle, Printer } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    composeWorkOrder,
    formatDuration,
    formatOrderRef,
    toWorkOrderProfile,
    type WorkOrder,
    type WorkOrderActual,
} from '../lib/compose';
import { composeWorkOrderPdf } from '../lib/export-pdf';
import type { WorkOrderPdfLabels } from '../lib/pdf-labels';
import { RoastQcList } from './RoastQcList';
import { type AssigneeOption, WorkStatePanel } from './WorkStatePanel';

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

/** Refusals with their own message; anything else gets the generic one. */
const QC_ERROR_KEYS = {
    qc_no_inbound: 'noInbound',
    roast_qc_failed: 'locked',
} as const;

const CHECKLIST_KEYS = ['preheat', 'lot', 'profile', 'weigh', 'clean'] as const;

/** One roast day as a work order: what to roast, in order, for which orders, who roasts it, and what is on hold. */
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
    const workStatesQuery = useBatchWorkStates(batchIds);
    const workStates = workStatesQuery.data ?? EMPTY_ARRAY;
    const sessionsQuery = useBatchSessions(userId, batchIds);
    const sessions = sessionsQuery.data ?? EMPTY_ARRAY;
    const sessionIds = useMemo(() => sessions.map((x) => x.id), [sessions]);
    const qcQuery = useRoastQcStates(userId, sessionIds);
    const qcStates = useMemo(
        () => new Map((qcQuery.data ?? EMPTY_ARRAY).map((q) => [q.session_id, q])),
        [qcQuery.data],
    );
    const failedSessionIds = useMemo(
        () => new Set([...qcStates.values()].filter((q) => q.decision === 'fail').map((q) => q.session_id)),
        [qcStates],
    );
    const recordQc = useRecordRoastQc(userId);
    const { data: members = EMPTY_ARRAY } = useWorkspaceMembers(userId);
    const saveState = useSaveBatchWorkState(userId);
    const [expanded, setExpanded] = useState<string | null>(null);
    // Printing before these arrive (or after they fail) would hand out a sheet with no orders, times or holds.
    const loading = profilesQuery.isLoading || allocationsQuery.isLoading || workStatesQuery.isLoading;
    // The PDF has no actuals, so a failed roast read only raises the alert and never blocks printing.
    const loadFailed = profilesQuery.isError || allocationsQuery.isError || workStatesQuery.isError;
    const actualsFailed = sessionsQuery.isError || qcQuery.isError;

    // Owner first, then organization members. Only names needed to pick someone are shown.
    const assignees = useMemo((): AssigneeOption[] => {
        // Names only: the label is printed on the PDF, so contact details never stand in for a name.
        const others = members
            .filter((m) => m.user_id !== userId)
            .map((m) => ({
                id: m.user_id,
                label:
                    m.display_name || m.business_name || t('schedule.workOrder.member', { id: m.user_id.slice(0, 8) }),
            }));
        return [{ id: userId, label: t('schedule.workOrder.owner') }, ...others];
    }, [members, userId, t]);
    const [printing, setPrinting] = useState(false);

    const workOrder = useMemo(() => {
        const machineById = new Map(machines.map((m) => [m.id, m.name || m.displayName]));
        return composeWorkOrder({
            date,
            batches,
            profiles: profileRows.map(toWorkOrderProfile),
            machineName: (id) => machineById.get(id) ?? null,
            allocations,
            workStates,
            assigneeName: (id) => assignees.find((a) => a.id === id)?.label ?? null,
            sessions,
            failedSessionIds,
        });
    }, [date, batches, profileRows, machines, allocations, workStates, assignees, sessions, failedSessionIds]);

    const recordQcDecision = (sessionId: string, decision: RoastQcDecision, reason?: string) =>
        recordQc.mutate(
            { sessionId, decision, reason },
            {
                onSuccess: ({ stockAfter }) => {
                    if (stockAfter == null || stockAfter >= 0) return;
                    const kg = (-stockAfter / 1000).toFixed(2);
                    useToastStore.getState().show(t('schedule.workOrder.qc.stockShort', { kg }), 'info');
                },
                onError: (err) => {
                    // Known refusals get their own message; the reason text is never logged.
                    const code = roastQcErrorCode(err);
                    const key =
                        code && code in QC_ERROR_KEYS ? QC_ERROR_KEYS[code as keyof typeof QC_ERROR_KEYS] : null;
                    if (!key) logger.capture(err, { feature: 'roast-qc', rpc: 'record_roast_qc', code });
                    useToastStore.getState().show(t(`schedule.workOrder.qc.${key ?? 'saveFailed'}`), 'error');
                },
            },
        );

    const save = (batch: PlanBatchWithProgress, patch: BatchWorkStatePatch) =>
        saveState.mutate(
            { batch, patch },
            {
                onSuccess: ({ state, materialized }) => {
                    if (materialized) setExpanded(state.plan_batch_id);
                },
                onError: (err) => {
                    const code = (err as { message?: unknown }).message;
                    useToastStore
                        .getState()
                        .show(
                            code === 'work_assignee_not_member'
                                ? t('schedule.workOrder.assigneeNotMember')
                                : t('schedule.workOrder.saveFailed'),
                            'error',
                        );
                },
            },
        );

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
        onHold: t('schedule.workOrder.onHold'),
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
                {loadFailed || actualsFailed ? (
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
                                <th className={th} title={t('schedule.workOrder.actualHint')}>
                                    {t('schedule.workOrder.col.actual')}
                                </th>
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
                                const held = r.holdReason != null;
                                const open = expanded === r.batchId;
                                return (
                                    <Fragment key={r.batchId}>
                                        <tr
                                            className={cn(
                                                'border-b border-border-subtle align-top text-[13px] last:border-0',
                                                done && 'text-muted',
                                            )}
                                        >
                                            <td className="py-2.5 pr-3 font-mono">{r.sequence}</td>
                                            <td className="py-2.5 pr-3">
                                                <div className="font-medium text-primary">{r.beanName}</div>
                                                {r.greenLot ? <div className="text-muted">{r.greenLot}</div> : null}
                                                {held ? (
                                                    <div className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-warning">
                                                        <PauseCircle size={12} />
                                                        {t('schedule.workOrder.onHold')}
                                                    </div>
                                                ) : null}
                                            </td>
                                            <td className="py-2.5 pr-3">
                                                <div>{r.machineName ?? '—'}</div>
                                                {r.assigneeName ? (
                                                    <div className="text-muted">{r.assigneeName}</div>
                                                ) : null}
                                            </td>
                                            <td className="py-2.5 pr-3 text-right font-mono">
                                                {r.completedSessions}/{r.batchCount}
                                            </td>
                                            <td className="py-2.5 pr-3 text-right font-mono">
                                                {r.batchSizeKg.toFixed(2)}
                                            </td>
                                            <td className="py-2.5 pr-3 text-right font-mono">
                                                {r.targetRoastedKg.toFixed(2)}
                                            </td>
                                            <td className="py-2.5 pr-3 text-right font-mono">
                                                {r.expectedLossPct.toFixed(1)}%
                                            </td>
                                            <td className="py-2.5 pr-3">
                                                <ActualCell actual={r.actual} />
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
                                                <div className="flex items-center justify-end gap-1.5">
                                                    {batch && !done ? (
                                                        <Button
                                                            size="sm"
                                                            onClick={() => onStart(batch)}
                                                            disabled={held}
                                                            title={
                                                                held ? t('schedule.workOrder.onHoldStart') : undefined
                                                            }
                                                            className="gap-1"
                                                        >
                                                            <Flame size={13} />
                                                            {t('schedule.workOrder.start')}
                                                        </Button>
                                                    ) : null}
                                                    {batch ? (
                                                        <IconButton
                                                            aria-label={t('schedule.workOrder.details')}
                                                            aria-expanded={open}
                                                            onClick={() => setExpanded(open ? null : r.batchId)}
                                                        >
                                                            {open ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                                                        </IconButton>
                                                    ) : null}
                                                </div>
                                            </td>
                                        </tr>
                                        {open && batch ? (
                                            <tr className="border-b border-border-subtle">
                                                <td colSpan={13} className="space-y-3 pb-3">
                                                    <WorkStatePanel
                                                        row={r}
                                                        assignees={assignees}
                                                        saving={saveState.isPending}
                                                        onSave={(patch) => save(batch, patch)}
                                                    />
                                                    {r.isVirtual ? null : (
                                                        <div className="rounded-xl bg-surface px-5 py-4">
                                                            <RoastQcList
                                                                sessions={sessions.filter(
                                                                    (x) => x.plan_batch_id === r.batchId,
                                                                )}
                                                                states={qcStates}
                                                                saving={recordQc.isPending}
                                                                onRecord={recordQcDecision}
                                                            />
                                                        </div>
                                                    )}
                                                </td>
                                            </tr>
                                        ) : null}
                                    </Fragment>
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

/** Plan vs actual for one row: output so far, loss over weighed roasts, and the gap once settled. */
const ActualCell = ({ actual }: { actual: WorkOrderActual }) => {
    const { t } = useTranslation();
    const unrecorded =
        actual.unrecordedSlots > 0 ? (
            <div className="text-xs text-warning">
                {t('schedule.workOrder.actualUnrecorded', { count: actual.unrecordedSlots })}
            </div>
        ) : null;
    if (actual.sessions === 0) return unrecorded ?? <span className="text-muted">—</span>;
    const unmeasured = actual.sessions - actual.measuredSessions - actual.failedSessions;
    const variance = actual.varianceKg;
    return (
        <div className="font-mono">
            <div>
                {unmeasured > 0 || actual.unrecordedSlots > 0 ? '~' : ''}
                {actual.outputKg.toFixed(2)} kg
            </div>
            {actual.lossPct != null ? (
                <div className="text-xs text-muted">
                    {t('schedule.workOrder.actualLoss', { pct: actual.lossPct.toFixed(1) })}
                </div>
            ) : null}
            {unmeasured > 0 ? (
                <div className="text-xs text-warning">
                    {t('schedule.workOrder.actualUnmeasured', { count: unmeasured })}
                </div>
            ) : null}
            {actual.failedSessions > 0 ? (
                <div className="text-xs font-semibold text-danger">
                    {t('schedule.workOrder.qc.failedCount', { count: actual.failedSessions })}
                </div>
            ) : null}
            {unrecorded}
            {variance != null ? (
                <div
                    className={cn(
                        'text-xs font-semibold',
                        variance < -0.0005 ? 'text-danger' : variance > 0.0005 ? 'text-success' : 'text-muted',
                    )}
                >
                    {variance < -0.0005
                        ? t('schedule.workOrder.actualShort', { kg: (-variance).toFixed(2) })
                        : variance > 0.0005
                          ? t('schedule.workOrder.actualSurplus', { kg: variance.toFixed(2) })
                          : t('schedule.workOrder.actualOnTarget')}
                </div>
            ) : null}
        </div>
    );
};
