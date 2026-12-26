import { useManualAdjust } from '@features/adjust-stock';
import { cn } from '@shared/lib/cn';
import { formatKg, sanitizeDecimal } from '@shared/lib/format';
import { useNavigationStore } from '@shared/store/navigation';
import { FirstEntry } from '@shared/ui/FirstEntry';
import { FormSelect } from '@shared/ui/FormSelect';
import { compactLabelCls, inputCls } from '@shared/ui/form-styles';
import { LinkButton } from '@shared/ui/LinkButton';
import { UnitInput } from '@shared/ui/UnitInput';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RoastedInventory } from '../model/useRoastedInventory';
import { stockItemOptions, stockItems } from './stockItemOptions';

/** The roasted tab while it is empty: an opening count for coffee roasted before the app. */
export const RoastedFirstEntry = ({ state }: { state: RoastedInventory }) => {
    const { t } = useTranslation();
    const { entry } = state;
    const [key, setKey] = useState('');
    const [amount, setAmount] = useState('');
    const [tried, setTried] = useState(false);

    const items = stockItems(state);
    const [kind, id] = key.split(':');
    const isBlend = kind === 'blend';
    const { saving, setCounted } = useManualAdjust({
        kind: 'roasted',
        beanId: isBlend ? null : id,
        blendId: isBlend ? id : null,
    });

    const grams = Math.round(Number.parseFloat(amount) * 1000) || 0;
    const cells = [
        [...items.beans, ...items.blends].find((item) => item.key === key)?.name ?? t('inventory.entry.roasted.item'),
        key ? t(isBlend ? 'inventory.roasted.blendBadge' : 'inventory.roasted.singleBadge') : '—',
        formatKg(grams),
    ];

    const submit = async () => {
        setTried(true);
        // An empty shelf needs no entry, so zero is not an answer here.
        if (!key || grams <= 0) {
            document.getElementById(key ? 'roasted-entry-amount' : 'roasted-entry-item')?.focus();
            return;
        }
        entry.hold();
        const saved = await setCounted(grams, '', t('beanDetail.adjustForm.countedDone', { kg: formatKg(grams) }));
        if (!saved) return;
        state.select(key);
        entry.close();
    };

    return (
        <FirstEntry
            testId="roasted-form"
            title={t('inventory.entry.roasted.title')}
            description={t('inventory.entry.roasted.description')}
            columns="grid-cols-[minmax(0,1fr)_90px_90px] @max-5xl:grid-cols-[minmax(0,1fr)_90px]"
            head={[
                t('inventory.roasted.col.name'),
                t('inventory.roasted.col.type'),
                `${t('inventory.roasted.col.stock')} (kg)`,
            ]}
            example={['Ethiopia Yirgacheffe Konga Washed', t('inventory.roasted.singleBadge'), '3.90']}
            draft={key || amount ? cells : null}
            submitLabel={t('inventory.entry.roasted.submit')}
            saving={saving}
            onSubmit={() => void submit()}
            actions={
                <LinkButton
                    variant="underline"
                    className="ml-3 font-normal"
                    onClick={() => useNavigationStore.getState().showView('roast')}
                >
                    {t('inventory.entry.roasted.startRoast')}
                </LinkButton>
            }
        >
            <div className="grid grid-cols-[minmax(0,1fr)_130px] items-start gap-3">
                <div>
                    <label htmlFor="roasted-entry-item" className={compactLabelCls}>
                        {t('inventory.entry.roasted.item')}
                    </label>
                    <FormSelect
                        id="roasted-entry-item"
                        value={key}
                        onChange={(event) => setKey(event.target.value)}
                        className={cn(tried && !key && 'border-danger')}
                    >
                        <option value="" disabled>
                            {t('inventory.entry.roasted.pick')}
                        </option>
                        {stockItemOptions(t, items)}
                    </FormSelect>
                </div>
                <div>
                    <label htmlFor="roasted-entry-amount" className={compactLabelCls}>
                        {t('beanDetail.adjustForm.countedAmount')}
                    </label>
                    <UnitInput
                        id="roasted-entry-amount"
                        unit="kg"
                        inputMode="decimal"
                        autoComplete="off"
                        placeholder="0"
                        aria-invalid={tried && grams <= 0}
                        className={cn(inputCls, 'pr-9')}
                        value={amount}
                        onChange={(event) => setAmount(sanitizeDecimal(event.target.value))}
                    />
                </div>
            </div>
        </FirstEntry>
    );
};
