import { useActiveWorkspace } from '@entities/organization';
import { useRoastedStock } from '@entities/roasted-stock-event';
import { FEATURE, useFeature } from '@shared/lib/features';
import { formatKg } from '@shared/lib/format';
import type { FirstEntryState } from '@shared/lib/useFirstEntry';
import { useToastStore } from '@shared/store/toast';
import { FirstEntry } from '@shared/ui/FirstEntry';
import { useTranslation } from 'react-i18next';
import { useProductForm } from '../model/useProductForm';
import { ProductFields } from './ProductFields';

interface ProductFirstEntryProps {
    entry: FirstEntryState;
    onDone: (productId: string) => void;
}

/** The finished-goods tab while it is empty. */
export const ProductFirstEntry = ({ entry, onDone }: ProductFirstEntryProps) => {
    const { t } = useTranslation();
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const { data: roasted } = useRoastedStock(userId, useFeature(FEATURE.roastedInventory));
    const form = useProductForm(null);
    const { name, sku, source, netWeight } = form.values;

    const [kind, id] = source.split(':');
    const sourceName = (kind === 'blend' ? form.blends : form.beans).find((item) => item.id === id)?.name ?? '—';
    const weight = Number(netWeight) || 0;
    const cells = [
        name.trim() || t('orders.product.name'),
        sourceName,
        `${weight} g`,
        `0 ${t('inventory.products.unitSuffix')}`,
    ];

    const bagsText = () => {
        if (!source || weight <= 0 || !roasted) return null;
        const grams = roasted[source]?.grams ?? 0;
        if (grams <= 0) return t('inventory.entry.products.noBulk');
        return t('inventory.entry.products.bagsNow', { kg: formatKg(grams), n: Math.floor(grams / weight) });
    };

    return (
        <FirstEntry
            testId="product-form"
            title={t('inventory.entry.products.title')}
            description={t('inventory.entry.products.description')}
            columns="grid-cols-[minmax(0,1fr)_130px_64px_72px] @max-5xl:grid-cols-[minmax(0,1fr)_64px_72px]"
            head={[
                t('inventory.products.col.name'),
                t('inventory.products.col.source'),
                t('inventory.products.col.weight'),
                t('inventory.products.col.stock'),
            ]}
            example={[
                t('orders.product.nameExample'),
                t('inventory.entry.blend.exampleName'),
                '200 g',
                `0 ${t('inventory.products.unitSuffix')}`,
            ]}
            draft={name || sku || source ? cells : null}
            details={bagsText()}
            submitLabel={t('inventory.entry.products.submit')}
            saving={form.saving}
            onSubmit={() =>
                void form.handleSubmit(async (data) => {
                    entry.hold();
                    const saved = await form.save(data);
                    if (!saved) return;
                    useToastStore.getState().show(t('inventory.entry.products.done'), 'success');
                    entry.close();
                    onDone(saved.id);
                })()
            }
        >
            <ProductFields form={form} />
        </FirstEntry>
    );
};
