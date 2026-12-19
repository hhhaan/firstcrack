import { type OrderLine, type OrderStatusFilter, type OrderWithLines, useOrdersPaginated } from '@entities/order';
import { type OrderDispatch, orderDispatchKeys, useOrderDispatches } from '@entities/order-dispatch';
import { useActiveWorkspace } from '@entities/organization';
import { DispatchModal } from '@features/dispatch-order';
import { LinkOrderLineModal } from '@features/map-channel-product';
import { isSheetEligible, ShippingSheetExportModal, TrackingImportModal } from '@features/shipping-sheet';
import {
    orderActionFlags,
    useBulkCancelOrders,
    useBulkFulfillOrders,
    useCancelOrder,
    useFulfillOrder,
} from '@features/order-status';
import { orderChanged } from '@shared/lib/cache-events';
import { cn } from '@shared/lib/cn';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { formatDateShort } from '@shared/lib/format';
import { CHANNEL_PLATFORMS } from '@shared/lib/sales-channels';
import { Badge } from '@shared/ui/Badge';
import { Button } from '@shared/ui/Button';
import { confirmDialog } from '@shared/ui/confirm-dialog/confirmDialog';
import { EmptyState } from '@shared/ui/EmptyState';
import { FilterDropdown } from '@shared/ui/FilterDropdown';
import { checkboxCls } from '@shared/ui/form-styles';
import { type RowAction, RowActionMenu } from '@shared/ui/RowActionMenu';
import { SearchField } from '@shared/ui/SearchField';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { TablePagination } from '@shared/ui/TablePagination';
import { tableHeadCellCls, tableRowCls, tableWrapCls } from '@shared/ui/table-styles';
import { useQueryClient } from '@tanstack/react-query';
import { AddOrderModal } from '@widgets/add-order-modal';
import { DateRangeFilter } from '@widgets/date-range-filter';
import { RoastingRequirementsCard } from '@widgets/roasting-requirements-card';
import { format, subMonths } from 'date-fns';
import {
    AlertTriangle,
    ChevronDown,
    ChevronRight,
    CircleAlert,
    CircleCheck,
    Clock,
    FileDown,
    FileUp,
    Plus,
    RefreshCw,
    Search,
    ShoppingBag,
    Truck,
} from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useOrderFilters } from '../hooks/useOrderFilters';
import { OrdersTableSkeleton } from './OrdersSkeleton';
import { dispatchTone, orderStatusTone } from './orderUi';

const PAGE_SIZE = 20;
const CUSTOM_RANGE_MONTHS = 24;
const STATUS_OPTIONS: OrderStatusFilter[] = ['unfulfilled', 'fulfilled', 'cancelled'];
const PLATFORM_OPTIONS = ['manual', ...CHANNEL_PLATFORMS];

