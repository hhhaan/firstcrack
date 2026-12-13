import { Button } from '@shared/ui/Button';
import { inputCls, labelCls } from '@shared/ui/form-styles';
import { NUMERIC_INPUT_PROPS } from '@shared/ui/numeric-input';
import { Scale } from 'lucide-react';
import { useEffect, useRef } from 'react';
import { useFormContext, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import type { StockMoveForm } from '../lib/stock-move-schema';
import type { BeanPickerProps } from '../lib/types';
import { BeanSelector } from './BeanSelector';
import { WarmActionPanel } from './WarmActionPanel';

const sanitizeDecimal = (value: string): string => {
    const cleaned = value.replace(/[^0-9.]/g, '');
    const dot = cleaned.indexOf('.');
    return dot === -1 ? cleaned : cleaned.slice(0, dot + 1) + cleaned.slice(dot + 1).replace(/\./g, '');
};

/** Reads and writes the restock fields of the surrounding stock move form. */
export const BeanRestockTab = ({ selectedBeanId, ...pickerProps }: BeanPickerProps) => {
    const { t } = useTranslation();
    const { control, setValue } = useFormContext<StockMoveForm>();
    const [restockAmount, restockCost] = useWatch({ control, name: ['restockAmount', 'restockCost'] });
    const lastFilledBeanId = useRef<string | null | undefined>(undefined);

    // Auto-fill cost from selected bean's cost_per_kg, but only when the bean actually changes.
    useEffect(() => {
        if (!selectedBeanId) {
            setValue('restockCost', '');
            lastFilledBeanId.current = undefined;
            return;
        }
        if (lastFilledBeanId.current === selectedBeanId) return;
        lastFilledBeanId.current = selectedBeanId;
        const bean = pickerProps.visibleBeans.find((b) => b.id === selectedBeanId);
        setValue('restockCost', bean?.cost_per_kg != null ? bean.cost_per_kg.toString() : '');
    }, [selectedBeanId, pickerProps.visibleBeans, setValue]);

    return (
        <div className="flex flex-col gap-6">
            <BeanSelector
                label={t('addBeanModal.selectBeanRestock')}
                {...pickerProps}
                selectedBeanId={selectedBeanId}
            />

            <WarmActionPanel enabled={!!selectedBeanId}>
                <label className={labelCls}>
                    <Scale size={14} /> {t('addBeanModal.restock.weight')}
                </label>
                <div className="flex items-center gap-3">
                    <input
                        {...NUMERIC_INPUT_PROPS}
                        className={`${inputCls} text-2xl font-semibold p-4`}
                        placeholder="0"
                        value={restockAmount}
                        onChange={(e) => setValue('restockAmount', sanitizeDecimal(e.target.value))}
                    />
                    <div className="text-lg font-medium text-muted">kg</div>
                </div>

                <label className={`${labelCls} mt-4`}>
                    <Scale size={14} /> {t('addBeanModal.form.cost')}
                </label>
                <input
                    {...NUMERIC_INPUT_PROPS}
                    className={inputCls}
                    placeholder={t('addBeanModal.form.costPlaceholder')}
                    value={restockCost}
                    onChange={(e) => setValue('restockCost', sanitizeDecimal(e.target.value))}
                />

                <div className="flex gap-2 mt-4">
                    {[
                        { label: '+0.5kg', amount: 0.5 },
                        { label: '+1kg', amount: 1 },
                    ].map(({ label, amount }) => (
                        <Button
                            key={amount}
                            onClick={() => {
                                const parsed = parseFloat(restockAmount) || 0;
                                setValue('restockAmount', (Math.round((parsed + amount) * 1000) / 1000).toString());
                            }}
                            variant="outline"
                            shape="rect"
                            className="flex-1"
                        >
                            {label}
                        </Button>
                    ))}
                    <Button onClick={() => setValue('restockAmount', '')} variant="danger" shape="rect">
                        {t('addBeanModal.restock.clear')}
                    </Button>
                </div>
            </WarmActionPanel>
        </div>
    );
};
