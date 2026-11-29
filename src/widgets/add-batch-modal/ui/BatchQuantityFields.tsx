import { cn } from '@shared/lib/cn';
import { CounterInput } from '@shared/ui/CounterInput';
import { capsLabelCls } from '@shared/ui/form-styles';
import { useTranslation } from 'react-i18next';

type Props = {
    targetRoasted: string;
    batchSize: string;
    yieldPct: string;
    targetNum: number;
    batchCount: number;
    greenNeeded: number;
    yieldNum: number;
    onTargetRoastedChange: (v: string | ((prev: string) => string)) => void;
    onBatchSizeChange: (v: string | ((prev: string) => string)) => void;
    onYieldPctChange: (v: string | ((prev: string) => string)) => void;
};

export const BatchQuantityFields = ({
    targetRoasted,
    batchSize,
    yieldPct,
    targetNum,
    batchCount,
    greenNeeded,
    yieldNum,
    onTargetRoastedChange,
    onBatchSizeChange,
    onYieldPctChange,
}: Props) => {
    const { t } = useTranslation();

    return (
        <>
            <div className="grid grid-cols-3 gap-3">
                <CounterInput
                    label={t('addBatchModal.targetRoasted')}
                    placeholder="0"
                    value={targetRoasted}
                    onChange={onTargetRoastedChange}
                    step={0.1}
                />
                <CounterInput
                    label={t('addBatchModal.batchSize')}
                    value={batchSize}
                    onChange={onBatchSizeChange}
                    step={1}
                />
                <CounterInput label={t('addBatchModal.yield')} value={yieldPct} onChange={onYieldPctChange} step={1} />
            </div>

            {targetNum > 0 && (
                <div className="grid grid-cols-3 gap-1.5">
                    {[
                        { label: t('addBatchModal.batches'), value: batchCount },
                        { label: t('addBatchModal.greenNeeded'), value: greenNeeded },
                        { label: t('addBatchModal.yield'), value: `${yieldNum}%` },
                    ].map(({ label, value }) => (
                        <div key={label} className="bg-surface rounded px-2 py-2">
                            <div className={cn(capsLabelCls, 'mb-0.5')}>{label}</div>
                            <div className="font-inconsolata text-[15px] text-primary tabular-nums">{value}</div>
                        </div>
                    ))}
                </div>
            )}
        </>
    );
};
