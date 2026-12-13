import type { BlendWithComponents } from '@entities/blend';
import { Card } from '@shared/ui/Card';
import { Chip } from '@shared/ui/Chip';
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
        listFailed,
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
                <Chip onClick={toggleArchived} selected={viewingArchived} className="self-end">
                    <Archive size={13} strokeWidth={1.75} />
                    {t('catalog.showArchived', { n: archivedCount })}
                </Chip>
            )}
            {isLoading ? (
                <div className="flex items-center justify-center py-12 text-sm text-muted">{t('beans.loading')}</div>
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
            {listFailed ? (
                <Card role="alert" padding="lg" className="text-center text-sm text-muted">
                    {t('dashboard.inventoryLoadFailed')}
                </Card>
            ) : !isLoading && !hasAnyBlend ? (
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
