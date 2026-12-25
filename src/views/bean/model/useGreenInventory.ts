import { activeBeans } from '@entities/bean/lib';
import { useBeans, useDeleteBean, useUpdateBean } from '@entities/bean/queries';
import { recomputeInventoryAlerts, useBeanUsage } from '@entities/bean-stock-event';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { useFirstEntry } from '@shared/lib/useFirstEntry';
import { useAuthStore } from '@shared/store/auth';
import { useCatalogVisibility } from '@shared/store/catalog-visibility';
import { useToastStore } from '@shared/store/toast';
import type { Bean } from '@shared/types/database.types';
import { useQueryClient } from '@tanstack/react-query';
import { type BeanRow, beanOriginText, buildBeanRow } from '@widgets/bean-list/model/rows';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useGreenInventoryAssets } from './useGreenInventoryAssets';

const lacksCost = ({ asset }: BeanRow) => asset?.costSource === 'none' && asset.valuedGrams > 0;

/** Rows, filters and edits of the green coffee tab. */
export const useGreenInventory = (userId: string) => {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const { data: beans = EMPTY_ARRAY, isLoading } = useBeans(userId);
    const assets = useGreenInventoryAssets(userId, beans);
    const { data: usage } = useBeanUsage(userId);
    const { mutate: deleteBean } = useDeleteBean(userId);
    const { mutate: updateBean } = useUpdateBean(userId);
    const authUserId = useAuthStore((state) => state.user?.id ?? '');
    const { hidden, setHidden } = useCatalogVisibility(authUserId, userId, 'beans');

    const [search, setSearch] = useState('');
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [showHidden, setShowHidden] = useState(false);
    const [showArchived, setShowArchived] = useState(false);
    const [missingCostOnly, setMissingCostOnly] = useState(false);

    const unarchived = activeBeans(beans);
    const archivedCount = beans.length - unarchived.length;
    const hiddenCount = unarchived.filter((bean) => hidden.has(bean.id)).length;
    // Restoring the last archived bean drops back to the active list instead of an empty view.
    const viewingArchived = showArchived && archivedCount > 0;
    const entry = useFirstEntry(!isLoading && unarchived.length === 0 && !viewingArchived);
    const toRow = (bean: Bean) =>
        buildBeanRow(bean, {
            stock: assets.stockSummaries,
            assets: assets.isLoading || assets.isError ? {} : assets.summary.byBeanId,
            usage,
        });
    const shownRows = (
        viewingArchived
            ? beans.filter((bean) => bean.archived_at != null)
            : unarchived.filter((bean) => showHidden || !hidden.has(bean.id))
    ).map(toRow);
    const missingCostCount = shownRows.filter(lacksCost).length;
    const viewingMissingCost = missingCostOnly && missingCostCount > 0;

    const query = search.trim().toLowerCase();
    const rows = shownRows.filter(
        (row) =>
            (!viewingMissingCost || lacksCost(row)) &&
            `${row.bean.name} ${beanOriginText(row.bean)}`.toLowerCase().includes(query),
    );
    // Search only narrows the table; the open panel stays.
    const selected = shownRows.find((row) => row.bean.id === selectedId) ?? null;

    const toggleMissingCost = () => {
        setMissingCostOnly(!viewingMissingCost);
        setSelectedId(null);
    };

    return {
        entry,
        hasActive: unarchived.length > 0,
        rows,
        /** Beans in this view before search and the missing-price filter. */
        shownCount: shownRows.length,
        isLoading,
        assets,
        usage,
        hidden,
        search,
        setSearch,
        selected,
        select: setSelectedId,
        archivedCount,
        viewingArchived,
        toggleArchived: () => {
            setShowArchived(!viewingArchived);
            setSelectedId(null);
        },
        hiddenCount,
        showHidden,
        toggleShowHidden: () => setShowHidden(!showHidden),
        missingCostCount,
        viewingMissingCost,
        toggleMissingCost,
        /** A new bean must be visible in the list it was added to. */
        showAdded: (bean: Bean) => {
            setSearch('');
            setMissingCostOnly(false);
            setShowArchived(false);
            setSelectedId(bean.id);
        },
        toggleHidden: (bean: Bean) => {
            const hide = !hidden.has(bean.id);
            setHidden(bean.id, hide);
            if (hide && !showHidden) setSelectedId(null);
        },
        saveCost: (bean: Bean, cost: number) =>
            updateBean(
                { id: bean.id, cost_per_kg: cost },
                {
                    onSuccess: () => {
                        if (missingCostCount === 1) setMissingCostOnly(false);
                        useToastStore.getState().show(t('beanList.costSaved'), 'success', {
                            label: t('common.undo'),
                            onSelect: () => updateBean({ id: bean.id, cost_per_kg: bean.cost_per_kg }),
                        });
                    },
                },
            ),
        remove: (id: string) =>
            deleteBean(id, {
                onSuccess: (outcome) => {
                    setSelectedId(null);
                    recomputeInventoryAlerts(qc, userId);
                    useToastStore
                        .getState()
                        .show(
                            t(outcome === 'archived' ? 'deleteBeanModal.archived' : 'deleteBeanModal.deleted'),
                            'success',
                        );
                },
            }),
        restore: (id: string) => {
            // Leaving the archive with its last bean, so the next removal does not reopen it.
            if (archivedCount === 1) setShowArchived(false);
            updateBean({ id, archived_at: null }, { onSuccess: () => recomputeInventoryAlerts(qc, userId) });
        },
    };
};
