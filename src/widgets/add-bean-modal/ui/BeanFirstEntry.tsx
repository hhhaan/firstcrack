import { formatKg } from '@shared/lib/format';
import type { FirstEntryState } from '@shared/lib/useFirstEntry';
import type { Bean } from '@shared/types/database.types';
import { FirstEntry } from '@shared/ui/FirstEntry';
import { useTranslation } from 'react-i18next';
import { useBeanForm } from '../model/useBeanForm';
import { useSaveBean } from '../model/useSaveBean';
import { BeanFields } from './BeanFields';

interface BeanFirstEntryProps {
    userId: string;
    entry: FirstEntryState;
    onDone: (bean: Bean) => void;
}

const EXAMPLE = ['Ethiopia Yirgacheffe Konga Washed', 'Ethiopia · Washed', '60.00'];

/** The green coffee tab while it is empty. */
export const BeanFirstEntry = ({ userId, entry, onDone }: BeanFirstEntryProps) => {
    const { t } = useTranslation();
    const form = useBeanForm(null);
    const { save, saving } = useSaveBean({ userId, bean: null, onAdded: onDone, onClose: entry.close });
    const { name, origin, process, stock, costPerKg } = form.values;

    const cells = [
        name.trim() || t('addBeanModal.form.name'),
        [origin, process].filter(Boolean).join(' · ') || '—',
        formatKg(Math.round(Number.parseFloat(stock) * 1000) || 0),
    ];

    return (
        <FirstEntry
            testId="bean-form"
            title={t('inventory.entry.green.title')}
            description={t('inventory.entry.green.description')}
            columns="grid-cols-[minmax(0,1fr)_150px_110px] @max-5xl:grid-cols-[minmax(0,1fr)_110px]"
            head={[t('beanList.column.name'), t('beanList.column.origin'), t('beanList.column.stock')]}
            example={EXAMPLE}
            draft={name || origin || process || stock || costPerKg ? cells : null}
            details={form.totalText}
            submitLabel={t('beans.addBean')}
            saving={saving}
            onSubmit={() =>
                void form.handleSubmit((values) => {
                    entry.hold();
                    return save(values);
                })()
            }
        >
            <BeanFields form={form} hint={false} />
        </FirstEntry>
    );
};
