import { useBeans } from '@entities/bean/queries';
import { useBlends } from '@entities/blend';
import { useActiveWorkspace } from '@entities/organization';
import { type Product, useDeleteProduct, useProducts, useUpdateProduct } from '@entities/product';
import { useProductStock, useProductStockEvents } from '@entities/product-stock-event';
import { AdjustStockModal } from '@features/adjust-stock';
import { MapChannelProductModal } from '@features/map-channel-product';
import { usePackageProduct } from '@features/package-product';
import { cn } from '@shared/lib/cn';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { useToastStore } from '@shared/store/toast';
import { Badge } from '@shared/ui/Badge';
import { Button } from '@shared/ui/Button';
import { Card } from '@shared/ui/Card';
import { Chip } from '@shared/ui/Chip';
import { confirmDialog } from '@shared/ui/confirm-dialog/confirmDialog';
import { EmptyState } from '@shared/ui/EmptyState';
import { inputSmCls } from '@shared/ui/form-styles';
import { RowActionMenu } from '@shared/ui/RowActionMenu';
import { SearchField } from '@shared/ui/SearchField';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { TableSkeleton } from '@shared/ui/TableSkeleton';
import { tableHeadCellCls, tableRowCls, tableWrapCls } from '@shared/ui/table-styles';
import { AddProductModal } from '@widgets/add-product-modal';
import {
    AlertTriangle,
    Archive,
    ArchiveRestore,
    Link2,
    Package,
    Pencil,
    Plus,
    RotateCw,
    SlidersHorizontal,
    Trash2,
} from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

const skeletonCols = [
    { width: '24%', bar: '70%' },
    { width: '12%', bar: '55%' },
    { width: '16%', bar: '60%' },
    { width: '10%', bar: '45%' },
    { width: '12%', bar: 36, height: 18, borderRadius: '9999px' },
    { width: '26%', bar: '90%' },
];

type Props = {
    form: Product | 'new' | null;
    onFormChange: (form: Product | 'new' | null) => void;
};

