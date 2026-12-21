import { WorkOrderModal } from '@features/roast-work-order';
import { EmptyState } from '@shared/ui/EmptyState';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { AddBatchModal } from '@widgets/add-batch-modal';
import { CompleteBatchModal } from '@widgets/complete-batch-modal';
import { RecurringDeleteScopeModal, RecurringEditScopeModal } from '@widgets/recurring-edit-scope-modal';
import { CalendarDays, ClipboardList, Clock, Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BatchCard } from './BatchCard';
import { BatchCardSkeleton } from './BatchCardSkeleton';
import { useScheduleDayView } from './hooks/useScheduleDayView';
import { getRecurrenceLabel, toDateKey } from './lib';

export const ScheduleDayView = ({ selectedDate, userId }: { selectedDate: Date; userId: string }) => {
    const { t } = useTranslation();
    const dateKey = toDateKey(selectedDate);
    const hooks = useScheduleDayView({ userId, selectedDate });
    const [isWorkOrderOpen, setIsWorkOrderOpen] = useState(false);

    const scopeBatchLabel = hooks.scopeBatch
        ? `${hooks.scopeBatch.bean_name} / ${hooks.scopeBatch.batch_size_kg}kg`
        : '';
    const scopeRecurrenceKey = hooks.scopeBatch ? getRecurrenceLabel(hooks.scopeBatch.rrule) || 'repeat' : '';
    const scopeRecurrenceLabel = scopeRecurrenceKey ? t(`schedule.recurrence.${scopeRecurrenceKey}`) : '';

    return (
        <>
            <div className="shrink-0 border-b border-divider bg-main-bg px-6 py-2.5 flex items-center gap-2">
                <SurfaceButton
                    onClick={() => hooks.setIsAddModalOpen(true)}
                    disabled={hooks.isLoading}
                    icon={<Plus size={13} strokeWidth={2} />}
                >
                    {t('schedule.addBatch')}
                </SurfaceButton>
                <SurfaceButton
                    onClick={() => setIsWorkOrderOpen(true)}
                    disabled={hooks.isLoading}
                    icon={<ClipboardList size={13} strokeWidth={2} />}
                >
                    {t('schedule.workOrder.open')}
                </SurfaceButton>
            </div>

            <div className="flex-1 overflow-y-auto p-6">
                {/* Overdue Section — inside the scroll area so it scrolls with the day's batches */}
                {hooks.overdueBatches.length > 0 && (
                    <div className="bg-warning-bg/40 rounded-xl px-4 py-4 mb-4">
                        <div className="flex items-center gap-2 mb-3">
                            <Clock size={14} strokeWidth={1.5} className="text-warning" />
                            <span className="text-[13px] font-semibold text-warning">
                                {t('schedule.overdue.title', { count: hooks.overdueBatches.length })}
                            </span>
                        </div>
                        <div className="space-y-3">
                            {hooks.overdueBatches.map((batch) => (
                                <BatchCard
                                    key={`overdue-${batch.id}`}
                                    batch={batch}
                                    index={-1}
                                    total={-1}
                                    isOverdue={true}
                                    onMove={() => {}}
                                    onDelete={() => hooks.handleBatchDelete(batch)}
                                    onStart={() => hooks.handleStart(batch)}
                                    onComplete={() => hooks.handleCompleteClick(batch)}
                                    onEdit={() => hooks.handleEdit(batch)}
                                    stockShort={hooks.isRecurringStockShort(batch)}
                                    stockShortDetail={hooks.recurringStockShortDetail(batch)}
                                />
                            ))}
                        </div>
                    </div>
                )}
                {hooks.isLoading ? (
                    <div className="space-y-3" role="status" aria-busy="true" aria-label={t('schedule.loading')}>
                        <BatchCardSkeleton />
                        <BatchCardSkeleton />
                        <BatchCardSkeleton />
                    </div>
                ) : hooks.batches.length === 0 ? (
                    <EmptyState
                        framed={false}
                        icon={<CalendarDays size={20} strokeWidth={1.5} />}
                        message={t('schedule.emptyState.title')}
                        action={
                            <SurfaceButton
                                onClick={() => hooks.setIsAddModalOpen(true)}
                                icon={<Plus size={14} strokeWidth={2} />}
                                className="px-4 py-2"
                            >
                                {t('schedule.addBatch')}
                            </SurfaceButton>
                        }
                    />
                ) : (
                    <div className="space-y-3">
                        {hooks.batches.map((batch, index) => (
                            <BatchCard
                                key={batch.id}
                                batch={batch}
                                index={index}
                                total={hooks.batches.length}
                                stockShort={hooks.isRecurringStockShort(batch)}
                                stockShortDetail={hooks.recurringStockShortDetail(batch)}
                                onMove={(dir) => hooks.handleMove(index, dir)}
                                onDelete={() => hooks.handleBatchDelete(batch)}
                                onStart={() => hooks.handleStart(batch)}
                                onComplete={() => hooks.handleCompleteClick(batch)}
                                onEdit={() => hooks.handleEdit(batch)}
                            />
                        ))}
                    </div>
                )}
            </div>

            {hooks.scopeBatch && (
                <>
                    <RecurringEditScopeModal
                        open={hooks.isEditScopeModalOpen}
                        onClose={hooks.clearEditScope}
                        onConfirm={hooks.handleEditScopeConfirm}
                        batchLabel={scopeBatchLabel}
                        recurrenceLabel={scopeRecurrenceLabel}
                    />
                    <RecurringDeleteScopeModal
                        open={hooks.isDeleteScopeModalOpen}
                        onClose={hooks.clearDeleteScope}
                        onConfirm={(scope) => hooks.scopeBatch && hooks.handleScopeDelete(scope, hooks.scopeBatch)}
                        batchLabel={scopeBatchLabel}
                        recurrenceLabel={scopeRecurrenceLabel}
                    />
                </>
            )}

            <CompleteBatchModal
                open={hooks.isCompleteModalOpen}
                batch={hooks.completingBatch}
                onClose={hooks.handleCompleteClose}
                onConfirm={hooks.handleCompleteConfirm}
                confirmDisabled={hooks.isCompleteConfirmDisabled}
            />

            <WorkOrderModal
                open={isWorkOrderOpen}
                onClose={() => setIsWorkOrderOpen(false)}
                userId={userId}
                date={dateKey}
                batches={hooks.batches}
                onStart={(batch) => {
                    setIsWorkOrderOpen(false);
                    void hooks.handleStart(batch);
                }}
            />

            <AddBatchModal
                open={hooks.isAddModalOpen || hooks.editingBatch !== null}
                onClose={hooks.clearAddModal}
                onSave={hooks.handleSaveBatch}
                editingBatch={hooks.editingBatch}
                editScope={hooks.editScope}
                currentDateKey={dateKey}
                onSaved={hooks.clearEditState}
            />
        </>
    );
};
