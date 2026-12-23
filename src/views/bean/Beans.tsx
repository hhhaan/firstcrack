import { activeBeans } from '@entities/bean/lib';
import type { BlendWithComponents } from '@entities/blend';
import { activeBlends } from '@entities/blend/lib';
import { useActiveWorkspace } from '@entities/organization';
import type { Product } from '@entities/product';
import { prefetchProductStock } from '@entities/product-stock-event';
import { prefetchRoastedStock } from '@entities/roasted-stock-event';
import { useRoastingStore } from '@features/active-roast';
import { BlendRoastedModal } from '@features/blend-roasted';
import { FEATURE, useFeature } from '@shared/lib/features';
import { formatKg } from '@shared/lib/format';
import { useNavigationStore } from '@shared/store/navigation';
import type { Bean } from '@shared/types/database.types';
import { EmptyState } from '@shared/ui/EmptyState';
import { FormSelect } from '@shared/ui/FormSelect';
import { InspectorLayout } from '@shared/ui/Inspector';
import { PageHeader } from '@shared/ui/PageHeader';
import { PageLayout } from '@shared/ui/PageLayout';
import { PillButton } from '@shared/ui/PillButton';
import { type RowAction, RowActionMenu } from '@shared/ui/RowActionMenu';
import { SearchField } from '@shared/ui/SearchField';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { useQueryClient } from '@tanstack/react-query';
import { AddBeanModal } from '@widgets/add-bean-modal/ui/AddBeanModal';
import { AddBlendModal } from '@widgets/add-blend-modal';
import { BeanDetail } from '@widgets/bean-detail/ui/BeanDetail';
import { BeanList } from '@widgets/bean-list/ui/BeanList';
import { BlendList, useBlendListState } from '@widgets/blend-list';
import { ProductsTable, useProductList } from '@widgets/products-table';
import { Coffee, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useGreenInventory } from './model/useGreenInventory';
import { useRoastedInventory } from './model/useRoastedInventory';
import { GreenSummary } from './ui/GreenSummary';
import { InventoryLocked } from './ui/InventoryLocked';
import { type InventoryTab, InventoryTabBar } from './ui/InventoryTabBar';
import { RoastedInventoryTab } from './ui/RoastedInventoryTab';

type BeansProps = {
    onUpgrade?: () => void;
};

