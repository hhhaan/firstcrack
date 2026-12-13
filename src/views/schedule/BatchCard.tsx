import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { Badge, type BadgeTone } from '@shared/ui/Badge';
import { Button } from '@shared/ui/Button';
import { Card } from '@shared/ui/Card';
import { IconButton } from '@shared/ui/IconButton';
import {
    AlertTriangle,
    Check,
    ChevronDown,
    ChevronUp,
    CircleCheck,
    Clock,
    Package,
    Pencil,
    Play,
    Repeat2,
    Trash2,
} from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { batchStatus, getRecurrenceLabel } from './lib';

const statusTone: Record<string, BadgeTone> = {
    pending: 'muted',
    'in-progress': 'neutral',
    done: 'good',
    skipped: 'muted',
};

export const BatchCard = ({
    batch,
    index,
    total,
    onMove,
    onDelete,
    onStart,
    onComplete,
    onEdit,
    stockShort = false,
    stockShortDetail,
    isOverdue = false,
}: {
    batch: PlanBatchWithProgress;
    index: number;
    total: number;
    onMove: (dir: 'up' | 'down') => void;
    onDelete: () => void;
    onStart: () => void;
    onComplete: () => void;
    onEdit: () => void;
    stockShort?: boolean;
    stockShortDetail?: { neededKg: string; availableKg: string } | null;
    isOverdue?: boolean;
}) => {
    const { t } = useTranslation();
    const status = batchStatus(batch);
    const recurrenceKey = getRecurrenceLabel(batch.rrule) || 'repeat';
    const statusText =
        status === 'in-progress'
            ? t('schedule.status.inProgressWith', {
                  progress: `${batch.completed_sessions}/${batch.batch_count}`,
              })
            : t(`schedule.status.${status}`);
    const isActive = status === 'pending' || status === 'in-progress';
    const isRecurring = !!batch.recurrence_rule_id;
    const canReorder = !isOverdue && !isRecurring;
    const reorderTitle = isOverdue
        ? t('schedule.overdue.reorderDisabled')
        : isRecurring
          ? t('schedule.reorderDisabledRecurring')
          : undefined;

    return (
        <Card className="transition-colors duration-150">
            <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2">
                    <Package size={14} strokeWidth={1.5} color="var(--color-muted)" className="shrink-0 mt-[1px]" />
                    <span className="text-sm font-semibold text-primary">{batch.bean_name}</span>
                    {isOverdue && (
                        <Badge size="sm" tone="warn" icon={<Clock size={9} strokeWidth={2.5} />}>
                            {t('schedule.overdue.badge')}
                        </Badge>
                    )}
                    {isRecurring && (
                        <Badge size="sm" tone="neutral" icon={<Repeat2 size={10} strokeWidth={2} aria-hidden="true" />}>
                            {t(`schedule.recurrence.${recurrenceKey}`)}
                        </Badge>
                    )}
                </div>
                <div className="flex items-center gap-2 shrink-0">
                    <Badge
                        tone={statusTone[status] ?? 'neutral'}
                        icon={
                            status === 'done' ? (
                                <CircleCheck size={11} strokeWidth={1.75} aria-hidden="true" />
                            ) : undefined
                        }
                        className={`px-1.5${status === 'done' ? '' : ' rounded-md'}${status === 'skipped' ? ' line-through' : ''}`}
                    >
                        {statusText}
                    </Badge>
                    {isActive && (
                        <Button onClick={onStart} size="sm">
                            <Play size={11} strokeWidth={2.5} />
                            {t('schedule.start')}
                        </Button>
                    )}
                    {isActive && (
                        <Button onClick={onComplete} variant="secondary" size="sm">
                            <Check size={11} strokeWidth={2.5} />
                            {t('schedule.complete')}
                        </Button>
                    )}
                    <IconButton onClick={onEdit} size="sm">
                        <Pencil size={12} strokeWidth={1.5} />
                    </IconButton>
                    <IconButton onClick={onDelete} size="sm" tone="danger">
                        <Trash2 size={13} strokeWidth={1.5} />
                    </IconButton>
                </div>
            </div>
            <div className="mt-2.5 pl-[22px] space-y-1">
                <div className="text-xs text-secondary flex flex-wrap items-center gap-x-2.5">
                    <span className="font-medium text-primary">
                        {t('schedule.detail.target', { kg: batch.target_roasted_kg })}
                    </span>
                    <span className="text-border-subtle">│</span>
                    <span className="font-medium text-primary">
                        {t('schedule.detail.batch', { kg: batch.batch_size_kg })}
                    </span>
                    <span className="text-border-subtle">│</span>
                    <span className="font-medium text-primary">
                        {t('schedule.detail.count', { count: batch.batch_count })}
                    </span>
                    {batch.machine_id && (
                        <>
                            <span className="text-border-subtle">│</span>
                            <span>{batch.machine_id}</span>
                        </>
                    )}
                </div>
                {isOverdue && (
                    <div className="text-xs text-warning font-medium">
                        {t('schedule.overdue.originalDate', { date: batch.scheduled_date })}
                    </div>
                )}
                {batch.notes && <div className="text-xs text-muted">{batch.notes}</div>}
                {isRecurring && stockShort && stockShortDetail && (
                    <div className="flex items-start gap-1.5 text-[11px] text-warning font-medium pt-1">
                        <AlertTriangle size={12} strokeWidth={2} className="shrink-0 mt-0.5" />
                        <span>
                            {t('schedule.stockShortRecurring', {
                                needed: stockShortDetail.neededKg,
                                available: stockShortDetail.availableKg,
                            })}
                        </span>
                    </div>
                )}
            </div>
            <div className="mt-3 pl-[22px] flex items-center gap-1">
                {(
                    [
                        { dir: 'up', Icon: ChevronUp },
                        { dir: 'down', Icon: ChevronDown },
                    ] as const
                ).map(({ dir, Icon }) => (
                    <IconButton
                        key={dir}
                        onClick={() => onMove(dir)}
                        disabled={!canReorder || (dir === 'up' ? index === 0 : index === total - 1)}
                        title={reorderTitle}
                        variant="surface"
                        size="sm"
                    >
                        <Icon size={13} strokeWidth={2} />
                    </IconButton>
                ))}
            </div>
        </Card>
    );
};