export function OrdersTab() {
    const { t } = useTranslation();
    const qc = useQueryClient();
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const f = useOrderFilters();
    const { data: page, isLoading } = useOrdersPaginated({
        userId,
        page: f.page,
        pageSize: PAGE_SIZE,
        status: f.status,
        platform: f.platform === 'all' ? null : f.platform,
        search: f.search,
        fromYM: f.fromYM || null,
        toYM: f.toYM || null,
    });
    const orders = page?.data ?? [];
    const total = page?.total ?? 0;
    const { data: dispatches = EMPTY_ARRAY } = useOrderDispatches(userId);
    const fulfill = useFulfillOrder();
    const cancel = useCancelOrder();
    const bulkFulfill = useBulkFulfillOrders();
    const bulkCancel = useBulkCancelOrders();
    const [showAdd, setShowAdd] = useState(false);
    const [refreshing, setRefreshing] = useState(false);
    const [dispatchOrderId, setDispatchOrderId] = useState<string | null>(null);
    const [sheetOpen, setSheetOpen] = useState(false);
    const [trackingImportOpen, setTrackingImportOpen] = useState(false);
    const [linkLine, setLinkLine] = useState<{ line: OrderLine; platform: string } | null>(null);
    const [expandedId, setExpandedId] = useState<string | null>(null);
    const [selectedIds, setSelectedIds] = useState<ReadonlySet<string>>(new Set());

    const dispatchByOrder = useMemo(() => {
        const m = new Map<string, OrderDispatch>();
        for (const d of dispatches) m.set(d.order_id, d);
        return m;
    }, [dispatches]);

    // ponytail: fixed 24-month window instead of deriving from data — the page only holds 20 orders,
    // so the real span isn't available without another query. Widen or query the oldest order if a
    // roastery needs to filter further back.
    const monthOptions = useMemo(() => {
        const now = new Date();
        return Array.from({ length: CUSTOM_RANGE_MONTHS }, (_, i) =>
            format(subMonths(now, CUSTOM_RANGE_MONTHS - 1 - i), 'yyyy-MM'),
        );
    }, []);

    const refresh = async () => {
        if (!userId || refreshing) return;
        setRefreshing(true);
        try {
            // staleTime is Infinity, so the list, roast demand, and dispatch badges stay put until invalidated.
            await Promise.all([
                orderChanged(qc, userId),
                qc.invalidateQueries({ queryKey: orderDispatchKeys.all(userId) }),
            ]);
        } catch {
            // QueryCache already reports a failed refetch. Swallow so the click does not reject twice.
        } finally {
            setRefreshing(false);
        }
    };

    const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));
    const safePage = Math.min(f.page, totalPages);
    const start = (safePage - 1) * PAGE_SIZE + 1;
    const end = Math.min(safePage * PAGE_SIZE, total);
    // A filtered-to-zero result is not an empty workspace — the onboarding empty state would be a lie.
    const isEmptyWorkspace = total === 0 && !f.isFiltered;
    const allSelected = orders.length > 0 && orders.every((o) => selectedIds.has(o.id));
    const toggleSelectAll = () => setSelectedIds(allSelected ? new Set() : new Set(orders.map((o) => o.id)));
    // Only rows on this page count: a selection left behind by paging or filtering is never acted on.
    const selectedOrders = orders.filter((o) => selectedIds.has(o.id));
    const flagsOf = (o: OrderWithLines) => orderActionFlags(o, dispatchByOrder.get(o.id));
    const fulfillIds = selectedOrders.filter((o) => flagsOf(o).canFulfill).map((o) => o.id);
    const cancelIds = selectedOrders.filter((o) => flagsOf(o).canCancel).map((o) => o.id);
    const sheetOrders = selectedOrders.filter((o) => isSheetEligible(o, dispatchByOrder.get(o.id)));
    const bulkPending = bulkFulfill.isPending || bulkCancel.isPending;
    const clearSelection = () => setSelectedIds(new Set());
    const runBulkCancel = async () => {
        const confirmed = await confirmDialog({
            message: t('orders.order.bulk.cancelConfirm', { n: cancelIds.length }),
            tone: 'danger',
            cancelLabel: t('common.close'),
        });
        if (confirmed) bulkCancel.mutate(cancelIds, { onSettled: clearSelection });
    };
    const toggleSelect = (id: string) =>
        setSelectedIds((prev) => {
            const next = new Set(prev);
            if (!next.delete(id)) next.add(id);
            return next;
        });

    return (
        <div className="space-y-5">
            <RoastingRequirementsCard />

            <div className="flex flex-col gap-3 lg:flex-row lg:items-center">
                <SearchField
                    value={f.search}
                    onChange={(e) => f.setSearch(e.target.value)}
                    placeholder={t('orders.order.searchPlaceholder')}
                    className="flex-1 sm:max-w-64"
                />
                <div className="flex flex-wrap items-center gap-2">
                    <FilterDropdown
                        label={t('orders.order.allStatuses')}
                        value={f.status}
                        options={STATUS_OPTIONS}
                        onSelect={(v) => f.setStatus(v as OrderStatusFilter)}
                        optionLabel={(v) => t(`orders.order.filter.${v}`, { defaultValue: v })}
                    />
                    <FilterDropdown
                        label={t('orders.order.allPlatforms')}
                        value={f.platform}
                        options={PLATFORM_OPTIONS}
                        onSelect={f.setPlatform}
                        optionLabel={(v) => t(`orders.channel.platform.${v}`, { defaultValue: v })}
                    />
                    <DateRangeFilter
                        preset={f.datePreset}
                        fromYM={f.fromYM}
                        toYM={f.toYM}
                        monthOptions={monthOptions}
                        onPresetChange={f.setDatePreset}
                        onFromYM={f.setFromYM}
                        onToYM={f.setToYM}
                    />
                    <SurfaceButton
                        onClick={() => void refresh()}
                        disabled={!userId || refreshing}
                        icon={
                            <RefreshCw size={14} strokeWidth={2} className={refreshing ? 'animate-spin' : undefined} />
                        }
                        className="px-4 py-2"
                    >
                        {t('orders.order.refresh')}
                    </SurfaceButton>
                    <SurfaceButton
                        onClick={() => setTrackingImportOpen(true)}
                        disabled={!userId}
                        icon={<FileUp size={14} strokeWidth={2} />}
                        className="px-4 py-2"
                    >
                        {t('orders.trackingImport.open')}
                    </SurfaceButton>
                    <SurfaceButton
                        onClick={() => setShowAdd(true)}
                        icon={<Plus size={14} strokeWidth={2} />}
                        className="px-4 py-2"
                    >
                        {t('orders.order.newTitle')}
                    </SurfaceButton>
                </div>
            </div>

            {selectedOrders.length > 0 ? (
                <div className="flex items-center gap-2 rounded-xl border border-border bg-main-bg py-2 pr-2 pl-4">
                    <span className="text-sm font-medium tracking-[0.14px] text-primary">
                        {t('orders.order.bulk.selected', { n: selectedOrders.length })}
                    </span>
                    <Button
                        variant="secondary"
                        size="sm"
                        className="ml-auto"
                        disabled={bulkPending || sheetOrders.length === 0}
                        onClick={() => setSheetOpen(true)}
                    >
                        <FileDown size={14} strokeWidth={2} aria-hidden="true" />
                        {t('orders.shippingSheet.open', { n: sheetOrders.length })}
                    </Button>
                    <Button
                        variant="secondary"
                        size="sm"
                        disabled={bulkPending || fulfillIds.length === 0}
                        onClick={() => bulkFulfill.mutate(fulfillIds, { onSettled: clearSelection })}
                    >
                        {t('orders.order.bulk.fulfill', { n: fulfillIds.length })}
                    </Button>
                    <Button
                        variant="danger"
                        size="sm"
                        disabled={bulkPending || cancelIds.length === 0}
                        onClick={() => void runBulkCancel()}
                    >
                        {t('orders.order.bulk.cancel', { n: cancelIds.length })}
                    </Button>
                    <Button variant="outline" size="sm" disabled={bulkPending} onClick={clearSelection}>
                        {t('orders.order.bulk.clear')}
                    </Button>
                </div>
            ) : null}

            {isLoading ? (
                <OrdersTableSkeleton />
            ) : isEmptyWorkspace ? (
                <EmptyState
                    icon={<ShoppingBag size={20} strokeWidth={1.5} />}
                    message={t('orders.order.empty')}
                    action={
                        <SurfaceButton
                            onClick={() => setShowAdd(true)}
                            icon={<Plus size={14} strokeWidth={2} />}
                            className="px-4 py-2"
                        >
                            {t('orders.order.newTitle')}
                        </SurfaceButton>
                    }
                />
            ) : total === 0 ? (
                <EmptyState
                    icon={<Search size={20} strokeWidth={1.5} />}
                    message={t('orders.order.noMatch')}
                    action={
                        <Button variant="outline" size="sm" onClick={f.reset}>
                            {t('orders.order.clearFilters')}
                        </Button>
                    }
                />
            ) : (
                <div className={tableWrapCls}>
                    <table className="w-full min-w-[560px] border-collapse text-left">
                        <thead>
                            <tr className="border-b border-divider">
                                <th className={cn(tableHeadCellCls, 'h-10 w-10 pr-0')}>
                                    <input
                                        type="checkbox"
                                        className={cn(checkboxCls, 'block')}
                                        checked={allSelected}
                                        onChange={toggleSelectAll}
                                        aria-label={t('orders.order.selectAll')}
                                    />
                                </th>
                                {['date', 'platform', 'buyer', 'items', 'status', 'action'].map((c) => (
                                    <th key={c} className={cn(tableHeadCellCls, 'h-10')}>
                                        {c === 'action' ? '' : t(`orders.order.col.${c}`)}
                                    </th>
                                ))}
                            </tr>
                        </thead>
                        <tbody>
                            {orders.map((o) => (
                                <OrderRow
                                    key={o.id}
                                    order={o}
                                    dispatch={dispatchByOrder.get(o.id)}
                                    selected={selectedIds.has(o.id)}
                                    onToggleSelect={() => toggleSelect(o.id)}
                                    expanded={expandedId === o.id}
                                    onToggle={() => setExpandedId((id) => (id === o.id ? null : o.id))}
                                    fulfillPending={fulfill.isPending}
                                    onFulfill={() => fulfill.mutate(o.id)}
                                    onCancel={async () => {
                                        if (
                                            await confirmDialog({
                                                message: t('orders.order.cancelConfirm'),
                                                tone: 'danger',
                                                // 취소 / 확인 would read as two ways to cancel.
                                                cancelLabel: t('common.close'),
                                            })
                                        ) {
                                            cancel.mutate(o.id);
                                        }
                                    }}
                                    onDispatch={() => setDispatchOrderId(o.id)}
                                    onLinkLine={(line) => setLinkLine({ line, platform: o.platform })}
                                />
                            ))}
                        </tbody>
                    </table>

                    <div className="flex flex-col gap-3 border-t border-border-subtle px-5 py-3 sm:flex-row sm:items-center sm:justify-between">
                        <span className="text-xs tracking-[0.14px] text-muted">
                            {t('orders.order.pagination', { start, end, total })}
                        </span>
                        <TablePagination page={safePage} totalPages={totalPages} onPageChange={f.setPage} />
                    </div>
                </div>
            )}

            <AddOrderModal open={showAdd} onClose={() => setShowAdd(false)} />
            {sheetOpen ? <ShippingSheetExportModal orders={sheetOrders} onClose={() => setSheetOpen(false)} /> : null}
            {trackingImportOpen ? <TrackingImportModal onClose={() => setTrackingImportOpen(false)} /> : null}
            <DispatchModal
                open={!!dispatchOrderId}
                orderId={dispatchOrderId}
                onClose={() => setDispatchOrderId(null)}
            />
            <LinkOrderLineModal
                line={linkLine?.line ?? null}
                platform={linkLine?.platform ?? 'manual'}
                onClose={() => setLinkLine(null)}
            />
        </div>
    );
}

