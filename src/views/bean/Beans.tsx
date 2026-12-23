import type { BlendWithComponents } from '@entities/blend';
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
import { FormSelect } from '@shared/ui/FormSelect';
import { InspectorLayout } from '@shared/ui/Inspector';
import { PageHeader } from '@shared/ui/PageHeader';
import { PageLayout } from '@shared/ui/PageLayout';
import { PillButton } from '@shared/ui/PillButton';
import { type RowAction, RowActionMenu } from '@shared/ui/RowActionMenu';
import { SearchField } from '@shared/ui/SearchField';
import { useQueryClient } from '@tanstack/react-query';
import { AddBeanModal } from '@widgets/add-bean-modal/ui/AddBeanModal';
import { BeanFirstEntry } from '@widgets/add-bean-modal/ui/BeanFirstEntry';
import { AddBlendModal } from '@widgets/add-blend-modal';
import { BeanDetail } from '@widgets/bean-detail/ui/BeanDetail';
import { BeanList } from '@widgets/bean-list/ui/BeanList';
import { BlendList, useBlendListState } from '@widgets/blend-list';
import { ProductsTable, useProductList } from '@widgets/products-table';
import { Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useGreenInventory } from './model/useGreenInventory';
import { useRoastedInventory } from './model/useRoastedInventory';
import { GreenSummary } from './ui/GreenSummary';
import { InventoryLocked } from './ui/InventoryLocked';
import { type InventoryTab, InventoryTabBar } from './ui/InventoryTabBar';
import { RoastedInventoryTab } from './ui/RoastedInventoryTab';
import { stockItemOptions, stockItems } from './ui/stockItemOptions';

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

    const list = { green, blend: blends, roasted, products }[activeTab];
    const showTab = (tab: InventoryTab) => {
        list.entry.close();
        setActiveTab(tab);
    };

    const addFirstBean = () => {
        showTab('green');
        // An empty green tab is the form already.
        if (!green.entry.shown) setBeanForm('new');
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
                // A blend is made of beans, so without any the first step is a bean.
                return addButton(t('beans.blend.addBlend'), () =>
                    green.hasActive ? setBlendForm('new') : addFirstBean(),
                );
            case 'roasted':
                return canRoasted && addButton(t('inventory.roasted.blendAction'), () => setBlendRoastedOpen(true));
            case 'products':
                return canProducts && addButton(t('orders.product.newTitle'), () => setProductForm('new'));
        }
    };

    const locked = (activeTab === 'roasted' && !canRoasted) || (activeTab === 'products' && !canProducts);
    const summary = (text: string) => <span className="text-[13px] tabular-nums">{text}</span>;
    const subtitle = () => {
        if (list.entry.shown) return undefined;
        switch (activeTab) {
            case 'green':
                return !green.isLoading ? <GreenSummary green={green} /> : undefined;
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

    const searchable = !locked && !list.isLoading && !list.entry.shown && (activeTab !== 'roasted' || roasted.hasStock);

    // Opening stock entry: any bean or blend, including ones with no ledger rows yet.
    const stockOptions = stockItemOptions(t, stockItems(roasted));
    const stockPicker = activeTab === 'roasted' && canRoasted && !roasted.entry.shown && stockOptions.length > 0 && (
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
            {stockOptions}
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
                actions={!list.isLoading && !list.entry.shown && headerAction()}
                className="mb-3 shrink-0"
            />

            {/* One scope, so picking an item for stock entry moves on to the amount in its panel. */}
            <div data-advance className="contents">
                <InventoryTabBar
                    active={activeTab}
                    onChange={showTab}
                    tools={
                        <>
                            {searchable && (
                                <SearchField
                                    value={list.search}
                                    onChange={(event) => list.setSearch(event.target.value)}
                                    placeholder={t('beanList.searchPlaceholder')}
                                    className="h-8 w-28 rounded-lg border-transparent bg-transparent px-2.5 shadow-none focus-within:w-55 focus-within:border-transparent focus-within:ring-0 focus-within:bg-surface hover:bg-surface has-[input:not(:placeholder-shown)]:w-55"
                                />
                            )}
                            {stockPicker}
                            <RowActionMenu label={t('common.more')} actions={listActions[activeTab] ?? []} />
                        </>
                    }
                />

                {activeTab === 'green' &&
                    (green.entry.shown ? (
                        <BeanFirstEntry userId={userId} entry={green.entry} onDone={green.showAdded} />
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
                        hasBeans={green.isLoading || green.hasActive}
                        onNeedBeans={addFirstBean}
                        onEditOpen={setBlendForm}
                    />
                )}

                {activeTab === 'roasted' &&
                    (canRoasted ? (
                        <RoastedInventoryTab state={roasted} onNeedBeans={addFirstBean} />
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
