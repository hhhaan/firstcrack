import { useBeans } from '@entities/bean/queries';
import { useBlends } from '@entities/blend';
import { useActiveWorkspace } from '@entities/organization';
import { type Product, useDeleteProduct, useProducts, useUpdateProduct } from '@entities/product';
import { useProductStock, useProductStockEvents } from '@entities/product-stock-event';
import { AdjustStockModal } from '@features/adjust-stock';
import { MapChannelProductModal } from '@features/map-channel-product';
import { usePackageProduct } from '@features/package-product';
import { useToastStore } from '@shared/store/toast';
import { Badge } from '@shared/ui/Badge';
import { confirmDialog } from '@shared/ui/confirm-dialog/confirmDialog';
import { chipCls } from '@shared/ui/form-styles';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { TableSkeleton } from '@shared/ui/TableSkeleton';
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
    Search,
    SlidersHorizontal,
    Trash2,
} from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

const ghostBtn =
    'inline-flex shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-full border border-border-subtle bg-transparent px-3 py-1.5 text-[12px] font-medium tracking-[0.14px] text-secondary transition-colors hover:bg-surface hover:text-primary disabled:pointer-events-none disabled:opacity-40 dark:border-border dark:hover:bg-surface-elevated cursor-pointer';

const iconBtn =
    'inline-flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-surface hover:text-primary disabled:pointer-events-none disabled:opacity-40 dark:hover:bg-surface-elevated cursor-pointer';

