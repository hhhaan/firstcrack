import { sectionLabelCls } from '@shared/ui/form-styles';
import { SegmentedControl } from '@shared/ui/SegmentedControl';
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
            <SegmentedControl
                fill
                value={batchType}
                onValueChange={onBatchTypeChange}
                options={BATCH_TYPES.map((bt) => ({
                    value: bt,
                    label:
                        bt === 'Single Origin'
                            ? t('addBatchModal.batchType.singleOrigin')
                            : bt === 'Pre-roast Blend'
                              ? t('addBatchModal.batchType.preRoastBlend')
                              : t('addBatchModal.batchType.postRoastBlend'),
                }))}
            />
        </div>
    );
};
