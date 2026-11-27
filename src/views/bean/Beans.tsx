import { activeBeans } from '@entities/bean/lib';
import { useBeans, useDeleteBean, useUpdateBean } from '@entities/bean/queries';
import { recomputeInventoryAlerts } from '@entities/bean-stock-event';
import type { BlendWithComponents } from '@entities/blend';
import { useActiveWorkspace } from '@entities/organization';
import type { Product } from '@entities/product';
import { prefetchProductStock } from '@entities/product-stock-event';
import { prefetchRoastedStock } from '@entities/roasted-stock-event';
import { useRoastingStore } from '@features/active-roast';
import { BlendRoastedModal } from '@features/blend-roasted';
import { FEATURE, useFeature } from '@shared/lib/features';
import { useAuthStore } from '@shared/store/auth';
import { useCatalogVisibility } from '@shared/store/catalog-visibility';
import { useToastStore } from '@shared/store/toast';
import type { Bean } from '@shared/types/database.types';
import type { View } from '@shared/types/view';
import { CatalogVisibilityFilter } from '@shared/ui/CatalogVisibilityControls';
import { chipCls } from '@shared/ui/form-styles';
import { MasterDetailLayout } from '@shared/ui/MasterDetailLayout';
import { PageHeader } from '@shared/ui/PageHeader';
import { PageLayout } from '@shared/ui/PageLayout';
import { PillButton } from '@shared/ui/PillButton';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { useQueryClient } from '@tanstack/react-query';
import { AddBeanModal } from '@widgets/add-bean-modal/ui/AddBeanModal';
import { AddBlendModal } from '@widgets/add-blend-modal';
import { BeanDetail } from '@widgets/bean-detail/ui/BeanDetail';
import { BeanList } from '@widgets/bean-list/ui/BeanList';
import { BlendList } from '@widgets/blend-list/ui/BlendList';
import { currencySymbol, formatAmount } from '@widgets/cost-calculator/lib/format';
import { ProductsTable } from '@widgets/products-table';
import { Archive, Plus } from 'lucide-react';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useGreenInventoryAssets } from './model/useGreenInventoryAssets';
import { InventoryLocked } from './ui/InventoryLocked';
import { type InventoryTab, InventoryTabBar } from './ui/InventoryTabBar';
import { RoastedInventoryTab } from './ui/RoastedInventoryTab';

type BeansProps = {
    onNavigate?: (view: View) => void;
    onUpgrade?: () => void;
};