export const ProductsTable = ({ form, onFormChange }: Props) => {
    const { t } = useTranslation();
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const productsQuery = useProducts(userId);
    const { data: products = EMPTY_ARRAY, isLoading } = productsQuery;
    // A failed first read must not look like "no products yet" with a create button.
    const listFailed = productsQuery.isError && !productsQuery.data;
    const stockQuery = useProductStock(userId);
    // A failed read must not look like zero stock: show "—" and a retry until the balance loads.
    const stockFailed = stockQuery.isError && !stockQuery.data;
    const stockOf = (productId: string): number | undefined =>
        stockFailed ? undefined : (stockQuery.data?.[productId] ?? 0);
    const { data: beans = EMPTY_ARRAY } = useBeans(userId);
    const { data: blends = EMPTY_ARRAY } = useBlends(userId);
    const deleteProduct = useDeleteProduct(userId);
    const updateProduct = useUpdateProduct(userId);
    const { packageProduct, isPending } = usePackageProduct();

    const [search, setSearch] = useState('');
    const [warning, setWarning] = useState<string | null>(null);
    const [unitsDraft, setUnitsDraft] = useState<Record<string, string>>({});
    const [adjustProduct, setAdjustProduct] = useState<Product | null>(null);
    const [mapProduct, setMapProduct] = useState<Product | null>(null);
    const [expandedId, setExpandedId] = useState<string | null>(null);
    const [showArchived, setShowArchived] = useState(false);
    const archivedCount = products.filter((p) => !p.is_active).length;
    // Restoring the last archived product drops back to the active list instead of an empty view.
    const viewingArchived = showArchived && archivedCount > 0;

    const openNew = () => {
        onFormChange('new');
    };

    const openEdit = (p: Product) => {
        onFormChange(p);
    };

    const resolveSource = (p: Product) => {
        if (p.bean_id) return beans.find((b) => b.id === p.bean_id)?.name ?? '—';
        if (p.blend_id) return blends.find((b) => b.id === p.blend_id)?.name ?? '—';
        return t('inventory.products.sourceNone');
    };

    const visibleProducts = useMemo(() => {
        const q = search.trim().toLowerCase();
        return products
            .filter((p) => p.is_active !== viewingArchived)
            .filter((p) => {
                if (!q) return true;
                const source = p.bean_id
                    ? (beans.find((b) => b.id === p.bean_id)?.name ?? '')
                    : p.blend_id
                      ? (blends.find((b) => b.id === p.blend_id)?.name ?? '')
                      : '';
                return (
                    p.name.toLowerCase().includes(q) ||
                    (p.sku ?? '').toLowerCase().includes(q) ||
                    source.toLowerCase().includes(q)
                );
            });
    }, [products, search, beans, blends, viewingArchived]);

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
        useToastStore
            .getState()
            .show(t(result === 'archived' ? 'orders.product.archived' : 'orders.product.deleted'), 'success');
    };

    const inbound = async (productId: string) => {
        const units = Number(unitsDraft[productId]);
        if (!Number.isInteger(units) || units <= 0) return;
        const { shortageGrams } = await packageProduct({ productId, units });
        setWarning(
            shortageGrams != null
                ? t('inventory.products.shortageWarning', { kg: (shortageGrams / 1000).toFixed(2) })
                : null,
        );
        setUnitsDraft((d) => ({ ...d, [productId]: '' }));
    };

    const hasActive = products.some((p) => p.is_active);

    return (
        <div className="space-y-3">
            {stockFailed && (
                <div
                    role="alert"
                    className="flex items-center gap-2 rounded-md bg-warning-bg px-3 py-2 text-[12px] font-medium text-warning"
                >
                    <AlertTriangle size={13} strokeWidth={1.75} className="shrink-0" />
                    <span className="flex-1">{t('inventory.stockLoad.error')}</span>
                    <Button
                        variant="outline"
                        size="sm"
                        disabled={stockQuery.isFetching}
                        onClick={() => void stockQuery.refetch()}
                    >
                        <RotateCw size={13} strokeWidth={1.75} />
                        {t('inventory.stockLoad.retry')}
                    </Button>
                </div>
            )}

            {warning && (
                <div className="rounded-md bg-warning-bg px-3 py-2 text-[12px] font-medium text-warning">{warning}</div>
            )}

            <div className="flex items-center gap-2">
                <SearchField
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    placeholder={t('inventory.products.searchPlaceholder')}
                    className="max-w-xs flex-1"
                />
                {archivedCount > 0 ? (
                    <Chip onClick={() => setShowArchived((v) => !v)} selected={viewingArchived}>
                        <Archive size={13} strokeWidth={1.75} />
                        {t('orders.product.showArchived', { n: archivedCount })}
                    </Chip>
                ) : null}
            </div>

            {isLoading ? (
                <TableSkeleton cols={skeletonCols} rows={5} minWidth="640px" />
            ) : listFailed ? (
                <Card role="alert" padding="lg" className="text-center text-sm text-muted">
                    {t('dashboard.inventoryLoadFailed')}
                </Card>
            ) : !hasActive && !viewingArchived ? (
                <EmptyState
                    icon={<Package size={20} strokeWidth={1.5} />}
                    message={t('inventory.products.empty')}
                    action={
                        <SurfaceButton
                            onClick={openNew}
                            icon={<Plus size={14} strokeWidth={2} />}
                            className="px-4 py-2"
                        >
                            {t('orders.product.newTitle')}
                        </SurfaceButton>
                    }
                />
            ) : visibleProducts.length === 0 ? (
                <div className="py-16 text-center text-sm text-muted">{t('inventory.products.noMatch')}</div>
            ) : (
                <div className={tableWrapCls}>
                    <table className="w-full min-w-[640px] border-collapse text-left">
                        <thead>
                            <tr className="border-b border-divider">
                                {(['name', 'sku', 'source', 'weight', 'stock'] as const).map((c) => (
                                    <th key={c} className={cn(tableHeadCellCls, 'h-10')}>
                                        {t(`inventory.products.col.${c}`)}
                                    </th>
                                ))}
                                <th className={cn(tableHeadCellCls, 'h-10')} />
                            </tr>
                        </thead>
                        <tbody>
                            {visibleProducts.map((p) => {
                                const units = stockOf(p.id);
                                const low = units != null && units <= 0;
                                const expanded = expandedId === p.id;
                                return (
                                    <Fragment key={p.id}>
                                        <tr className={tableRowCls}>
                                            <td className="px-4 py-2 text-sm font-medium tracking-[0.14px] text-primary">
                                                <button
                                                    type="button"
                                                    className="text-left hover:underline"
                                                    onClick={() => setExpandedId((id) => (id === p.id ? null : p.id))}
                                                >
                                                    {p.name}
                                                </button>
                                            </td>
                                            <td className="px-4 py-2 font-mono text-[12px] text-muted">
                                                {p.sku ?? '—'}
                                            </td>
                                            <td className="px-4 py-2 text-[12px] tracking-[0.14px] text-secondary">
                                                {resolveSource(p)}
                                            </td>
                                            <td className="px-4 py-2 font-mono text-sm text-secondary">
                                                {p.net_weight_grams} g
                                            </td>
                                            <td className="px-4 py-2">
                                                {units == null ? (
                                                    <span className="font-mono text-sm text-muted">—</span>
                                                ) : (
                                                    <Badge tone={low ? 'bad' : 'good'} size="sm">
                                                        {units} {t('inventory.products.unitSuffix')}
                                                    </Badge>
                                                )}
                                            </td>
                                            <td className="whitespace-nowrap px-4 py-2">
                                                <div className="flex items-center justify-end gap-1.5">
                                                    {viewingArchived ? (
                                                        <Button
                                                            variant="secondary"
                                                            size="sm"
                                                            disabled={updateProduct.isPending}
                                                            onClick={() => {
                                                                if (archivedCount === 1) setShowArchived(false);
                                                                updateProduct.mutate({
                                                                    id: p.id,
                                                                    patch: { is_active: true },
                                                                });
                                                            }}
                                                        >
                                                            <ArchiveRestore size={13} strokeWidth={1.75} />
                                                            {t('orders.product.restore')}
                                                        </Button>
                                                    ) : (
                                                        <>
                                                            <input
                                                                type="number"
                                                                min={1}
                                                                value={unitsDraft[p.id] ?? ''}
                                                                onChange={(e) =>
                                                                    setUnitsDraft((d) => ({
                                                                        ...d,
                                                                        [p.id]: e.target.value,
                                                                    }))
                                                                }
                                                                placeholder="+"
                                                                className={cn(inputSmCls, 'w-14 text-right font-mono')}
                                                            />
                                                            <Button
                                                                disabled={isPending}
                                                                onClick={() => void inbound(p.id)}
                                                                variant="secondary"
                                                                size="sm"
                                                            >
                                                                <Package size={13} strokeWidth={1.75} />
                                                                {t('inventory.products.inbound')}
                                                            </Button>
                                                            <div className="w-7 shrink-0">
                                                                <RowActionMenu
                                                                    label={t('orders.order.moreActions')}
                                                                    actions={[
                                                                        {
                                                                            label: t('inventory.products.adjust'),
                                                                            icon: (
                                                                                <SlidersHorizontal
                                                                                    size={13}
                                                                                    strokeWidth={1.75}
                                                                                />
                                                                            ),
                                                                            onSelect: () => setAdjustProduct(p),
                                                                        },
                                                                        {
                                                                            label: t('orders.mapping.channelButton'),
                                                                            icon: (
                                                                                <Link2 size={13} strokeWidth={1.75} />
                                                                            ),
                                                                            onSelect: () => setMapProduct(p),
                                                                        },
                                                                        {
                                                                            label: t('common.edit'),
                                                                            icon: (
                                                                                <Pencil size={13} strokeWidth={1.75} />
                                                                            ),
                                                                            onSelect: () => openEdit(p),
                                                                        },
                                                                        {
                                                                            label: t('common.delete'),
                                                                            icon: (
                                                                                <Trash2 size={13} strokeWidth={1.75} />
                                                                            ),
                                                                            onSelect: () => void remove(p),
                                                                            tone: 'danger',
                                                                            disabled: deleteProduct.isPending,
                                                                        },
                                                                    ]}
                                                                />
                                                            </div>
                                                        </>
                                                    )}
                                                </div>
                                            </td>
                                        </tr>
                                        {expanded ? <ProductHistoryRow userId={userId} productId={p.id} /> : null}
                                    </Fragment>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}

            {adjustProduct && (
                <AdjustStockModal
                    kind="product"
                    open
                    onClose={() => setAdjustProduct(null)}
                    productId={adjustProduct.id}
                    name={adjustProduct.name}
                    currentUnits={stockOf(adjustProduct.id)}
                />
            )}

            <MapChannelProductModal product={mapProduct} onClose={() => setMapProduct(null)} />

            <AddProductModal
                open={form !== null}
                onClose={() => onFormChange(null)}
                editing={form === 'new' ? null : form}
            />
        </div>
    );
};

const PRODUCT_EVENT_I18N: Record<string, string> = {
    roast_inbound: 'inventory.event.roast_inbound',
    packaging: 'inventory.event.packaging',
    order_fulfillment: 'inventory.event.order_fulfillment',
    order_cancel: 'inventory.event.order_cancel',
    adjustment: 'inventory.event.adjustment',
    write_off: 'inventory.event.write_off',
};

function ProductHistoryRow({ userId, productId }: { userId: string; productId: string }) {
    const { t } = useTranslation();
    const { data, isLoading, isError } = useProductStockEvents(userId, productId, true);
    const events = data ?? [];

    return (
        <tr className="border-b border-divider">
            <td colSpan={6} className="bg-surface/40 px-4 py-2">
                <p className="mb-2 text-sm font-medium leading-5 text-muted">{t('inventory.event.history')}</p>
                {isLoading ? (
                    <p className="text-[12px] text-muted">…</p>
                ) : isError && !data ? (
                    <p className="text-[12px] text-warning">{t('inventory.stockLoad.historyError')}</p>
                ) : events.length === 0 ? (
                    <p className="text-[12px] text-muted">—</p>
                ) : (
                    <ul className="max-h-28 space-y-1.5 overflow-y-auto">
                        {events.slice(0, 20).map((ev) => (
                            <li key={ev.id} className="flex gap-2 font-mono text-[12px] text-secondary">
                                <span className={ev.delta_units > 0 ? 'text-palette-green' : 'text-palette-purple'}>
                                    {ev.delta_units > 0 ? '+' : ''}
                                    {ev.delta_units}
                                </span>
                                <span>
                                    {t(PRODUCT_EVENT_I18N[ev.event_type] ?? 'inventory.event.adjustment', {
                                        defaultValue: ev.event_type,
                                    })}
                                </span>
                                {ev.note ? <span className="text-muted">— {ev.note}</span> : null}
                                <span className="ml-auto text-muted">
                                    {new Date(ev.created_at).toLocaleDateString()}
                                </span>
                            </li>
                        ))}
                    </ul>
                )}
            </td>
        </tr>
    );
}
