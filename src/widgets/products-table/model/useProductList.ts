import { useBeans } from '@entities/bean/queries';
import { useBlends } from '@entities/blend';
import { type Product, useProducts } from '@entities/product';
import { useProductStock } from '@entities/product-stock-event';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { useFirstEntry } from '@shared/lib/useFirstEntry';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

export const useProductList = (userId: string) => {
    const { t } = useTranslation();
    const { data: products = EMPTY_ARRAY, isLoading } = useProducts(userId);
    const stockQuery = useProductStock(userId);
    const { data: beans = EMPTY_ARRAY } = useBeans(userId);
    const { data: blends = EMPTY_ARRAY } = useBlends(userId);

    const [search, setSearch] = useState('');
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [showArchived, setShowArchived] = useState(false);

    // A failed read must not look like zero stock: show "—" and a retry until the balance loads.
    const stockFailed = stockQuery.isError && !stockQuery.data;
    const stockOf = (productId: string): number | undefined =>
        stockFailed ? undefined : (stockQuery.data?.[productId] ?? 0);

    const sourceOf = (p: Product) =>
        (p.bean_id
            ? beans.find((b) => b.id === p.bean_id)?.name
            : p.blend_id
              ? blends.find((b) => b.id === p.blend_id)?.name
              : undefined) ?? '';

    const archivedCount = products.filter((p) => !p.is_active).length;
    // Restoring the last archived product drops back to the active list instead of an empty view.
    const viewingArchived = showArchived && archivedCount > 0;
    const listed = products.filter((p) => p.is_active !== viewingArchived);
    const query = search.trim().toLowerCase();
    const hasActive = products.length > archivedCount;
    const entry = useFirstEntry(!isLoading && !hasActive && !viewingArchived);
    const rows = listed.filter(
        (p) => !query || [p.name, p.sku ?? '', sourceOf(p)].some((text) => text.toLowerCase().includes(query)),
    );

    return {
        rows,
        isLoading,
        entry,
        activeCount: products.length - archivedCount,
        archivedCount,
        viewingArchived,
        /** Entries of the `⋯` menu next to the search box. */
        menuActions:
            archivedCount > 0
                ? [
                      {
                          label: viewingArchived
                              ? t('beans.menu.backToList')
                              : t('catalog.showArchived', { n: archivedCount }),
                          onSelect: () => {
                              setShowArchived(!viewingArchived);
                              setSelectedId(null);
                          },
                      },
                  ]
                : [],
        /** Leaving the archive with its last product, so the next removal does not reopen it. */
        leaveArchiveIfLast: () => {
            if (archivedCount === 1) setShowArchived(false);
        },
        stockOf,
        sourceOf,
        stockFailed,
        retrying: stockQuery.isFetching,
        retry: () => void stockQuery.refetch(),
        search,
        setSearch,
        selected: listed.find((p) => p.id === selectedId) ?? null,
        select: setSelectedId,
    };
};

export type ProductList = ReturnType<typeof useProductList>;
