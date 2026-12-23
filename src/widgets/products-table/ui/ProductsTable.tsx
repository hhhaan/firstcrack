import { useActiveWorkspace } from '@entities/organization';
import { type Product, useDeleteProduct, useUpdateProduct } from '@entities/product';
import { MapChannelProductModal } from '@features/map-channel-product';
import { usePackageProduct } from '@features/package-product';
import { cn } from '@shared/lib/cn';
import { useToastStore } from '@shared/store/toast';
import { Button } from '@shared/ui/Button';
import { confirmDialog } from '@shared/ui/confirm-dialog/confirmDialog';
import { DenseList } from '@shared/ui/DenseList';
import { EmptyState } from '@shared/ui/EmptyState';
import { InspectorLayout } from '@shared/ui/Inspector';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { denseHeadCls, denseRowCls } from '@shared/ui/table-styles';
import { AddProductModal } from '@widgets/add-product-modal';
import { AlertTriangle, Package, Plus, RotateCw } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ProductList } from '../model/useProductList';
import { ProductDetail } from './ProductDetail';

type Props = {
    state: ProductList;
    form: Product | 'new' | null;
    onFormChange: (form: Product | 'new' | null) => void;
};

export const ProductsTable = ({ state, form, onFormChange }: Props) => {
    const { t } = useTranslation();
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const { rows, selected, select, isLoading, stockOf, sourceOf, viewingArchived } = state;
    const deleteProduct = useDeleteProduct(userId);
    const updateProduct = useUpdateProduct(userId);
    // Held here, not in the panel: its retry id must outlive switching rows, or a retry books twice.
    const { packageProduct, isPending } = usePackageProduct();

    const [shortage, setShortage] = useState<{ productId: string; text: string } | null>(null);
    const [mapProduct, setMapProduct] = useState<Product | null>(null);

    const remove = async (p: Product) => {
        const units = stockOf(p.id);
        const lines = [t('orders.product.deleteConfirm')];
        if (units != null && units !== 0) lines.push(t('orders.product.deleteStockWarning', { n: units }));
        if (!(await confirmDialog({ message: lines.join('\n\n'), tone: 'danger', confirmLabel: t('common.delete') })))
            return;
        let result: 'archived' | 'deleted';
        try {
            result = await deleteProduct.mutateAsync(p.id);
        } catch {
            return; // the mutation cache already showed the error toast
        }
        select(null);
        useToastStore
            .getState()
            .show(t(result === 'archived' ? 'orders.product.archived' : 'orders.product.deleted'), 'success');
    };

    const inbound = async (productId: string, units: number) => {
        try {
            const { shortageGrams } = await packageProduct({ productId, units });
            setShortage(
                shortageGrams != null
                    ? {
                          productId,
                          text: t('inventory.products.shortageWarning', { kg: (shortageGrams / 1000).toFixed(2) }),
                      }
                    : null,
            );
            return true;
        } catch {
            return false; // the mutation cache already showed the error toast
        }
    };

    const modals = (
        <>
            <MapChannelProductModal product={mapProduct} onClose={() => setMapProduct(null)} />
            <AddProductModal
                open={form !== null}
                onClose={() => onFormChange(null)}
                editing={form === 'new' ? null : form}
            />
        </>
    );

    if (!isLoading && !state.hasActive && !viewingArchived) {
        return (
            <>
                <EmptyState
                    framed={false}
                    icon={<Package size={20} strokeWidth={1.5} />}
                    message={t('inventory.products.empty')}
                    action={
                        <SurfaceButton
                            onClick={() => onFormChange('new')}
                            icon={<Plus size={14} strokeWidth={2} />}
                            className="px-4 py-2"
                        >
                            {t('orders.product.newTitle')}
                        </SurfaceButton>
                    }
                />
                {modals}
            </>
        );
    }

    const columns = selected
        ? 'grid-cols-[minmax(0,1fr)_72px_88px]'
        : 'grid-cols-[minmax(0,1fr)_minmax(0,180px)_110px_72px_88px] @max-2xl:grid-cols-[minmax(0,1fr)_72px_88px]';
    const wideCls = '@max-2xl:hidden';

    return (
        <>
            {state.stockFailed && (
                <div
                    role="alert"
                    className="mt-2 flex items-center gap-2 rounded-md bg-warning-bg px-3 py-2 text-[12px] font-medium text-warning"
                >
                    <AlertTriangle size={13} strokeWidth={1.75} className="shrink-0" />
                    <span className="flex-1">{t('inventory.stockLoad.error')}</span>
                    <Button variant="outline" size="sm" disabled={state.retrying} onClick={state.retry}>
                        <RotateCw size={13} strokeWidth={1.75} />
                        {t('inventory.stockLoad.retry')}
                    </Button>
                </div>
            )}

            <InspectorLayout
                onClose={() => select(null)}
                panel={
                    selected && (
                        <ProductDetail
                            key={selected.id}
                            userId={userId}
                            product={selected}
                            units={stockOf(selected.id)}
                            source={sourceOf(selected)}
                            packaging={isPending}
                            onPackage={(units) => inbound(selected.id, units)}
                            shortage={shortage?.productId === selected.id ? shortage.text : null}
                            onEdit={() => onFormChange(selected)}
                            onMapChannel={() => setMapProduct(selected)}
                            onDelete={() => void remove(selected)}
                            onRestore={() => {
                                state.leaveArchiveIfLast();
                                updateProduct.mutate({ id: selected.id, patch: { is_active: true } });
                                select(null);
                            }}
                            restoring={updateProduct.isPending}
                            onClose={() => select(null)}
                        />
                    )
                }
            >
                <DenseList
                    label={t('inventory.tabs.products')}
                    ids={rows.map((p) => p.id)}
                    selectedId={selected?.id ?? null}
                    onSelect={select}
                    head={
                        <div className={cn(denseHeadCls, columns)}>
                            <div>{t('inventory.products.col.name')}</div>
                            {!selected && <div className={wideCls}>{t('inventory.products.col.source')}</div>}
                            {!selected && <div className={wideCls}>{t('inventory.products.col.sku')}</div>}
                            <div className="text-right">{t('inventory.products.col.weight')}</div>
                            <div className="text-right">{t('inventory.products.col.stock')}</div>
                        </div>
                    }
                >
                    {isLoading ? (
                        <div className="py-12 text-center text-[13px] text-muted">{t('beans.loading')}</div>
                    ) : rows.length === 0 ? (
                        <div className="px-5 py-10 text-center text-[13px] text-muted">
                            {t('inventory.products.noMatch')}
                        </div>
                    ) : (
                        rows.map((p) => {
                            const units = stockOf(p.id);
                            return (
                                <div
                                    key={p.id}
                                    data-row-id={p.id}
                                    data-selected={selected?.id === p.id}
                                    onClick={() => select(selected?.id === p.id ? null : p.id)}
                                    className={cn(denseRowCls, columns)}
                                >
                                    <div className="truncate font-medium" title={p.name}>
                                        {p.name}
                                    </div>
                                    {!selected && (
                                        <div className={cn('truncate text-muted', wideCls)}>{sourceOf(p) || '—'}</div>
                                    )}
                                    {!selected && (
                                        <div className={cn('truncate text-muted', wideCls)}>{p.sku ?? '—'}</div>
                                    )}
                                    <div className="text-right text-muted">{p.net_weight_grams} g</div>
                                    <div className={cn('text-right', units != null && units <= 0 && 'text-danger')}>
                                        {units == null ? '—' : `${units} ${t('inventory.products.unitSuffix')}`}
                                    </div>
                                </div>
                            );
                        })
                    )}
                </DenseList>
            </InspectorLayout>
            {modals}
        </>
    );
};
