import { cn } from '@shared/lib/cn';
import { formatKg } from '@shared/lib/format';
import type { FirstEntryState } from '@shared/lib/useFirstEntry';
import { FirstEntry } from '@shared/ui/FirstEntry';
import { useTranslation } from 'react-i18next';
import { useBlendForm } from '../model/useBlendForm';
import { BlendFields } from './BlendFields';

interface BlendFirstEntryProps {
    entry: FirstEntryState;
    onDone: (blendId: string) => void;
}

/** The blend tab while it is empty. */
export const BlendFirstEntry = ({ entry, onDone }: BlendFirstEntryProps) => {
    const { t } = useTranslation();
    const form = useBlendForm({
        editing: null,
        onSaved: (id) => {
            entry.close();
            onDone(id);
        },
    });
    const { rows, options, roastable, name } = form;

    const picked = rows.filter((row) => row.bean_id);
    const composition = picked
        .map((row) => `${options.find((option) => option.value === row.bean_id)?.label ?? ''} ${row.ratio_pct}%`)
        .join(' · ');
    const cells = [
        name.trim() || t('beans.blend.modal.nameLabel'),
        composition || '—',
        roastable ? formatKg(roastable.maxGrams) : '—',
    ];

    return (
        <FirstEntry
            testId="blend-form"
            title={t('inventory.entry.blend.title')}
            description={t('inventory.entry.blend.description')}
            columns="grid-cols-[130px_minmax(0,1fr)_120px] @max-5xl:grid-cols-[minmax(0,1fr)_120px]"
            head={[t('beans.blend.column.name'), t('beans.blend.composition'), t('beans.blend.column.roastable')]}
            example={[t('inventory.entry.blend.exampleName'), 'Brazil Cerrado 60% · Colombia Huila 40%', '24.00']}
            draft={name || picked.length > 0 ? cells : null}
            details={roastable && <StockAfterRoast {...roastable} />}
            submitLabel={t('beans.blend.addBlend')}
            saving={form.saving}
            onSubmit={() => form.submit(entry.hold)}
        >
            <BlendFields form={form} />
        </FirstEntry>
    );
};

const StockAfterRoast = ({
    maxGrams,
    limitingBeanId,
    limitingBeanName,
    inputs,
}: NonNullable<ReturnType<typeof useBlendForm>['roastable']>) => {
    const { t } = useTranslation();
    if (maxGrams <= 0) {
        const name = inputs.find((input) => input.effectiveGrams <= 0)?.beanName;
        return <p className="text-danger">{t('beans.blend.modal.short', { name })}</p>;
    }
    const lineCls = 'grid grid-cols-[minmax(0,1fr)_72px_72px] gap-x-4 py-1';
    return (
        <>
            <p className="mb-2 text-xs text-muted">
                {t('inventory.entry.blend.ifRoasted', { kg: formatKg(maxGrams) })}
            </p>
            <div className={cn(lineCls, 'text-xs text-muted')}>
                <span>{t('beans.blend.modal.beanColumn')}</span>
                <span className="text-right">{t('inventory.entry.blend.used')}</span>
                <span className="text-right">{t('inventory.entry.blend.left')}</span>
            </div>
            {inputs.map((input) => {
                const used = (maxGrams * input.ratioPct) / 100;
                return (
                    <div key={input.beanId} className={lineCls}>
                        <span className="truncate">{input.beanName}</span>
                        <span className="text-right">{formatKg(used)}</span>
                        <span className={cn('text-right', input.beanId === limitingBeanId && 'text-warning')}>
                            {formatKg(input.effectiveGrams - used)}
                        </span>
                    </div>
                );
            })}
            <p className="mt-2 text-muted">{t('inventory.entry.blend.limiting', { name: limitingBeanName })}</p>
        </>
    );
};
