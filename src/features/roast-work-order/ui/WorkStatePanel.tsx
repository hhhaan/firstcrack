import { WORK_CHECKLIST_KEYS, type WorkChecklistKey } from '@entities/plan';
import { cn } from '@shared/lib/cn';
import { Button } from '@shared/ui/Button';
import { FormSelect } from '@shared/ui/FormSelect';
import { capsLabelCls, checkboxCls, inputSmCls } from '@shared/ui/form-styles';
import { PauseCircle, PlayCircle } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { WorkOrderRow } from '../lib/compose';

export type AssigneeOption = { id: string; label: string };

type Props = {
    row: WorkOrderRow;
    assignees: readonly AssigneeOption[];
    saving: boolean;
    onSave: (patch: {
        assignee_id?: string | null;
        hold_reason?: string | null;
        checklist?: WorkChecklistKey[];
    }) => void;
};

/** Assignee, pre-roast checklist and hold for one batch. Simple instant controls, saved per change. */
export const WorkStatePanel = ({ row, assignees, saving, onSave }: Props) => {
    const { t } = useTranslation();
    const [reason, setReason] = useState('');
    const held = row.holdReason != null;
    const done = row.status === 'done';

    const toggle = (key: WorkChecklistKey, on: boolean) => {
        const next = on ? [...row.checklist, key] : row.checklist.filter((k) => k !== key);
        onSave({ checklist: WORK_CHECKLIST_KEYS.filter((k) => next.includes(k)) });
    };

    return (
        <div className="grid grid-cols-[220px_1fr_320px] gap-6 rounded-xl bg-surface px-5 py-4">
            <div>
                <label htmlFor={`assignee-${row.batchId}`} className={cn(capsLabelCls, 'mb-1.5 block')}>
                    {t('schedule.workOrder.assignee')}
                </label>
                <FormSelect
                    id={`assignee-${row.batchId}`}
                    value={row.assigneeId ?? ''}
                    disabled={saving}
                    onChange={(e) => onSave({ assignee_id: e.target.value || null })}
                >
                    <option value="">{t('schedule.workOrder.unassigned')}</option>
                    {assignees.map((a) => (
                        <option key={a.id} value={a.id}>
                            {a.label}
                        </option>
                    ))}
                </FormSelect>
            </div>

            <fieldset>
                <legend className={cn(capsLabelCls, 'mb-1.5')}>{t('schedule.workOrder.checklistTitle')}</legend>
                <div className="grid grid-cols-2 gap-x-4 gap-y-1.5">
                    {WORK_CHECKLIST_KEYS.map((key) => (
                        <label key={key} className="flex items-center gap-2 text-[13px] text-secondary">
                            <input
                                type="checkbox"
                                className={checkboxCls}
                                checked={row.checklist.includes(key)}
                                disabled={saving}
                                onChange={(e) => toggle(key, e.target.checked)}
                            />
                            {t(`schedule.workOrder.checklist.${key}`)}
                        </label>
                    ))}
                </div>
            </fieldset>

            <div>
                <span className={cn(capsLabelCls, 'mb-1.5 block')}>{t('schedule.workOrder.hold')}</span>
                {held ? (
                    <div className="space-y-2">
                        <p className="text-[13px] text-warning">{row.holdReason}</p>
                        <Button
                            size="sm"
                            variant="secondary"
                            disabled={saving}
                            onClick={() => onSave({ hold_reason: null })}
                            className="gap-1"
                        >
                            <PlayCircle size={13} />
                            {t('schedule.workOrder.release')}
                        </Button>
                    </div>
                ) : (
                    <form
                        className="flex gap-2"
                        onSubmit={(e) => {
                            e.preventDefault();
                            const value = reason.trim();
                            if (!value) return;
                            onSave({ hold_reason: value });
                            setReason('');
                        }}
                    >
                        <input
                            aria-label={t('schedule.workOrder.holdReason')}
                            placeholder={t('schedule.workOrder.holdReason')}
                            className={cn(inputSmCls, 'min-w-0 flex-1')}
                            value={reason}
                            maxLength={500}
                            disabled={saving || done}
                            onChange={(e) => setReason(e.target.value)}
                        />
                        <Button
                            type="submit"
                            size="sm"
                            variant="secondary"
                            disabled={saving || done || !reason.trim()}
                            className="gap-1"
                        >
                            <PauseCircle size={13} />
                            {t('schedule.workOrder.holdAction')}
                        </Button>
                    </form>
                )}
            </div>
        </div>
    );
};
