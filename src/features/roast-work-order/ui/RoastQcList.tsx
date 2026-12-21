import type { PlanBatchSession, RoastQcDecision, RoastQcState } from '@entities/plan';
import { cn } from '@shared/lib/cn';
import { computeRoastWeights } from '@shared/lib/roastWeight';
import { Button } from '@shared/ui/Button';
import { capsLabelCls, inputSmCls } from '@shared/ui/form-styles';
import { CircleCheck, CircleX, Undo2 } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

type Props = {
    sessions: readonly PlanBatchSession[];
    states: ReadonlyMap<string, RoastQcState>;
    saving: boolean;
    onRecord: (sessionId: string, decision: RoastQcDecision, reason?: string) => void;
};

/**
 * QC per saved roast of one batch. Fail writes the roast's output off roasted stock (the order
 * demand reopens for a rework batch); Pass on a failed roast books it back. Instant controls.
 */
export const RoastQcList = ({ sessions, states, saving, onRecord }: Props) => {
    const { t } = useTranslation();
    const [failing, setFailing] = useState<string | null>(null);
    const [reason, setReason] = useState('');

    if (sessions.length === 0) {
        return <p className="text-[13px] text-muted">{t('schedule.workOrder.qc.none')}</p>;
    }

    return (
        <div>
            <span className={cn(capsLabelCls, 'mb-1.5 block')}>{t('schedule.workOrder.qc.title')}</span>
            <ul className="space-y-1.5">
                {sessions.map((s, idx) => {
                    const state = states.get(s.id);
                    const failed = state?.decision === 'fail';
                    const w = computeRoastWeights(s.weight_grams, s.output_weight_grams, s.roast_level);
                    return (
                        <li key={s.id} className="text-[13px]">
                            <div className="flex items-center gap-3">
                                <span className="w-6 font-mono text-muted">{idx + 1}</span>
                                <span className="w-44 font-mono">
                                    {w.inputKg.toFixed(2)} → {w.measured ? '' : '~'}
                                    {w.outputKg.toFixed(2)} kg
                                </span>
                                <span
                                    className={cn(
                                        'w-28 text-xs font-semibold',
                                        failed ? 'text-danger' : state ? 'text-success' : 'text-muted',
                                    )}
                                >
                                    {failed
                                        ? t('schedule.workOrder.qc.failed')
                                        : state
                                          ? t('schedule.workOrder.qc.passed')
                                          : t('schedule.workOrder.qc.pending')}
                                </span>
                                <span className="min-w-0 flex-1 truncate text-muted" title={state?.reason ?? undefined}>
                                    {failed ? state?.reason : null}
                                </span>
                                {failed ? (
                                    <Button
                                        size="sm"
                                        variant="secondary"
                                        disabled={saving}
                                        onClick={() => onRecord(s.id, 'pass')}
                                        className="gap-1"
                                        title={t('schedule.workOrder.qc.revertHint')}
                                    >
                                        <Undo2 size={13} />
                                        {t('schedule.workOrder.qc.revert')}
                                    </Button>
                                ) : (
                                    <>
                                        {!state ? (
                                            <Button
                                                size="sm"
                                                variant="secondary"
                                                disabled={saving}
                                                onClick={() => onRecord(s.id, 'pass')}
                                                className="gap-1"
                                            >
                                                <CircleCheck size={13} />
                                                {t('schedule.workOrder.qc.pass')}
                                            </Button>
                                        ) : null}
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            disabled={saving || failing === s.id}
                                            onClick={() => {
                                                setFailing(s.id);
                                                setReason('');
                                            }}
                                            className="gap-1"
                                        >
                                            <CircleX size={13} />
                                            {t('schedule.workOrder.qc.fail')}
                                        </Button>
                                    </>
                                )}
                            </div>
                            {failing === s.id ? (
                                <form
                                    className="mt-1.5 flex gap-2 pl-9"
                                    onSubmit={(e) => {
                                        e.preventDefault();
                                        const value = reason.trim();
                                        if (!value) return;
                                        onRecord(s.id, 'fail', value);
                                        setFailing(null);
                                    }}
                                >
                                    <input
                                        aria-label={t('schedule.workOrder.qc.reason')}
                                        placeholder={t('schedule.workOrder.qc.reason')}
                                        className={cn(inputSmCls, 'min-w-0 flex-1')}
                                        value={reason}
                                        maxLength={500}
                                        disabled={saving}
                                        onChange={(e) => setReason(e.target.value)}
                                    />
                                    <Button
                                        type="submit"
                                        size="sm"
                                        variant="danger"
                                        disabled={saving || !reason.trim()}
                                    >
                                        {t('schedule.workOrder.qc.confirmFail')}
                                    </Button>
                                    <Button type="button" size="sm" variant="outline" onClick={() => setFailing(null)}>
                                        {t('common.cancel')}
                                    </Button>
                                </form>
                            ) : null}
                        </li>
                    );
                })}
            </ul>
            <p className="mt-2 text-xs text-muted">{t('schedule.workOrder.qc.hint')}</p>
        </div>
    );
};
