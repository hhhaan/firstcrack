import { cn } from '@shared/lib/cn';
import { formatKg, sanitizeDecimal } from '@shared/lib/format';
import { InlineField, InlineForm, inlineFieldCls } from '@shared/ui/InlineForm';
import { SegmentedControl } from '@shared/ui/SegmentedControl';
import { UnitInput } from '@shared/ui/UnitInput';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { parseAdjustUnits } from '../lib/parseAdjustUnits';
import { type AdjustTarget, useManualAdjust } from '../model/useManualAdjust';

interface InlineAdjustFormProps {
    target: AdjustTarget;
    /** Bags or grams; undefined while the balance is unknown. */
    current: number | undefined;
    onClose: () => void;
}

/** Count or write off roasted and finished stock inside its side panel. */
export const InlineAdjustForm = ({ target, current, onClose }: InlineAdjustFormProps) => {
    const { t } = useTranslation();
    const { saving, setCounted, writeOff } = useManualAdjust(target);
    const amountRef = useRef<HTMLInputElement>(null);
    const [mode, setMode] = useState<'counted' | 'writeOff'>('counted');
    const [amount, setAmount] = useState('');
    const [note, setNote] = useState('');

    const bags = target.kind === 'product';
    const unit = bags ? t('inventory.products.unitSuffix') : 'kg';
    const show = (value: number) => (bags ? String(value) : formatKg(value));

    // Stock counts in whole bags or in grams. A count of zero is a real answer.
    const parsed = () => {
        if (bags) return /^0+$/.test(amount) ? 0 : parseAdjustUnits(amount);
        const kg = Number.parseFloat(amount);
        return Number.isFinite(kg) ? Math.round(kg * 1000) : null;
    };
    const value = parsed();

    const preview = () => {
        if (value == null || current === undefined) return ' ';
        const key = (name: string) => (bags ? `inventory.adjust.${name}Units` : `beanDetail.adjustForm.${name}`);
        if (mode === 'writeOff') return t(key('after'), { kg: show(current - value), n: current - value });
        const difference = value - current;
        const signed = `${difference > 0 ? '+' : ''}${show(difference)}`;
        return t(key('difference'), { kg: signed, n: signed });
    };

    const submit = async () => {
        // Writing off zero is not an answer.
        if (value == null || (mode === 'writeOff' && value === 0)) return amountRef.current?.focus();
        const done = t(bags ? `inventory.adjust.${mode}DoneUnits` : `beanDetail.adjustForm.${mode}Done`, {
            kg: show(value),
            n: value,
        });
        const saved = await (mode === 'counted' ? setCounted : writeOff)(value, note.trim(), done);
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
                    unit={unit}
                    inputMode={bags ? 'numeric' : 'decimal'}
                    autoComplete="off"
                    placeholder={mode === 'counted' ? show(Math.max(0, current ?? 0)) : '0'}
                    className={cn(inlineFieldCls, bags ? 'pr-12' : 'pr-9')}
                    value={amount}
                    // Keep "." for bags so "1.5" stays visible and is refused, not read as 15.
                    onChange={(event) =>
                        setAmount(
                            bags ? event.target.value.replace(/[^0-9.]/g, '') : sanitizeDecimal(event.target.value),
                        )
                    }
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
