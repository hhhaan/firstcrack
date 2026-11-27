import { activeBeans } from '@entities/bean/lib';
import { useBeans } from '@entities/bean/queries';
import { useBlends } from '@entities/blend';
import { activeBlends } from '@entities/blend/lib';
import { useActiveWorkspace } from '@entities/organization';
import { type RoastedStockSummary, useRoastedStock, useRoastedStockEvents } from '@entities/roasted-stock-event';
import { AdjustStockModal } from '@features/adjust-stock';
import { Badge } from '@shared/ui/Badge';
import { FormSelect } from '@shared/ui/FormSelect';
import { TableSkeleton } from '@shared/ui/TableSkeleton';
import { AlertTriangle, Coffee, RotateCw, Search, SlidersHorizontal } from 'lucide-react';
import { Fragment, useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

const fmtKg = (grams: number) => `${(grams / 1000).toFixed(2)} kg`;

const skeletonCols = [
    { width: '36%', bar: '65%' },
    { width: '14%', bar: 48, height: 18, borderRadius: '9999px' },
    { width: '16%', bar: '50%' },
    { width: '18%', bar: 72, height: 18, borderRadius: '9999px' },
    { width: '16%', bar: 48 },
];

const NO_STOCK: Record<string, RoastedStockSummary> = {};

const ghostBtn =
    'inline-flex items-center justify-center gap-1 rounded-full border border-border-subtle bg-transparent px-2.5 py-1 text-[12px] font-medium tracking-[0.14px] text-secondary transition-colors hover:bg-surface hover:text-primary dark:border-border dark:hover:bg-surface-elevated cursor-pointer';

export const RoastedInventoryTab = () => {
    const { t } = useTranslation();
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const stockQuery = useRoastedStock(userId);
    const eventsQuery = useRoastedStockEvents(userId);
    const stock = stockQuery.data ?? NO_STOCK;
    const events = eventsQuery.data ?? [];
    const isLoading = stockQuery.isLoading;
    // A failed read must not look like "no stock": hide numbers until the balance loads.
    const stockFailed = stockQuery.isError && !stockQuery.data;
    const historyFailed = eventsQuery.isError && !eventsQuery.data;
    const { data: beans = [] } = useBeans(userId);
    const { data: blends = [] } = useBlends(userId);
    const pickerBeans = activeBeans(beans);
    const pickerBlends = activeBlends(blends);
    const [search, setSearch] = useState('');
    const [expandedKey, setExpandedKey] = useState<string | null>(null);
    const [adjustTarget, setAdjustTarget] = useState<{
        name: string;
        beanId: string | null;
        blendId: string | null;
        grams: number | undefined;
        kind: 'bean' | 'blend';
    } | null>(null);

    // Opening stock entry: any bean or blend, including ones with no ledger events yet.
    const recordStockFor = (value: string) => {
        const [kind, id] = value.split(':');
        const name = kind === 'blend' ? blends.find((b) => b.id === id)?.name : beans.find((b) => b.id === id)?.name;
        if (!id || name == null) return;
        setAdjustTarget({
            name,
            beanId: kind === 'bean' ? id : null,
            blendId: kind === 'blend' ? id : null,
            grams: stockFailed ? undefined : (stock[value]?.grams ?? 0),
            kind: kind === 'blend' ? 'blend' : 'bean',
        });
    };

    const rows = useMemo(() => {
        const q = search.trim().toLowerCase();
        return Object.entries(stock)
            .map(([key, s]) => {
                const [kind, id] = key.split(':');
                const name =
                    kind === 'bean'
                        ? (beans.find((b) => b.id === id)?.name ?? t('inventory.roasted.unknownBean'))
                        : (blends.find((b) => b.id === id)?.name ?? t('inventory.roasted.unknownBlend'));
                return {
                    key,
                    id,
                    kind: kind === 'blend' ? ('blend' as const) : ('bean' as const),
                    name,
                    grams: s.grams,
                    hasEstimate: s.hasEstimate,
                };
            })
            .filter((r) => !q || r.name.toLowerCase().includes(q))
            .sort((a, b) => b.grams - a.grams);
    }, [stock, beans, blends, search, t]);

    const totalGrams = useMemo(() => rows.reduce((sum, r) => sum + r.grams, 0), [rows]);
    const hasAnyStock = Object.keys(stock).length > 0;

    return (
        <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex h-10 min-w-0 flex-1 items-center gap-2 rounded-xl border border-border bg-input-bg px-3 py-2 shadow-xs focus-within:border-secondary sm:max-w-xs">
                    <Search size={14} strokeWidth={2} className="shrink-0 text-muted" />
                    <input
                        value={search}
                        onChange={(e) => setSearch(e.target.value)}
                        placeholder={t('inventory.roasted.searchPlaceholder')}
                        className="w-full border-none bg-transparent font-body text-sm tracking-[0.14px] text-primary outline-none"
                    />
                </div>
                <div className="flex items-center gap-3">
                    {!isLoading && hasAnyStock && (
                        <span className="font-mono text-[12px] text-muted">
                            {t('inventory.roasted.total', { kg: (totalGrams / 1000).toFixed(2) })}
                        </span>
                    )}
                    {pickerBeans.length + pickerBlends.length > 0 && (
                        <FormSelect
                            value=""
                            onChange={(e) => recordStockFor(e.target.value)}
                            aria-label={t('inventory.roasted.recordStock')}
                            wrapperClassName="w-48"
                        >
                            <option value="" disabled>
                                {t('inventory.roasted.recordStock')}
                            </option>
                            {pickerBeans.length > 0 && (
                                <optgroup label={t('inventory.roasted.singleBadge')}>
                                    {pickerBeans.map((b) => (
                                        <option key={b.id} value={`bean:${b.id}`}>
                                            {b.name}
                                        </option>
                                    ))}
                                </optgroup>
                            )}
                            {pickerBlends.length > 0 && (
                                <optgroup label={t('inventory.roasted.blendBadge')}>
                                    {pickerBlends.map((b) => (
                                        <option key={b.id} value={`blend:${b.id}`}>
                                            {b.name}
                                        </option>
                                    ))}
                                </optgroup>
                            )}
                        </FormSelect>
                    )}
                </div>
            </div>

            {isLoading ? (
                <TableSkeleton cols={skeletonCols} rows={5} minWidth="560px" />
            ) : stockFailed ? (
                <div
                    role="alert"
                    className="flex flex-col items-center justify-center gap-3 rounded-2xl border border-border bg-main-bg px-6 py-16 text-center dark:border-border"
                >
                    <AlertTriangle size={20} strokeWidth={1.5} className="text-amber-600 dark:text-amber-400" />
                    <p className="max-w-sm text-sm leading-relaxed tracking-[0.14px] text-muted">
                        {t('inventory.stockLoad.error')}
                    </p>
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
            ) : !hasAnyStock ? (
                <div className="flex flex-col items-center justify-center gap-4 rounded-2xl border border-border bg-main-bg px-6 py-16 text-center dark:border-border">
                    <div className="flex h-11 w-11 items-center justify-center rounded-full bg-surface text-muted dark:bg-surface-elevated">
                        <Coffee size={20} strokeWidth={1.5} />
                    </div>
                    <p className="max-w-sm text-sm leading-relaxed tracking-[0.14px] text-muted">
                        {t('inventory.roasted.empty')}
                    </p>
                </div>
            ) : rows.length === 0 ? (
                <div className="py-16 text-center text-sm text-muted">{t('inventory.roasted.noMatch')}</div>
            ) : (
                <div className="overflow-x-auto rounded-2xl border border-border bg-main-bg dark:border-border">
                    <table className="w-full min-w-[560px] border-collapse text-left">
                        <thead>
                            <tr className="border-b border-divider dark:border-border">
                                {(['name', 'type', 'stock', 'status'] as const).map((c) => (
                                    <th key={c} className="h-12 px-4 py-0 text-sm font-medium leading-5 text-muted">
                                        {t(`inventory.roasted.col.${c}`)}
                                    </th>
                                ))}
                                <th className="px-4 py-3" />
                            </tr>
                        </thead>
                        <tbody>
                            {rows.map((r) => {
                                const history = events.filter((e) =>
                                    r.kind === 'bean' ? e.bean_id === r.id : e.blend_id === r.id,
                                );
                                return (
                                    <Fragment key={r.key}>
                                        <tr className="border-b border-divider last:border-0 transition-colors hover:bg-surface-elevated dark:border-border dark:hover:bg-surface-elevated/40">
                                            <td className="px-4 py-4 text-sm font-medium tracking-[0.14px] text-primary">
                                                <button
                                                    type="button"
                                                    className="text-left hover:underline"
                                                    onClick={() => setExpandedKey((k) => (k === r.key ? null : r.key))}
                                                >
                                                    {r.name}
                                                </button>
                                            </td>
                                            <td className="px-4 py-4">
                                                <Badge tone={r.kind === 'blend' ? 'lavenderSoft' : 'soft'} size="sm">
                                                    {r.kind === 'blend'
                                                        ? t('inventory.roasted.blendBadge')
                                                        : t('inventory.roasted.singleBadge')}
                                                </Badge>
                                            </td>
                                            <td
                                                className={`px-4 py-4 font-mono text-sm font-medium ${
                                                    r.grams < 0 ? 'text-red-500' : 'text-primary'
                                                }`}
                                            >
                                                {fmtKg(r.grams)}
                                            </td>
                                            <td className="px-4 py-4">
                                                {r.hasEstimate ? (
                                                    <Badge tone="warn" size="sm">
                                                        {t('inventory.roasted.estimateBadge')}
                                                    </Badge>
                                                ) : (
                                                    <span className="text-[12px] text-muted">—</span>
                                                )}
                                            </td>
                                            <td className="px-4 py-4 text-right">
                                                <button
                                                    type="button"
                                                    className={ghostBtn}
                                                    onClick={() =>
                                                        setAdjustTarget({
                                                            name: r.name,
                                                            beanId: r.kind === 'bean' ? r.id : null,
                                                            blendId: r.kind === 'blend' ? r.id : null,
                                                            grams: r.grams,
                                                            kind: r.kind,
                                                        })
                                                    }
                                                >
                                                    <SlidersHorizontal size={13} strokeWidth={1.75} />
                                                    {t('inventory.roasted.adjust')}
                                                </button>
                                            </td>
                                        </tr>
                                        {expandedKey === r.key && (
                                            <tr className="border-b border-divider dark:border-border">
                                                <td
                                                    colSpan={5}
                                                    className="bg-surface/40 px-4 py-3 dark:bg-surface-elevated/20"
                                                >
                                                    <p className="mb-2 text-sm font-medium leading-5 text-muted">
                                                        {t('inventory.event.history')}
                                                    </p>
                                                    {historyFailed ? (
                                                        <p className="text-[12px] text-amber-600 dark:text-amber-400">
                                                            {t('inventory.stockLoad.historyError')}
                                                        </p>
                                                    ) : history.length === 0 ? (
                                                        <p className="text-[12px] text-muted">—</p>
                                                    ) : (
                                                        <ul className="max-h-28 space-y-1.5 overflow-y-auto">
                                                            {history.slice(0, 20).map((ev) => (
                                                                <li
                                                                    key={ev.id}
                                                                    className="flex gap-2 font-mono text-[12px] text-secondary"
                                                                >
                                                                    <span
                                                                        className={
                                                                            ev.delta_grams > 0
                                                                                ? 'text-palette-green'
                                                                                : 'text-palette-purple'
                                                                        }
                                                                    >
                                                                        {ev.delta_grams > 0 ? '+' : ''}
                                                                        {ev.delta_grams}g
                                                                    </span>
                                                                    <span>
                                                                        {t(`inventory.event.${ev.event_type}`, {
                                                                            defaultValue: ev.event_type,
                                                                        })}
                                                                    </span>
                                                                    {ev.note ? (
                                                                        <span className="text-muted">— {ev.note}</span>
                                                                    ) : null}
                                                                    <span className="ml-auto text-muted">
                                                                        {new Date(ev.created_at).toLocaleDateString()}
                                                                    </span>
                                                                </li>
                                                            ))}
                                                        </ul>
                                                    )}
                                                </td>
                                            </tr>
                                        )}
                                    </Fragment>
                                );
                            })}
                        </tbody>
                    </table>
                </div>
            )}

            {adjustTarget && (
                <AdjustStockModal
                    kind="roasted"
                    open
                    onClose={() => setAdjustTarget(null)}
                    name={adjustTarget.name}
                    beanId={adjustTarget.beanId}
                    blendId={adjustTarget.blendId}
                    currentGrams={adjustTarget.grams}
                    kindLabel={
                        adjustTarget.kind === 'blend'
                            ? t('inventory.roasted.blendBadge')
                            : t('inventory.roasted.singleBadge')
                    }
                />
            )}
        </div>
    );
};