export const Beans = ({ onNavigate, onUpgrade }: BeansProps) => {
    const { t, i18n } = useTranslation();
    const qc = useQueryClient();
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const { data: beans = [], isLoading } = useBeans(userId);
    const authUserId = useAuthStore((state) => state.user?.id ?? '');
    const { hidden, setHidden } = useCatalogVisibility(authUserId, userId, 'beans');
    const [showHidden, setShowHidden] = useState(false);
    const [showArchived, setShowArchived] = useState(false);
    const unarchivedBeans = activeBeans(beans);
    const archivedCount = beans.length - unarchivedBeans.length;
    // Restoring the last archived bean drops back to the active list instead of an empty view.
    const viewingArchived = showArchived && archivedCount > 0;
    const visibleBeans = viewingArchived
        ? beans.filter((bean) => bean.archived_at != null)
        : unarchivedBeans.filter((bean) => showHidden || !hidden.has(bean.id));
    const {
        summary: assetSummary,
        stockSummaries,
        isLoading: assetsLoading,
        isError: assetsError,
    } = useGreenInventoryAssets(userId, beans);
    const { mutate: deleteBean } = useDeleteBean(userId);
    const { mutate: updateBean } = useUpdateBean(userId);
    const canRoasted = useFeature(FEATURE.roastedInventory);
    const canProducts = useFeature(FEATURE.productStock);

    // Warm inventory caches so tab switches are cache hits.
    useEffect(() => {
        if (!userId) return;
        if (canRoasted) void prefetchRoastedStock(qc, userId);
        if (canProducts) void prefetchProductStock(qc, userId);
    }, [userId, canRoasted, canProducts, qc]);

    const [activeTab, setActiveTab] = useState<InventoryTab>('green');
    const [blendModalOpen, setBlendModalOpen] = useState(false);
    const [blendForm, setBlendForm] = useState<BlendWithComponents | 'new' | null>(null);
    const [productForm, setProductForm] = useState<Product | 'new' | null>(null);

    const [tab, setTab] = useState<'single' | 'blend'>('single');
    const [search, setSearch] = useState('');
    const [selectedId, setSelectedId] = useState<string | null>(null);
    const [modalConfig, setModalConfig] = useState<{
        tab: 'new' | 'restock' | 'edit';
        beanId: string | null;
        initialData?: Bean | null;
    } | null>(null);

    const openModal = (
        nextTab: 'new' | 'restock' | 'edit',
        beanId: string | null = null,
        initialData: Bean | null = null,
    ) => {
        setModalConfig({ tab: nextTab, beanId, initialData });
    };

    const openBeanFirst = () => {
        setTab('single');
        openModal('new');
    };

    const openBlendAdd = () => {
        if (unarchivedBeans.length === 0) {
            openBeanFirst();
            return;
        }
        setBlendForm('new');
    };

    const openProductAdd = () => {
        setProductForm('new');
    };

    const selected = visibleBeans.find((b) => b.id === selectedId) ?? visibleBeans[0] ?? null;

    const emptyState = (
        <div className="bg-main-bg rounded-2xl border border-border px-4 py-20 flex flex-col items-center justify-center gap-5 select-none">
            <div className="text-[13px] text-muted text-center leading-relaxed">
                {t('beans.empty.title')}
                <br />
                {t('beans.empty.description')}
            </div>
            <SurfaceButton
                onClick={() => openModal('new')}
                icon={<Plus size={14} strokeWidth={2} />}
                className="px-4 py-2"
            >
                {t('beans.addBean')}
            </SurfaceButton>
        </div>
    );

    const leftPanel = (
        <div className="flex flex-col gap-2">
            <BeanList
                filter={
                    <div className="flex items-start gap-2">
                        {!viewingArchived && <CatalogVisibilityFilter checked={showHidden} onChange={setShowHidden} />}
                        {archivedCount > 0 && (
                            <button
                                type="button"
                                aria-pressed={viewingArchived}
                                onClick={() => setShowArchived((v) => !v)}
                                className={`${chipCls(viewingArchived)} ms-auto mb-3 inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap`}
                            >
                                <Archive size={13} strokeWidth={1.75} />
                                {t('catalog.showArchived', { n: archivedCount })}
                            </button>
                        )}
                    </div>
                }
                beans={visibleBeans}
                hidden={hidden}
                onToggleHidden={(id) => setHidden(id, !hidden.has(id))}
                isLoading={isLoading}
                selectedId={selected?.id ?? null}
                onSelect={setSelectedId}
                search={search}
                onSearchChange={setSearch}
                stockSummaries={stockSummaries}
                assetByBeanId={assetSummary.byBeanId}
                assetsReady={!assetsLoading}
            />
        </div>
    );

    const detailPanel = (
        <BeanDetail
            bean={selected}
            hasAny={beans.length > 0}
            isLoading={isLoading}
            assetLine={selected ? (assetSummary.byBeanId[selected.id] ?? null) : null}
            onEdit={(bean) => openModal('edit', bean.id, bean)}
            onRestock={(id) => openModal('restock', id)}
            onStartRoast={() => {
                useRoastingStore.getState().completeBatch();
                if (selected?.id) {
                    useRoastingStore.getState().setPendingBean(selected.id, selected.name);
                }
                onNavigate?.('roast');
            }}
            onDelete={(id) => {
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
                });
            }}
            onRestore={(id) => {
                // Leaving the archive with its last bean, so the next removal does not reopen it.
                if (archivedCount === 1) setShowArchived(false);
                updateBean({ id, archived_at: null }, { onSuccess: () => recomputeInventoryAlerts(qc, userId) });
            }}
        />
    );

    const greenBody = (
        <>
            <div className="mb-4 flex items-end justify-between gap-3 border-b border-(--color-border) dark:border-border">
                <div className="flex min-w-0">
                    <button
                        type="button"
                        className={`px-4 py-2 text-sm font-medium cursor-pointer ${tab === 'single' ? 'border-b-2 border-(--color-primary) text-(--color-primary)' : 'border-b-2 border-transparent text-(--color-muted)'}`}
                        onClick={() => setTab('single')}
                    >
                        {t('beans.tab.single')}
                    </button>
                    <button
                        type="button"
                        className={`px-4 py-2 text-sm font-medium cursor-pointer ${tab === 'blend' ? 'border-b-2 border-(--color-primary) text-(--color-primary)' : 'border-b-2 border-transparent text-(--color-muted)'}`}
                        onClick={() => setTab('blend')}
                    >
                        {t('beans.tab.blend')}
                    </button>
                </div>
                {tab === 'single' && beans.length > 0 && (
                    <div className="shrink-0 pb-2 text-right">
                        <div className="font-mono text-[13px] font-medium tracking-[0.14px] text-primary">
                            {assetsError
                                ? t('inventoryAsset.error')
                                : assetsLoading
                                  ? '—'
                                  : `${currencySymbol(i18n.language)}${formatAmount(assetSummary.totalAssetValue, i18n.language)}`}
                        </div>
                        {!assetsLoading && !assetsError && assetSummary.unevaluatedCount > 0 && (
                            <div className="text-[11px] tracking-[0.14px] text-muted">
                                {t('inventoryAsset.missingCostCount', {
                                    count: assetSummary.unevaluatedCount,
                                })}
                            </div>
                        )}
                    </div>
                )}
            </div>

            {tab === 'single' &&
                (!isLoading && beans.length === 0 ? (
                    emptyState
                ) : (
                    <MasterDetailLayout left={leftPanel} detail={detailPanel} />
                ))}

            {tab === 'blend' && (
                <>
                    <BlendList
                        hasBeans={unarchivedBeans.length > 0}
                        onAddOpen={openBlendAdd}
                        onNeedBeans={openBeanFirst}
                        onEditOpen={setBlendForm}
                    />
                    <AddBlendModal
                        key={blendForm && blendForm !== 'new' ? blendForm.id : 'new'}
                        open={blendForm !== null}
                        onClose={() => setBlendForm(null)}
                        editing={blendForm === 'new' ? null : blendForm}
                    />
                </>
            )}
        </>
    );

    const headerActions = (() => {
        if (activeTab === 'green') {
            return (
                <PillButton
                    data-testid="beans-add-lot"
                    onClick={() => (tab === 'blend' ? openBlendAdd() : openModal('new'))}
                >
                    <Plus size={15} strokeWidth={2.5} />
                    {tab === 'blend' ? t('beans.blend.addBlend') : t('beans.addBeanLot')}
                </PillButton>
            );
        }
        if (activeTab === 'roasted' && canRoasted) {
            return (
                <PillButton onClick={() => setBlendModalOpen(true)}>{t('inventory.roasted.blendAction')}</PillButton>
            );
        }
        if (activeTab === 'products' && canProducts) {
            return (
                <PillButton onClick={openProductAdd}>
                    <Plus size={15} strokeWidth={2.5} />
                    {t('orders.product.newTitle')}
                </PillButton>
            );
        }
        return undefined;
    })();

    return (
        <PageLayout>
            {modalConfig && (
                <AddBeanModal
                    open
                    onClose={() => setModalConfig(null)}
                    userId={userId}
                    existingBeans={beans}
                    initialTab={modalConfig.tab}
                    initialBeanId={modalConfig.beanId}
                    initialData={modalConfig.initialData}
                    onSuccess={(bean) => {
                        if (bean) setSelectedId(bean.id);
                    }}
                />
            )}

            <PageHeader title={t('beans.title')} actions={headerActions} />

            <InventoryTabBar active={activeTab} onChange={setActiveTab} />

            {activeTab === 'green' && greenBody}

            {activeTab === 'roasted' &&
                (canRoasted ? <RoastedInventoryTab /> : <InventoryLocked tab="roasted" onUpgrade={onUpgrade} />)}

            {activeTab === 'products' &&
                (canProducts ? (
                    <ProductsTable form={productForm} onFormChange={setProductForm} />
                ) : (
                    <InventoryLocked tab="products" onUpgrade={onUpgrade} />
                ))}

            <BlendRoastedModal open={blendModalOpen} onClose={() => setBlendModalOpen(false)} />
        </PageLayout>
    );
};
