import { useActiveWorkspace } from '@entities/organization';
import type { Product } from '@entities/product';
import { RowActionMenu } from '@shared/ui/RowActionMenu';
import { SearchField } from '@shared/ui/SearchField';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { ProductsTable, useProductList } from '@widgets/products-table';
import { Plus } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

/**
 * Orders → Products renders the same table Beans owns. Beans puts search, the `⋯` menu and "new product"
 * in its tab bar and page header, which Orders has no equivalent of, so that toolbar lives here.
 */
export function ProductsTab() {
    const { t } = useTranslation();
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const products = useProductList(userId);
    const [form, setForm] = useState<Product | 'new' | null>(null);
    // The first-product form has its own button; the menu stays, as the way back to archived products.
    const listed = !products.isLoading && !products.entry.shown;

    return (
        <div className="flex min-h-0 flex-1 flex-col">
            <div className="mb-1 flex shrink-0 items-center justify-end gap-1">
                {listed && (
                    <SearchField
                        value={products.search}
                        onChange={(event) => products.setSearch(event.target.value)}
                        placeholder={t('beanList.searchPlaceholder')}
                        className="h-8 w-55 rounded-lg border-transparent bg-transparent px-2.5 shadow-none focus-within:border-transparent focus-within:ring-0 focus-within:bg-surface hover:bg-surface"
                    />
                )}
                <RowActionMenu label={t('common.more')} actions={products.menuActions} />
                {listed && (
                    <SurfaceButton
                        onClick={() => setForm('new')}
                        icon={<Plus size={14} strokeWidth={2} />}
                        className="px-4 py-2"
                    >
                        {t('orders.product.newTitle')}
                    </SurfaceButton>
                )}
            </div>

            <ProductsTable state={products} form={form} onFormChange={setForm} />
        </div>
    );
}
