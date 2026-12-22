import type { PackagingRun } from '@entities/packaging-run';
import { cn } from '@shared/lib/cn';
import { Button } from '@shared/ui/Button';
import { capsLabelCls, inputSmCls } from '@shared/ui/form-styles';
import { format } from 'date-fns';
import { AlertTriangle, CircleCheck, CircleX, Tag } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatLot } from '../lib/compose';

type Props = {
    runs: readonly PackagingRun[];
    assigneeName: (id: string) => string | null;
    saving: boolean;
    printing: boolean;
    onInspect: (runId: string, failedUnits: number, note?: string) => void;
    onPrintLabels: (run: PackagingRun) => void;
};

/** Latest completions: who packed what from which roasts, one inspection each, and label printing. */
export const PackagingRunList = ({ runs, assigneeName, saving, printing, onInspect, onPrintLabels }: Props) => {
    const { t } = useTranslation();
    const [failing, setFailing] = useState<string | null>(null);
    const [units, setUnits] = useState('');
    const [note, setNote] = useState('');

    return (
        <section className="mt-8">
            <h3 className={cn(capsLabelCls, 'mb-2')}>{t('orders.packaging.runs.title')}</h3>
            {runs.length === 0 ? (
                <p className="text-[13px] text-muted">{t('orders.packaging.runs.empty')}</p>
            ) : (
                <ul className="divide-y divide-border-subtle">
                    {runs.map((run) => {
                        const failed = run.inspection_failed_units ?? 0;
                        const recalled = run.sources.some((s) => s.failed_qc);
                        const count = Number(units);
                        const canFail =
                            /^\d+$/.test(units) && count >= 1 && count <= run.units_packed && note.trim().length > 0;
                        return (
                            <li key={run.id} className="py-2.5 text-[13px]">
                                <div className="flex items-center gap-3">
                                    <span className="w-28 shrink-0 font-mono text-muted">
                                        {format(new Date(run.created_at), 'MM-dd HH:mm')}
                                    </span>
                                    <div className="min-w-0 flex-1">
                                        <div className="truncate font-medium text-primary">
                                            {run.product_name}
                                            <span className="ml-2 font-mono font-normal text-secondary">
                                                {t('orders.packaging.units', { n: run.units_packed })}
                                            </span>
                                        </div>
                                        <div className="truncate text-xs text-muted">
                                            {[
                                                run.assignee_id ? assigneeName(run.assignee_id) : null,
                                                ...run.sources.map(formatLot),
                                                run.units_defect > 0
                                                    ? t('orders.packaging.runs.defect', { n: run.units_defect })
                                                    : null,
                                                run.loss_grams > 0
                                                    ? t('orders.packaging.runs.loss', { g: run.loss_grams })
                                                    : null,
                                                run.note,
                                            ]
                                                .filter(Boolean)
                                                .join(' · ')}
                                        </div>
                                        {recalled ? (
                                            <div className="mt-0.5 flex items-center gap-1 text-xs font-semibold text-danger">
                                                <AlertTriangle size={12} />
                                                {t('orders.packaging.runs.sourceFailed')}
                                            </div>
                                        ) : null}
                                    </div>
                                    {run.inspected_at ? (
                                        <span
                                            className={cn(
                                                'text-xs font-semibold',
                                                failed > 0 ? 'text-danger' : 'text-success',
                                            )}
                                            title={run.inspection_note ?? undefined}
                                        >
                                            {failed > 0
                                                ? t('orders.packaging.runs.failed', { n: failed })
                                                : t('orders.packaging.runs.passed')}
                                        </span>
                                    ) : run.units_packed > 0 ? (
                                        <>
                                            <Button
                                                size="sm"
                                                variant="secondary"
                                                className="gap-1"
                                                disabled={saving}
                                                onClick={() => onInspect(run.id, 0)}
                                            >
                                                <CircleCheck size={13} />
                                                {t('orders.packaging.runs.pass')}
                                            </Button>
                                            <Button
                                                size="sm"
                                                variant="secondary"
                                                className="gap-1"
                                                disabled={saving}
                                                onClick={() => {
                                                    setFailing(run.id);
                                                    setUnits(String(run.units_packed));
                                                    setNote('');
                                                }}
                                            >
                                                <CircleX size={13} />
                                                {t('orders.packaging.runs.fail')}
                                            </Button>
                                        </>
                                    ) : null}
                                    {run.units_packed > failed ? (
                                        <Button
                                            size="sm"
                                            variant="secondary"
                                            className="gap-1"
                                            disabled={printing}
                                            onClick={() => onPrintLabels(run)}
                                        >
                                            <Tag size={13} />
                                            {t('orders.packaging.runs.labels')}
                                        </Button>
                                    ) : null}
                                </div>
                                {failing === run.id && !run.inspected_at ? (
                                    <form
                                        className="mt-2 flex gap-2 pl-31"
                                        onSubmit={(e) => {
                                            e.preventDefault();
                                            if (!canFail) return;
                                            onInspect(run.id, count, note.trim());
                                        }}
                                    >
                                        <input
                                            aria-label={t('orders.packaging.runs.failedUnits')}
                                            inputMode="numeric"
                                            className={cn(inputSmCls, 'w-20 font-mono')}
                                            value={units}
                                            onChange={(e) => setUnits(e.target.value.trim())}
                                        />
                                        <input
                                            aria-label={t('orders.packaging.runs.reason')}
                                            placeholder={t('orders.packaging.runs.reason')}
                                            className={cn(inputSmCls, 'min-w-0 flex-1')}
                                            maxLength={500}
                                            value={note}
                                            onChange={(e) => setNote(e.target.value)}
                                        />
                                        <Button type="submit" size="sm" variant="danger" disabled={saving || !canFail}>
                                            {t('orders.packaging.runs.confirmFail')}
                                        </Button>
                                        <Button
                                            type="button"
                                            size="sm"
                                            variant="outline"
                                            onClick={() => setFailing(null)}
                                        >
                                            {t('common.cancel')}
                                        </Button>
                                    </form>
                                ) : null}
                            </li>
                        );
                    })}
                </ul>
            )}
        </section>
    );
};