function OrderRow({
    order,
    dispatch,
    selected,
    onToggleSelect,
    expanded,
    onToggle,
    fulfillPending,
    onFulfill,
    onCancel,
    onDispatch,
    onLinkLine,
}: {
    order: OrderWithLines;
    dispatch?: OrderDispatch;
    selected: boolean;
    onToggleSelect: () => void;
    expanded: boolean;
    onToggle: () => void;
    fulfillPending: boolean;
    onFulfill: () => void;
    onCancel: () => Promise<void>;
    onDispatch: () => void;
    onLinkLine: (line: OrderLine) => void;
}) {
    const { t } = useTranslation();
    const [nowMs] = useState(() => Date.now());
    const activeLines = order.order_lines.filter((l) => l.status === 'active');
    const itemCount = activeLines.reduce((n, l) => n + l.quantity, 0);
    // No product_id ⇒ fulfill_order deducts nothing for that line and it never reaches roasting needs.
    const unmappedCount = activeLines.filter((l) => !l.product_id).length;
    const { cancelled, fulfilled, canFulfill, fulfillBlockedByUnmapped, canDispatch, canCancel } = orderActionFlags(
        order,
        dispatch,
    );
    const sentDelayed =
        dispatch?.status === 'sent' &&
        !!dispatch.sent_at &&
        nowMs - new Date(dispatch.sent_at).getTime() > 30 * 60 * 1000;
    // defaultValue: no typed key augmentation, so an unknown status from the platform falls back to
    // the raw value instead of rendering the key path.
    const menuActions: RowAction[] = [
        ...(canDispatch
            ? [
                  {
                      label: dispatch?.status === 'failed' ? t('orders.dispatch.retry') : t('orders.dispatch.cta'),
                      icon: <Truck size={13} strokeWidth={1.75} />,
                      onSelect: onDispatch,
                  },
              ]
            : []),
        ...(canCancel
            ? [{ label: t('orders.order.cancel'), onSelect: () => void onCancel(), tone: 'danger' as const }]
            : []),
    ];
    const statusLabel =
        !cancelled && fulfilled
            ? t('orders.order.fulfilled')
            : t(`orders.status.${order.status}`, { defaultValue: order.status });
    const dispatchNeedsAttention = dispatch?.status === 'failed' || sentDelayed;
    const dispatchBadge = dispatch ? (
        <Badge
            tone={dispatchTone(dispatch.status, sentDelayed)}
            size="sm"
            icon={
                dispatch.status === 'failed' ? (
                    <CircleAlert size={11} strokeWidth={1.75} aria-hidden="true" />
                ) : sentDelayed ? (
                    <Clock size={11} strokeWidth={1.75} aria-hidden="true" />
                ) : dispatch.status === 'confirmed' ? (
                    <CircleCheck size={11} strokeWidth={1.75} aria-hidden="true" />
                ) : undefined
            }
        >
            {sentDelayed
                ? t('orders.dispatch.delayed')
                : t(`orders.dispatch.status.${dispatch.status}`, { defaultValue: dispatch.status })}
        </Badge>
    ) : null;

    return (
        <Fragment>
            <tr className={tableRowCls}>
                <td className="w-10 py-2 pr-0 pl-4">
                    <input
                        type="checkbox"
                        className={cn(checkboxCls, 'block')}
                        checked={selected}
                        onChange={onToggleSelect}
                        aria-label={t('orders.order.select')}
                    />
                </td>
                <td className="px-4 py-2 font-mono text-sm text-secondary">{formatDateShort(order.ordered_at)}</td>
                <td className="px-4 py-2">
                    <Badge tone="soft" size="sm">
                        {t(`orders.channel.platform.${order.platform}`, { defaultValue: order.platform })}
                    </Badge>
                </td>
                <td className="px-4 py-2 text-sm text-primary tracking-[0.14px]">{order.buyer_name ?? '—'}</td>
                <td className="px-4 py-2 font-mono text-sm text-secondary">
                    <div className="flex flex-wrap items-center gap-1.5">
                        {/* Toggle lives on the quantity, away from the action buttons in the last cell —
                            a whole-row click target would force stopPropagation on every one of them. */}
                        <button
                            type="button"
                            onClick={onToggle}
                            aria-expanded={expanded}
                            className="inline-flex cursor-pointer items-center gap-1 rounded border-none bg-transparent p-0 font-mono text-sm text-secondary hover:text-primary"
                        >
                            {expanded ? (
                                <ChevronDown size={13} strokeWidth={1.75} />
                            ) : (
                                <ChevronRight size={13} strokeWidth={1.75} />
                            )}
                            {itemCount}
                        </button>
                        {unmappedCount > 0 ? (
                            <Badge
                                tone="warn"
                                size="sm"
                                icon={<AlertTriangle size={11} strokeWidth={1.75} />}
                                title={t('orders.order.unmappedHelp')}
                            >
                                {t('orders.order.unmapped', { n: unmappedCount })}
                            </Badge>
                        ) : null}
                    </div>
                </td>
                <td className="px-4 py-2">
                    <div className="flex flex-wrap items-center gap-1.5">
                        {dispatchNeedsAttention ? dispatchBadge : null}
                        <Badge
                            tone={orderStatusTone(order.status, fulfilled)}
                            size="sm"
                            icon={
                                !cancelled && (fulfilled || order.status === 'delivered') ? (
                                    <CircleCheck size={11} strokeWidth={1.75} aria-hidden="true" />
                                ) : undefined
                            }
                        >
                            {statusLabel}
                        </Badge>
                        {!dispatchNeedsAttention ? dispatchBadge : null}
                    </div>
                    {dispatch?.status === 'failed' && dispatch.last_error ? (
                        <p className="mt-1 max-w-[220px] truncate text-[11px] text-danger">{dispatch.last_error}</p>
                    ) : null}
                </td>
                <td className="px-4 py-2">
                    <div className="flex items-center justify-end gap-1.5">
                        {canFulfill ? (
                            <Button variant="secondary" size="sm" onClick={onFulfill} disabled={fulfillPending}>
                                {t('orders.order.fulfill')}
                            </Button>
                        ) : null}
                        {fulfillBlockedByUnmapped ? (
                            <Button
                                variant="secondary"
                                size="sm"
                                disabled
                                aria-describedby={`fulfill-blocked-${order.id}`}
                            >
                                {t('orders.order.fulfill')}
                            </Button>
                        ) : null}
                        {/* Fixed slot so the fulfill buttons line up whether or not a row has a menu. */}
                        <div className="w-7 shrink-0">
                            <RowActionMenu label={t('orders.order.moreActions')} actions={menuActions} />
                        </div>
                    </div>
                    {fulfillBlockedByUnmapped ? (
                        <p
                            id={`fulfill-blocked-${order.id}`}
                            className="mt-1 ml-auto max-w-[220px] text-right text-[11px] text-warning"
                        >
                            {t('orders.order.fulfillBlockedUnmapped')}
                        </p>
                    ) : null}
                </td>
            </tr>
            {expanded ? (
                <tr className="border-b border-divider">
                    <td colSpan={7} className="bg-surface/40 px-4 py-2">
                        <p className="mb-2 text-sm font-medium leading-5 text-muted">{t('orders.order.lines')}</p>
                        {activeLines.length === 0 ? (
                            <p className="text-[12px] text-muted">—</p>
                        ) : (
                            <ul className="max-h-32 space-y-1.5 overflow-y-auto">
                                {activeLines.map((l) => (
                                    <li
                                        key={l.id}
                                        className="flex items-center gap-2 font-mono text-[12px] text-secondary"
                                    >
                                        <span className="truncate">{l.title}</span>
                                        {l.product_id ? null : cancelled || fulfilled ? (
                                            <AlertTriangle
                                                size={11}
                                                strokeWidth={1.75}
                                                className="shrink-0 text-warning"
                                                role="img"
                                                aria-label={t('orders.order.unmappedHelp')}
                                            />
                                        ) : (
                                            <button
                                                type="button"
                                                onClick={() => onLinkLine(l)}
                                                title={t('orders.order.unmappedHelp')}
                                                className="inline-flex shrink-0 cursor-pointer items-center gap-1 rounded-full border border-warning/40 bg-transparent px-2 py-0.5 text-[11px] font-medium text-warning hover:bg-warning-bg"
                                            >
                                                <AlertTriangle size={11} strokeWidth={1.75} />
                                                {t('orders.mapping.linkButton')}
                                            </button>
                                        )}
                                        <span className="ml-auto shrink-0 text-muted">× {l.quantity}</span>
                                    </li>
                                ))}
                            </ul>
                        )}
                    </td>
                </tr>
            ) : null}
        </Fragment>
    );
}
