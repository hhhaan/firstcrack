import { useBeanStockSummaries } from '@entities/bean-stock-event';
import { useBlends, useDeleteBlend, useRestoreBlend } from '@entities/blend';
import { activeBlends } from '@entities/blend/lib';
import { useActiveWorkspace } from '@entities/organization';
import { useRoastedStock } from '@entities/roasted-stock-event';
import { blendRoastableByBlends, EMPTY_BLEND_ROASTABLE } from '@shared/lib/blend-stock';
import { EMPTY_ARRAY, EMPTY_OBJECT } from '@shared/lib/empty';
import { FEATURE, useFeature } from '@shared/lib/features';
import { useFirstEntry } from '@shared/lib/useFirstEntry';
import { useToastStore } from '@shared/store/toast';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

export const useBlendListState = () => {
    const { t } = useTranslation();
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const { data: allBlends = EMPTY_ARRAY, isLoading } = useBlends(userId);
    const { data: stockSummaries = EMPTY_OBJECT } = useBeanStockSummaries(userId);
    const canRoasted = useFeature(FEATURE.roastedInventory);
    const { data: roastedStock } = useRoastedStock(userId, canRoasted);
    const deleteBlend = useDeleteBlend(userId);
    const restoreBlend = useRestoreBlend(userId);

    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [showArchived, setShowArchived] = useState(false);
    const [search, setSearch] = useState('');

    const unarchived = activeBlends(allBlends);
    const archivedCount = allBlends.length - unarchived.length;
    // Restoring the last archived blend drops back to the active list instead of an empty view.
    const viewingArchived = showArchived && archivedCount > 0;
    const entry = useFirstEntry(!isLoading && unarchived.length === 0 && !viewingArchived);
    const listed = viewingArchived ? allBlends.filter((b) => b.archived_at != null) : unarchived;
    const query = search.trim().toLowerCase();
    const blends = listed.filter(
        (b) =>
            !query ||
            [b.name, ...b.blend_components.map((c) => c.beans.name)].some((name) => name.toLowerCase().includes(query)),
    );

    const selected = listed.find((b) => b.id === selectedId) ?? null;

    const roastableByBlendId = useMemo(
        () => blendRoastableByBlends(allBlends, stockSummaries),
        [allBlends, stockSummaries],
    );

    const roastable = selected ? (roastableByBlendId[selected.id] ?? EMPTY_BLEND_ROASTABLE) : EMPTY_BLEND_ROASTABLE;
    /** null = unknown (no roasted inventory or still loading), so no stock warning is shown. */
    const selectedRoastedGrams = selected && roastedStock ? (roastedStock[`blend:${selected.id}`]?.grams ?? 0) : null;

    const handleDelete = (id: string) => {
        deleteBlend.mutate(id, {
            onSuccess: (outcome) => {
                useToastStore
                    .getState()
                    .show(
                        t(
                            outcome === 'archived'
                                ? 'beans.blend.deleteConfirm.archived'
                                : 'beans.blend.deleteConfirm.deleted',
                        ),
                        'success',
                    );
            },
        });
        if (selectedId === id) setSelectedId(null);
    };

    const handleRestore = (id: string) => {
        // Leaving the archive with its last blend, so the next removal does not reopen it.
        if (archivedCount === 1) setShowArchived(false);
        restoreBlend.mutate(id);
    };

    return {
        blends,
        /** Unfiltered, for the count under the title. */
        total: listed.length,
        search,
        setSearch,
        entry,
        archivedCount,
        viewingArchived,
        toggleArchived: () => {
            setShowArchived(!viewingArchived);
            setSelectedId(null);
        },
        isLoading,
        selected,
        select: setSelectedId,
        roastableByBlendId,
        roastable,
        selectedRoastedGrams,
        stockSummaries,
        handleDelete,
        handleRestore,
    };
};

export type BlendListState = ReturnType<typeof useBlendListState>;
