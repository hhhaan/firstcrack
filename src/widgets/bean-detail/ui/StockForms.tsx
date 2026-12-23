import { cn } from '@shared/lib/cn';
import { currencySymbol, formatKg, groupDecimal, sanitizeDecimal } from '@shared/lib/format';
import type { Bean } from '@shared/types/database.types';
import { DateField } from '@shared/ui/DateField';
import { InlineField, InlineForm, inlineFieldCls } from '@shared/ui/InlineForm';
import { SegmentedControl } from '@shared/ui/SegmentedControl';
import { UnitInput } from '@shared/ui/UnitInput';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useManualStock } from '../model/useManualStock';

const unitFieldCls = cn(inlineFieldCls, 'pr-9');

/** Typed kilograms → grams, or null while empty or unreadable. */
const toGrams = (text: string): number | null => {
    const kg = Number.parseFloat(text);
    return Number.isFinite(kg) ? Math.round(kg * 1000) : null;
};

interface StockFormProps {
    bean: Bean;
    onClose: () => void;
}

export const RestockForm = ({ bean, onClose }: StockFormProps) => {
    const { t, i18n } = useTranslation();
    const { saving, restock } = useManualStock(bean);
    const amountRef = useRef<HTMLInputElement>(null);
    const [today] = useState(() => new Date());
    const [amount, setAmount] = useState('');
    const [cost, setCost] = useState(bean.cost_per_kg == null ? '' : groupDecimal(String(bean.cost_per_kg)));
    const [day, setDay] = useState(today);

    const submit = async () => {
        const grams = toGrams(amount);
        if (!grams) return amountRef.current?.focus();
        const price = Number.parseFloat(sanitizeDecimal(cost));
        if (await restock(grams, Number.isFinite(price) ? price : null, day)) onClose();
    };

    return (
        <InlineForm
            submitLabel={t('beanDetail.restockForm.submit')}
            saving={saving}
            onSubmit={submit}
            onClose={onClose}
        >
            <InlineField label={t('beanDetail.restockForm.amount')}>
                <UnitInput
                    ref={amountRef}
                    autoFocus
                    unit="kg"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder="0"
                    className={unitFieldCls}
                    data-testid="bean-restock-amount"
                    value={amount}
                    onChange={(event) => setAmount(sanitizeDecimal(event.target.value))}
                />
            </InlineField>
            <InlineField label={t('addBeanModal.form.cost')}>
                <UnitInput
                    unit={currencySymbol(i18n.language)}
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder={t('common.optional')}
                    className={unitFieldCls}
                    value={cost}
                    onChange={(event) => setCost(groupDecimal(event.target.value))}
                />
            </InlineField>
            <InlineField label={t('beanDetail.restockForm.date')}>
                <DateField value={day} onChange={setDay} max={today} className={inlineFieldCls} />
            </InlineField>
        </InlineForm>
    );
};

export const AdjustForm = ({ bean, currentGrams, onClose }: StockFormProps & { currentGrams: number }) => {
    const { t } = useTranslation();
    const { saving, setCounted, writeOff } = useManualStock(bean);
    const amountRef = useRef<HTMLInputElement>(null);
    const [mode, setMode] = useState<'counted' | 'writeOff'>('counted');
    const [amount, setAmount] = useState('');
    const [note, setNote] = useState('');
    const grams = toGrams(amount);

    const preview = () => {
        if (grams == null) return ' ';
        if (mode === 'writeOff') return t('beanDetail.adjustForm.after', { kg: formatKg(currentGrams - grams) });
        const difference = grams - currentGrams;
        return t('beanDetail.adjustForm.difference', { kg: `${difference > 0 ? '+' : ''}${formatKg(difference)}` });
    };

    const submit = async () => {
        // A count of zero is a real answer; writing off zero is not.
        if (grams == null || (mode === 'writeOff' && grams === 0)) return amountRef.current?.focus();
        const saved = await (mode === 'counted' ? setCounted(grams, note.trim()) : writeOff(grams, note.trim()));
        if (saved) onClose();
    };

    return (
        <InlineForm
            submitLabel={t(`beanDetail.adjustForm.${mode}Submit`)}
            saving={saving}
            onSubmit={submit}
            onClose={onClose}
        >
            <SegmentedControl
                fill
                className="mb-1"
                value={mode}
                onValueChange={(next) => {
                    setMode(next);
                    amountRef.current?.focus();
                }}
                options={[
                    { value: 'counted', label: t('beanDetail.adjustForm.counted') },
                    { value: 'writeOff', label: t('beanDetail.adjustForm.writeOff') },
                ]}
            />
            <InlineField label={t(`beanDetail.adjustForm.${mode}Amount`)}>
                <UnitInput
                    ref={amountRef}
                    autoFocus
                    unit="kg"
                    inputMode="decimal"
                    autoComplete="off"
                    placeholder={mode === 'counted' ? formatKg(Math.max(0, currentGrams)) : '0'}
                    className={unitFieldCls}
                    value={amount}
                    onChange={(event) => setAmount(sanitizeDecimal(event.target.value))}
                />
            </InlineField>
            <InlineField label={t('beanDetail.adjustForm.note')}>
                <input
                    autoComplete="off"
                    maxLength={200}
                    placeholder={t('common.optional')}
                    className={inlineFieldCls}
                    value={note}
                    onChange={(event) => setNote(event.target.value)}
                />
            </InlineField>
            <p className="text-right text-xs text-muted tabular-nums">{preview()}</p>
        </InlineForm>
    );
};
