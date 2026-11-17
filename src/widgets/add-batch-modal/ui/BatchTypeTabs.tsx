import { cn } from '@shared/lib/cn';
import { sectionLabelCls } from '@shared/ui/form-styles';
import { useTranslation } from 'react-i18next';
import type { BatchType } from '../lib/types';

type Props = {
    batchType: BatchType;
    onBatchTypeChange: (type: BatchType) => void;
};

const BATCH_TYPES: BatchType[] = ['Single Origin', 'Pre-roast Blend', 'Post-roast Blend'];

export const BatchTypeTabs = ({ batchType, onBatchTypeChange }: Props) => {
    const { t } = useTranslation();

    return (
        <div>
            <div className={sectionLabelCls}>{t('addBatchModal.type')}</div>
            <div className="flex gap-2">
                {BATCH_TYPES.map((bt) => (
                    <button
                        key={bt}
                        type="button"
                        onClick={() => onBatchTypeChange(bt)}
                        className={cn(
                            'min-w-0 flex-1 truncate whitespace-nowrap px-2 py-1.5 rounded-md text-[12px] font-medium tracking-[0.2px] border-none cursor-pointer transition-colors',
                            batchType === bt
                                ? 'bg-action text-on-action'
                                : 'bg-surface dark:bg-[#262B31] text-secondary hover:text-primary',
                        )}
                    >
                        {bt === 'Single Origin'
                            ? t('addBatchModal.batchType.singleOrigin')
                            : bt === 'Pre-roast Blend'
                              ? t('addBatchModal.batchType.preRoastBlend')
                              : t('addBatchModal.batchType.postRoastBlend')}
                    </button>
                ))}
            </div>
        </div>
    );
};
