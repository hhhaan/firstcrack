import type { BlendWithComponents } from '@entities/blend';
import { chipCls } from '@shared/ui/form-styles';
import { MasterDetailLayout } from '@shared/ui/MasterDetailLayout';
import { BlendDetail } from '@widgets/blend-detail/ui/BlendDetail';
import { useBlendListState } from '@widgets/blend-list/model/useBlendListState';
import { BlendCard } from '@widgets/blend-list/ui/BlendCard';
import { BlendListEmpty } from '@widgets/blend-list/ui/BlendListEmpty';
import { Archive } from 'lucide-react';
import { useTranslation } from 'react-i18next';

interface BlendListProps {
    hasBeans: boolean;
    onAddOpen: () => void;
    onNeedBeans: () => void;
    onEditOpen: (blend: BlendWithComponents) => void;
}

export const BlendList = ({ hasBeans, onAddOpen, onNeedBeans, onEditOpen }: BlendListProps) => {
    const { t } = useTranslation();
    const {
        blends,
        hasAnyBlend,
        archivedCount,
        viewingArchived,
        toggleArchived,
        isLoading,
        selected,
        setSelectedId,
        roastableByBlendId,
        roastable,
        selectedRoastedGrams,
        stockSummaries,
        handleDelete,
        handleRestore,
    } = useBlendListState();

    const leftPanel = (
        <div className="flex flex-col gap-2">
            {archivedCount > 0 && (
                <button
                    type="button"
                    aria-pressed={viewingArchived}
                    onClick={toggleArchived}
                    className={`${chipCls(viewingArchived)} inline-flex items-center gap-1.5 self-end whitespace-nowrap`}
                >
                    <Archive size={13} strokeWidth={1.75} />
                    {t('catalog.showArchived', { n: archivedCount })}
                </button>
            )}
            {isLoading ? (
                <div className="flex items-center justify-center py-12 text-sm text-muted dark:text-primary">
                    {t('beans.loading')}
                </div>
            ) : (
                blends.map((blend) => (
                    <BlendCard
                        key={blend.id}
                        blend={blend}
                        roastableKg={(roastableByBlendId[blend.id]?.maxGrams ?? 0) / 1000}
                        onSelect={() => setSelectedId(blend.id)}
                    />
                ))
            )}
        </div>
    );

    return (
        <>
            {!isLoading && !hasAnyBlend ? (
                <BlendListEmpty hasBeans={hasBeans} onAdd={onAddOpen} onNeedBeans={onNeedBeans} />
            ) : (
                <MasterDetailLayout
                    left={leftPanel}
                    detail={
                        selected ? (
                            <BlendDetail
                                blend={selected}
                                roastable={roastable}
                                stockSummaries={stockSummaries}
                                roastedGrams={selectedRoastedGrams}
                                onEdit={onEditOpen}
                                onDelete={handleDelete}
                                onRestore={handleRestore}
                            />
                        ) : null
                    }
                    placeholder={t('beans.blend.selectBlend')}
                />
            )}
        </>
    );
};
