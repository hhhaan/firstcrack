import { currencySymbol, formatAmount, groupDecimal, sanitizeDecimal } from '@shared/lib/format';
import { inputSmCls } from '@shared/ui/form-styles';
import { LinkButton } from '@shared/ui/LinkButton';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { BeanRow } from '../model/rows';

type CostCellProps = {
    row: BeanRow;
    onSaveCost: (cost: number) => void;
};

/** Stock value, or the place to type the missing price. */
export const CostCell = ({ row: { asset, bean }, onSaveCost }: CostCellProps) => {
    const { t, i18n } = useTranslation();
    const [draft, setDraft] = useState<string | null>(null);
    const cancelled = useRef(false);

    if (!asset) return <span className="text-muted">—</span>;
    if (asset.costSource !== 'none') {
        if (!asset.assetValue) return <span className="text-muted">—</span>;
        return `${currencySymbol(i18n.language)}${formatAmount(asset.assetValue, i18n.language)}`;
    }
    if (draft == null) {
        return (
            <LinkButton
                variant="underline"
                className="font-normal"
                onClick={(event) => {
                    event.stopPropagation();
                    cancelled.current = false;
                    setDraft('');
                }}
            >
                {t('beanList.enterCost')}
            </LinkButton>
        );
    }
    return (
        <input
            autoFocus
            inputMode="decimal"
            autoComplete="off"
            aria-label={`${bean.name} ${t('addBeanModal.form.cost')}`}
            placeholder={t('addBeanModal.form.cost')}
            className={`${inputSmCls} h-7 w-26 py-0 text-right`}
            value={draft}
            onClick={(event) => event.stopPropagation()}
            onChange={(event) => setDraft(groupDecimal(event.target.value))}
            onKeyDown={(event) => {
                // Arrow keys and Escape belong to the field here, not to the table or the panel.
                event.stopPropagation();
                if (event.key === 'Escape') cancelled.current = true;
                if (event.key === 'Escape' || event.key === 'Enter') event.currentTarget.blur();
            }}
            onBlur={() => {
                const cost = Number.parseFloat(sanitizeDecimal(draft));
                if (!cancelled.current && cost > 0) onSaveCost(cost);
                setDraft(null);
            }}
        />
    );
};
