import type { BlendWithComponents } from '@entities/blend';
import { cn } from '@shared/lib/cn';
import { formatKg } from '@shared/lib/format';
import { DenseList } from '@shared/ui/DenseList';
import { EntryBlocked } from '@shared/ui/FirstEntry';
import { InspectorLayout } from '@shared/ui/Inspector';
import { denseHeadCls, denseRowCls } from '@shared/ui/table-styles';
import { BlendFirstEntry } from '@widgets/add-blend-modal';
import { BlendDetail } from '@widgets/blend-detail/ui/BlendDetail';
import { useTranslation } from 'react-i18next';
import type { BlendListState } from '../model/useBlendListState';

interface BlendListProps {
    state: BlendListState;
    hasBeans: boolean;
    onNeedBeans: () => void;
    onEditOpen: (blend: BlendWithComponents) => void;
}

const compositionText = (blend: BlendWithComponents) =>
    blend.blend_components.map((c) => `${c.beans.name} ${c.ratio_pct}%`).join(' · ');

export const BlendList = ({ state, hasBeans, onNeedBeans, onEditOpen }: BlendListProps) => {
    const { t } = useTranslation();
    const { blends, isLoading, selected, select, roastableByBlendId } = state;

    if (state.entry.shown) {
        if (hasBeans) return <BlendFirstEntry entry={state.entry} onDone={select} />;
        return (
            <EntryBlocked
                title={t('inventory.entry.needBeans.title')}
                description={t('inventory.entry.needBeans.blend')}
                action={t('beans.addBean')}
                onAction={onNeedBeans}
            />
        );
    }

    const columns = selected ? 'grid-cols-[minmax(0,1fr)_140px]' : 'grid-cols-[minmax(0,240px)_minmax(0,1fr)_140px]';

    return (
        <InspectorLayout
            onClose={() => select(null)}
            panel={
                selected && (
                    <BlendDetail
                        key={selected.id}
                        blend={selected}
                        roastable={state.roastable}
                        stockSummaries={state.stockSummaries}
                        roastedGrams={state.selectedRoastedGrams}
                        onEdit={onEditOpen}
                        onDelete={state.handleDelete}
                        onRestore={state.handleRestore}
                        onClose={() => select(null)}
                    />
                )
            }
        >
            <DenseList
                label={t('inventory.tabs.blend')}
                ids={blends.map((blend) => blend.id)}
                selectedId={selected?.id ?? null}
                onSelect={select}
                head={
                    <div className={cn(denseHeadCls, columns)}>
                        <div>{t('beans.blend.column.name')}</div>
                        {!selected && <div>{t('beans.blend.composition')}</div>}
                        <div className="text-right">{t('beans.blend.column.roastable')}</div>
                    </div>
                }
            >
                {isLoading ? (
                    <div className="py-12 text-center text-[13px] text-muted">{t('beans.loading')}</div>
                ) : blends.length === 0 ? (
                    <div className="px-5 py-10 text-center text-[13px] text-muted">{t('beanList.noResults')}</div>
                ) : (
                    blends.map((blend) => {
                        const maxGrams = roastableByBlendId[blend.id]?.maxGrams ?? 0;
                        const composition = compositionText(blend);
                        return (
                            <div
                                key={blend.id}
                                data-row-id={blend.id}
                                data-selected={selected?.id === blend.id}
                                onClick={() => select(selected?.id === blend.id ? null : blend.id)}
                                className={cn(denseRowCls, columns)}
                            >
                                <div className="truncate font-medium" title={blend.name}>
                                    {blend.name}
                                </div>
                                {!selected && (
                                    <div className="truncate text-muted" title={composition}>
                                        {composition}
                                    </div>
                                )}
                                <div className={cn('text-right', maxGrams <= 0 && 'text-muted')}>
                                    {maxGrams > 0 ? formatKg(maxGrams) : t('beans.blend.short')}
                                </div>
                            </div>
                        );
                    })
                )}
            </DenseList>
        </InspectorLayout>
    );
};