const dangerIconBtn =
    'inline-flex h-8 w-8 items-center justify-center rounded-full text-muted transition-colors hover:bg-red-500/10 hover:text-red-500 disabled:pointer-events-none disabled:opacity-40 cursor-pointer';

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
    const { data: products = [], isLoading } = useProducts(userId);
    const stockQuery = useProductStock(userId);
    // A failed read must not look like zero stock: show "—" and a retry until the balance loads.
    const stockFailed = stockQuery.isError && !stockQuery.data;
    const stockOf = (productId: string): number | undefined =>
        stockFailed ? undefined : (stockQuery.data?.[productId] ?? 0);
    const { data: beans = [] } = useBeans(userId);
    const { data: blends = [] } = useBlends(userId);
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
                    className="flex items-center gap-2 rounded-md bg-amber-100 px-3 py-2 text-[12px] font-medium text-amber-800 dark:bg-amber-900/30 dark:text-amber-300"
                >
                    <AlertTriangle size={13} strokeWidth={1.75} className="shrink-0" />
                    <span className="flex-1">{t('inventory.stockLoad.error')}</span>
                    <button
                        type="button"
                        className={ghostBtn}
                        disabled={stockQuery.isFetching}
                        onClick={() => void stockQuery.refetch()}
                    >
                        <RotateCw size={13} strokeWidth={1.75} />
                        {t('inventory.stockLoad.retry')}
                    </button>
                </div>
            )}

            {warning && (
                <div className="rounded-md bg-amber-100 px-3 py-2 text-[12px] font-medium text-amber-800 dark:bg-amber-900/30 dark:text-amber-300">
                    {warning}
                </div>
            )}

            <div className="flex items-center gap-2">
                <div className="flex min-w-0 max-w-xs flex-1 items-center gap-2 h-10 rounded-xl border border-border bg-input-bg px-3 py-2 shadow-xs focus-within:border-secondary">
                    <Search size={14} strokeWidth={2} className="shrink-0 text-muted" />
                    <input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder={t('inventory.products.searchPlaceholder')}
                        className="w-full border-none bg-transparent font-body text-sm tracking-[0.14px] text-primary outline-none"
                    />
                </div>
                {archivedCount > 0 ? (
                    <button
                        type="button"
                        aria-pressed={viewingArchived}
                        onClick={() => setShowArchived((v) => !v)}
                        className={`${chipCls(viewingArchived)} inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap`}
                    >
                        <Archive size={13} strokeWidth={1.75} />
                        {t('orders.product.showArchived', { n: archivedCount })}
                    </button>
                ) : null}
            </div>

            {isLoading ? (
                <TableSkeleton cols={skeletonCols} rows={5} minWidth="640px" />
            ) : !hasActive && !viewingArchived ? (
                <div className="flex flex-col items-center justify-center gap-4 rounded-2xl border border-border bg-main-bg px-6 py-16 text-center dark:border-border">
                    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-surface text-muted dark:bg-surface-elevated">
                        <Package size={20} strokeWidth={1.5} />
                    </div>
                    <p className="max-w-sm text-sm leading-relaxed tracking-[0.14px] text-muted">
                        {t('inventory.products.empty')}
                    </p>
                    <SurfaceButton onClick={openNew} icon={<Plus size={14} strokeWidth={2} />} className="px-4 py-2">
                        {t('orders.product.newTitle')}
                    </SurfaceButton>
                </div>
            ) : visibleProducts.length === 0 ? (
                <div className="py-16 text-center text-sm text-muted">{t('inventory.products.noMatch')}</div>
            ) : (
                <div className="overflow-x-auto rounded-2xl border border-border bg-main-bg dark:border-border">
                    <table className="w-full min-w-[640px] border-collapse text-left">
                        <thead>
                            <tr className="border-b border-divider dark:border-border">
                                {(['name', 'sku', 'source', 'weight', 'stock'] as const).map((c) => (
                                    <th key={c} className="h-12 px-4 py-0 text-sm font-medium leading-5 text-muted">
                                        {t(`inventory.products.col.${c}`)}
                                    </th>
                                ))}
                                <th className="px-4 py-3" />
                            </tr>
                        </thead>
                        <tbody>
                            {visibleProducts.map((p) => {
                                const units = stockOf(p.id);
                                const low = units != null && units <= 0;
                                const expanded = expandedId === p.id;
                                return (
                                    <Fragment key={p.id}>
                                        <tr className="border-b border-divider last:border-0 transition-colors hover:bg-surface-elevated dark:border-border dark:hover:bg-surface-elevated/40">
                                            <td className="px-4 py-4 text-sm font-medium tracking-[0.14px] text-primary">
                                                <button
                                                    type="button"
                                                    className="text-left hover:underline"
                                                    onClick={() => setExpandedId((id) => (id === p.id ? null : p.id))}
                                                >
                                                    {p.name}
                                                </button>
                                            </td>
                                            <td className="px-4 py-4 font-mono text-[12px] text-muted">
                                                {p.sku ?? '—'}
                                            </td>
                                            <td className="px-4 py-4 text-[12px] tracking-[0.14px] text-secondary">
                                                {resolveSource(p)}
                                            </td>
                                            <td className="px-4 py-4 font-mono text-sm text-secondary">
                                                {p.net_weight_grams} g
                                            </td>
                                            <td className="px-4 py-4">
                                                {units == null ? (
                                                    <span className="font-mono text-sm text-muted">—</span>
                                                ) : (
                                                    <Badge tone={low ? 'bad' : 'good'} size="sm">
                                                        {units} {t('inventory.products.unitSuffix')}
                                                    </Badge>
                                                )}
                                            </td>
                                            <td className="whitespace-nowrap px-4 py-4">
                                                <div className="flex items-center justify-end gap-1.5">
                                                    {viewingArchived ? (
                                                        <button
                                                            type="button"
                                                            className={ghostBtn}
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
                                                        </button>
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
                                                                className="w-14 rounded border border-border-subtle bg-transparent px-1.5 py-1 text-right font-mono text-[12px] text-primary outline-none focus-visible:border-secondary dark:border-border"
                                                            />
                                                            <button
                                                                type="button"
                                                                disabled={isPending}
                                                                onClick={() => void inbound(p.id)}
                                                                className={ghostBtn}
                                                            >
                                                                <Package size={13} strokeWidth={1.75} />
                                                                {t('inventory.products.inbound')}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className={ghostBtn}
                                                                onClick={() => setAdjustProduct(p)}
                                                            >
                                                                <SlidersHorizontal size={13} strokeWidth={1.75} />
                                                                {t('inventory.products.adjust')}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                className={ghostBtn}
                                                                onClick={() => setMapProduct(p)}
                                                            >
                                                                <Link2 size={13} strokeWidth={1.75} />
                                                                {t('orders.mapping.channelButton')}
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => openEdit(p)}
                                                                className={iconBtn}
                                                                aria-label={t('common.edit')}
                                                            >
                                                                <Pencil size={14} strokeWidth={1.75} />
                                                            </button>
                                                            <button
                                                                type="button"
                                                                onClick={() => void remove(p)}
                                                                disabled={deleteProduct.isPending}
                                                                className={dangerIconBtn}
                                                                aria-label={t('common.delete')}
                                                            >
                                                                <Trash2 size={14} strokeWidth={1.75} />
                                                            </button>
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
        <tr className="border-b border-divider dark:border-border">
            <td colSpan={6} className="bg-surface/40 px-4 py-3 dark:bg-surface-elevated/20">
                <p className="mb-2 text-sm font-medium leading-5 text-muted">{t('inventory.event.history')}</p>
                {isLoading ? (
                    <p className="text-[12px] text-muted">…</p>
                ) : isError && !data ? (
                    <p className="text-[12px] text-amber-600 dark:text-amber-400">
                        {t('inventory.stockLoad.historyError')}
                    </p>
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
