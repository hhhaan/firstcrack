import { getStatus, statusConfig, stockBarClass, stockLevelPct } from '@entities/bean/lib';
import type { BeanAssetLine, StockSummary } from '@entities/bean-stock-event';
import { EMPTY_OBJECT } from '@shared/lib/empty';
import type { Bean } from '@shared/types/database.types';
import { Badge } from '@shared/ui/Badge';
import { Card } from '@shared/ui/Card';
import { CatalogVisibilityButton } from '@shared/ui/CatalogVisibilityControls';
import { SearchField } from '@shared/ui/SearchField';
import { currencySymbol, formatAmount } from '@widgets/cost-calculator/lib/format';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

interface BeanListProps {
    beans: Bean[];
    isLoading: boolean;
    selectedId: string | null;
    onSelect: (id: string) => void;
    search: string;
    onSearchChange: (value: string) => void;
    /** Missing bean = stock unknown (summaries loading or failed). */
    stockSummaries: Partial<Record<string, StockSummary>>;
    assetByBeanId?: Record<string, BeanAssetLine>;
    assetsReady?: boolean;
    hidden?: ReadonlySet<string>;
    onToggleHidden?: (id: string) => void;
    filter?: ReactNode;
}

const Skeleton = () => (
    <div className="flex flex-col gap-2">
        {Array.from({ length: 5 }).map((_, i) => (
            <Card key={i}>
                <div className="flex justify-between mb-2.5">
                    <div>
                        <div className="w-35 h-3 rounded-md bg-surface mb-1.5 animate-pulse" />
                        <div className="w-22 h-2.75 rounded-md bg-surface animate-pulse" />
                    </div>
                    <div className="w-14 h-5 rounded-full bg-surface animate-pulse" />
                </div>
                <div className="h-1 rounded-full bg-surface mb-1 animate-pulse" />
                <div className="w-20 h-2.75 rounded-md bg-surface animate-pulse" />
            </Card>
        ))}
    </div>
);

export const BeanList = ({
    beans,
    isLoading,
    selectedId,
    onSelect,
    search,
    onSearchChange,
    stockSummaries,
    assetByBeanId = EMPTY_OBJECT,
    assetsReady = false,
    hidden,
    onToggleHidden,
    filter,
}: BeanListProps) => {
    const { t, i18n } = useTranslation();
    const searchLower = search.toLowerCase();
    const filtered = beans.filter(
        (b) => b.name.toLowerCase().includes(searchLower) || (b.origin ?? '').toLowerCase().includes(searchLower),
    );

    return (
        <div>
            <SearchField
                value={search}
                onChange={(e) => onSearchChange(e.target.value)}
                placeholder={t('beanList.searchPlaceholder')}
                className="mb-2.5"
            />
            {filter}

            {isLoading ? (
                <Skeleton />
            ) : (
                <div className="flex flex-col gap-2">
                    {filtered.map((bean) => {
                        const currentGrams = stockSummaries[bean.id]?.currentGrams ?? null;
                        const status =
                            currentGrams == null ? null : getStatus(currentGrams, bean.low_stock_threshold_grams);
                        const cfg = status ? statusConfig[status] : null;
                        const pct = currentGrams == null ? 0 : stockLevelPct(currentGrams, bean.capacity_grams);
                        const asset = assetsReady ? assetByBeanId[bean.id] : undefined;
                        const showAssetMeta = asset && asset.valuedGrams > 0;

                        return (
                            <div
                                key={bean.id}
                                data-testid={`bean-list-item-${bean.id}`}
                                data-stock-kg={currentGrams == null ? undefined : (currentGrams / 1000).toFixed(2)}
                                data-selected={selectedId === bean.id}
                                onClick={() => onSelect(bean.id)}
                                className="cursor-pointer rounded-2xl border border-border bg-main-bg px-4 py-4 transition-colors duration-150 hover:border-strong-border data-[selected=true]:border-strong-border data-[selected=true]:shadow-xs"
                            >
                                <div className="flex items-start gap-3">
                                    <div className="min-w-0 flex-1">
                                        <div className="truncate text-sm font-medium leading-5 tracking-[0.24px] text-primary">
                                            {bean.name}
                                        </div>
                                        <div className="mt-0.5 truncate text-xs tracking-[0.14px] text-muted">
                                            {bean.origin ?? '—'} · {bean.process ?? '—'}
                                        </div>
                                    </div>
                                    <div className="flex shrink-0 items-center gap-1">
                                        {cfg &&
                                            (status === 'Good' ? (
                                                <Badge tone="good">{cfg.label}</Badge>
                                            ) : (
                                                <Badge color={cfg.color} bg={cfg.bg} className="px-[7px]">
                                                    {cfg.label}
                                                </Badge>
                                            ))}
                                        {onToggleHidden && (
                                            <CatalogVisibilityButton
                                                hidden={hidden?.has(bean.id) ?? false}
                                                name={bean.name}
                                                onToggle={() => onToggleHidden(bean.id)}
                                            />
                                        )}
                                    </div>
                                </div>

                                <div className="mt-3.5 mb-1.5 h-1 overflow-hidden rounded-full bg-surface">
                                    <div
                                        className={`h-full rounded-full ${status ? stockBarClass[status] : ''}`}
                                        style={{
                                            width: `${pct}%`,
                                            transition: 'width 0.5s',
                                        }}
                                    />
                                </div>
                                <div className="flex items-baseline justify-between gap-2 font-mono text-[11px] tabular-nums">
                                    <span className="text-muted">
                                        {currentGrams == null ? '—' : `${(currentGrams / 1000).toFixed(2)}kg`} /{' '}
                                        {(bean.capacity_grams / 1000).toFixed(2)}kg
                                    </span>
                                    {showAssetMeta &&
                                        (asset.assetValue != null ? (
                                            <span className="shrink-0 text-secondary">
                                                {currencySymbol(i18n.language)}
                                                {formatAmount(asset.assetValue, i18n.language)}
                                            </span>
                                        ) : asset.costSource === 'none' ? (
                                            <span className="shrink-0 text-muted">—</span>
                                        ) : null)}
                                </div>
                            </div>
                        );
                    })}

                    {filtered.length === 0 && (
                        <div className="px-5 py-10 text-center text-sm tracking-[0.14px] text-muted">
                            {beans.length === 0 ? t('beanList.empty') : t('beanList.noResults')}
                        </div>
                    )}
                </div>
            )}
        </div>
    );
};