export const Beans = ({ onUpgrade }: BeansProps) => {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const green = useGreenInventory(userId);
    const blends = useBlendListState();
    const canRoasted = useFeature(FEATURE.roastedInventory);
    const canProducts = useFeature(FEATURE.productStock);
    const [activeTab, setActiveTab] = useState<InventoryTab>('green');
    // An empty id keeps a locked tab from reading anything.
    const roasted = useRoastedInventory(canRoasted ? userId : '', activeTab === 'roasted');
    const products = useProductList(canProducts ? userId : '');

    // Warm inventory caches so tab switches are cache hits.
    useEffect(() => {
        if (!userId) return;
        if (canRoasted) void prefetchRoastedStock(qc, userId);
        if (canProducts) void prefetchProductStock(qc, userId);
    }, [userId, canRoasted, canProducts, qc]);

    const [beanForm, setBeanForm] = useState<Bean | 'new' | null>(null);
    const [blendForm, setBlendForm] = useState<BlendWithComponents | 'new' | null>(null);
    const [productForm, setProductForm] = useState<Product | 'new' | null>(null);
    const [blendRoastedOpen, setBlendRoastedOpen] = useState(false);

    // A blend is made of beans, so without any the first step is a bean.
    const addBlend = () => {
        if (green.hasActive) {
            setBlendForm('new');
            return;
        }
        setActiveTab('green');
        setBeanForm('new');
    };

    const startRoast = (bean: Bean) => {
        useRoastingStore.getState().completeBatch();
        useRoastingStore.getState().setPendingBean(bean.id, bean.name);
        useNavigationStore.getState().showView('roast');
    };

    const { selected } = green;
    const listActions: Partial<Record<InventoryTab, RowAction[]>> = {
        green: [
            ...(!green.viewingArchived && (green.hiddenCount > 0 || green.showHidden)
                ? [
                      {
                          label: t(green.showHidden ? 'beans.menu.concealHidden' : 'catalog.showHidden'),
                          onSelect: green.toggleShowHidden,
                      },
                  ]
                : []),
            ...(green.archivedCount > 0
                ? [
                      {
                          label: green.viewingArchived
                              ? t('beans.menu.backToList')
                              : t('catalog.showArchived', { n: green.archivedCount }),
                          onSelect: green.toggleArchived,
                      },
                  ]
                : []),
        ],
        blend:
            blends.archivedCount > 0
                ? [
                      {
                          label: blends.viewingArchived
                              ? t('beans.menu.backToList')
                              : t('catalog.showArchived', { n: blends.archivedCount }),
                          onSelect: blends.toggleArchived,
                      },
                  ]
                : [],
        products: products.menuActions,
    };

    const addButton = (label: string, onClick: () => void) => (
        <PillButton data-testid={activeTab === 'green' ? 'beans-add-lot' : undefined} onClick={onClick}>
            {activeTab !== 'roasted' && <Plus size={15} strokeWidth={2.5} />}
            {label}
        </PillButton>
    );
    const headerAction = () => {
        switch (activeTab) {
            case 'green':
                return addButton(t('beans.addBean'), () => setBeanForm('new'));
            case 'blend':
                return addButton(t('beans.blend.addBlend'), addBlend);
            case 'roasted':
                return canRoasted && addButton(t('inventory.roasted.blendAction'), () => setBlendRoastedOpen(true));
            case 'products':
                return canProducts && addButton(t('orders.product.newTitle'), () => setProductForm('new'));
        }
    };

    const greenIsEmpty = !green.isLoading && green.beans.length === 0;
    const locked = (activeTab === 'roasted' && !canRoasted) || (activeTab === 'products' && !canProducts);
    const summary = (text: string) => <span className="text-[13px] tabular-nums">{text}</span>;
    const subtitle = () => {
        switch (activeTab) {
            case 'green':
                return !green.isLoading && !greenIsEmpty ? <GreenSummary green={green} /> : undefined;
            case 'blend':
                return blends.total > 0 ? summary(t('beans.summary.count', { count: blends.total })) : undefined;
            case 'roasted':
                return roasted.hasStock && !roasted.stockFailed
                    ? summary(t('inventory.roasted.total', { kg: formatKg(roasted.totalGrams) }))
                    : undefined;
            case 'products':
                return products.activeCount > 0
                    ? summary(t('beans.summary.count', { count: products.activeCount }))
                    : undefined;
        }
    };

    const list = { green, blend: blends, roasted, products }[activeTab];
    const searchable = {
        green: !greenIsEmpty,
        blend: blends.hasAnyBlend,
        roasted: canRoasted && roasted.hasStock,
        products: canProducts && (products.hasActive || products.viewingArchived),
    }[activeTab];

    // Opening stock entry: any bean or blend, including ones with no ledger rows yet.
    const pickerBeans = activeBeans(roasted.beans);
    const pickerBlends = activeBlends(roasted.blends);
    const stockPicker = activeTab === 'roasted' && canRoasted && pickerBeans.length + pickerBlends.length > 0 && (
        <FormSelect
            value=""
            onChange={(event) => roasted.select(event.target.value, true)}
            aria-label={t('inventory.roasted.recordStock')}
            wrapperClassName="w-36"
            className="h-8 min-h-0 rounded-lg border-transparent bg-transparent text-[13px] shadow-none hover:bg-surface"
        >
            <option value="" disabled>
                {t('inventory.roasted.recordStock')}
            </option>
            {pickerBeans.length > 0 && (
                <optgroup label={t('inventory.roasted.singleBadge')}>
                    {pickerBeans.map((bean) => (
                        <option key={bean.id} value={`bean:${bean.id}`}>
                            {bean.name}
                        </option>
                    ))}
                </optgroup>
            )}
            {pickerBlends.length > 0 && (
                <optgroup label={t('inventory.roasted.blendBadge')}>
                    {pickerBlends.map((blend) => (
                        <option key={blend.id} value={`blend:${blend.id}`}>
                            {blend.name}
                        </option>
                    ))}
                </optgroup>
            )}
        </FormSelect>
    );

    return (
        <PageLayout fill={!locked}>
            {beanForm && (
                <AddBeanModal
                    userId={userId}
                    bean={beanForm === 'new' ? null : beanForm}
                    onClose={() => setBeanForm(null)}
                    onAdded={green.showAdded}
                />
            )}
            {blendForm && (
                <AddBlendModal
                    editing={blendForm === 'new' ? null : blendForm}
                    onClose={() => setBlendForm(null)}
                    onSaved={blends.select}
                />
            )}
            <BlendRoastedModal open={blendRoastedOpen} onClose={() => setBlendRoastedOpen(false)} />

            <PageHeader
                title={t('beans.title')}
                subtitle={subtitle()}
                actions={headerAction()}
                className="mb-3 shrink-0"
            />

            {/* One scope, so picking an item for stock entry moves on to the amount in its panel. */}
            <div data-advance className="contents">
                <InventoryTabBar
                    active={activeTab}
                    onChange={setActiveTab}
                    tools={
                        <>
                            {searchable && (
                                <SearchField
                                    value={list.search}
                                    onChange={(event) => list.setSearch(event.target.value)}
                                    placeholder={t('beanList.searchPlaceholder')}
                                    className="h-8 w-28 rounded-lg border-transparent bg-transparent px-2.5 shadow-none focus-within:w-55 focus-within:border-transparent focus-within:bg-surface hover:bg-surface has-[input:not(:placeholder-shown)]:w-55"
                                />
                            )}
                            {stockPicker}
                            <RowActionMenu label={t('common.more')} actions={listActions[activeTab] ?? []} />
                        </>
                    }
                />

                {activeTab === 'green' &&
                    (greenIsEmpty ? (
                        <EmptyState
                            framed={false}
                            icon={<Coffee size={20} strokeWidth={1.5} />}
                            message={
                                <>
                                    {t('beans.empty.title')}
                                    <br />
                                    {t('beans.empty.description')}
                                </>
                            }
                            action={
                                <SurfaceButton
                                    onClick={() => setBeanForm('new')}
                                    icon={<Plus size={14} strokeWidth={2} />}
                                    className="px-4 py-2"
                                >
                                    {t('beans.addBean')}
                                </SurfaceButton>
                            }
                        />
                    ) : (
                        <InspectorLayout
                            onClose={() => green.select(null)}
                            panel={
                                selected && (
                                    <BeanDetail
                                        key={selected.bean.id}
                                        row={selected}
                                        summary={green.assets.stockSummaries[selected.bean.id]}
                                        usedGrams={green.usage?.[selected.bean.id] ?? 0}
                                        hidden={green.hidden.has(selected.bean.id)}
                                        onToggleHidden={() => green.toggleHidden(selected.bean)}
                                        onEdit={() => setBeanForm(selected.bean)}
                                        onStartRoast={() => startRoast(selected.bean)}
                                        onDelete={green.remove}
                                        onRestore={green.restore}
                                        onClose={() => green.select(null)}
                                    />
                                )
                            }
                        >
                            <BeanList
                                rows={green.rows}
                                hidden={green.hidden}
                                isLoading={green.isLoading}
                                emptyText={green.search.trim() ? t('beanList.noResults') : t('beanList.allHidden')}
                                selectedId={selected?.bean.id ?? null}
                                compact={selected != null}
                                onSelect={green.select}
                                onSaveCost={green.saveCost}
                            />
                        </InspectorLayout>
                    ))}

                {activeTab === 'blend' && (
                    <BlendList
                        state={blends}
                        hasBeans={green.hasActive}
                        onAddOpen={addBlend}
                        onNeedBeans={addBlend}
                        onEditOpen={setBlendForm}
                    />
                )}

                {activeTab === 'roasted' &&
                    (canRoasted ? (
                        <RoastedInventoryTab state={roasted} />
                    ) : (
                        <div className="mt-5">
                            <InventoryLocked tab="roasted" onUpgrade={onUpgrade} />
                        </div>
                    ))}

                {activeTab === 'products' &&
                    (canProducts ? (
                        <ProductsTable state={products} form={productForm} onFormChange={setProductForm} />
                    ) : (
                        <div className="mt-5">
                            <InventoryLocked tab="products" onUpgrade={onUpgrade} />
                        </div>
                    ))}
            </div>
        </PageLayout>
    );
};
