import { batchGreenNeededGramsFromBatch } from '@shared/lib/batch-stock';
import { cn } from '@shared/lib/cn';
import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { Button } from '@shared/ui/Button';
import { checkboxCls } from '@shared/ui/form-styles';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { Check } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

interface CompleteBatchModalProps {
    open: boolean;
    batch: PlanBatchWithProgress | null;
    onClose: () => void;
    onConfirm: (deductStock: boolean) => void;
    /** e.g. workspace still loading — stock deduction would fail */
    confirmDisabled?: boolean;
}

/** The body mounts on open, so the stock checkbox and the confirm lock start fresh each time. */
export const CompleteBatchModal = ({ open, batch, ...props }: CompleteBatchModalProps) =>
    open && batch ? <CompleteBatchModalBody key={batch.id} batch={batch} {...props} /> : null;

type BodyProps = Omit<CompleteBatchModalProps, 'open' | 'batch'> & { batch: PlanBatchWithProgress };

const CompleteBatchModalBody = ({ batch, onClose, onConfirm, confirmDisabled }: BodyProps) => {
    const { t } = useTranslation();
    const [deductStock, setDeductStock] = useState(false);
    const [busy, setBusy] = useState(false);
    const locked = useRef(false);

    const remainingSessions = Math.max(0, batch.batch_count - batch.completed_sessions);
    const deductionKg = (batchGreenNeededGramsFromBatch(batch) / 1000).toFixed(1);
    const canDeductStock = remainingSessions > 0 && Boolean(batch.bean_id || batch.blend_id);

    const handleConfirm = () => {
        if (locked.current || confirmDisabled) return;
        locked.current = true;
        setBusy(true);
        onConfirm(deductStock && canDeductStock);
    };

    return (
        <ModalShell
            onClose={onClose}
            labelledBy="complete-batch-title"
            overlayClassName="z-[10000]"
            contentClassName={modalPanel.sm}
        >
            <div className="flex items-center gap-3 mb-4">
                <div className="w-10 h-10 rounded-xl bg-palette-green/12 text-palette-green flex items-center justify-center shrink-0">
                    <Check size={18} strokeWidth={2.5} />
                </div>
                <div>
                    <h2
                        id="complete-batch-title"
                        className="text-lg font-semibold text-primary tracking-[-0.3px] leading-tight"
                    >
                        {t('schedule.completeBatch.title')}
                    </h2>
                    <p className="text-[13px] text-secondary mt-0.5">{batch.bean_name}</p>
                </div>
            </div>

            <p className="text-[13px] text-secondary leading-relaxed mb-4">
                {t('schedule.completeBatch.description', { name: batch.bean_name })}
            </p>

            <div className="rounded-lg bg-surface px-3.5 py-3 mb-4 space-y-1.5">
                <div className="text-xs text-secondary">
                    {t('schedule.completeBatch.remainingSessions', { count: remainingSessions })}
                </div>
                {canDeductStock && (
                    <div className="text-xs text-secondary">
                        {t('schedule.completeBatch.deductionAmount', { kg: deductionKg })}
                    </div>
                )}
            </div>

            <label
                className={`flex items-start gap-2.5 mb-6 ${canDeductStock ? 'cursor-pointer' : 'cursor-not-allowed opacity-50'}`}
            >
                <input
                    type="checkbox"
                    checked={deductStock}
                    disabled={!canDeductStock}
                    onChange={(e) => setDeductStock(e.target.checked)}
                    className={cn(checkboxCls, 'mt-0.5')}
                />
                <span className="text-[13px] text-primary leading-snug">
                    {canDeductStock
                        ? t('schedule.completeBatch.deductStock')
                        : t('schedule.completeBatch.deductStockDisabled')}
                </span>
            </label>

            <div className="flex gap-2">
                <Button onClick={onClose} variant="secondary" className="flex-1">
                    {t('schedule.completeBatch.cancel')}
                </Button>
                <Button onClick={handleConfirm} disabled={confirmDisabled || busy} className="flex-1">
                    {t('schedule.completeBatch.confirm')}
                </Button>
            </div>
        </ModalShell>
    );
};
