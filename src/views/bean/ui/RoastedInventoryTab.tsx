import { cn } from '@shared/lib/cn';
import { formatKg } from '@shared/lib/format';
import { Button } from '@shared/ui/Button';
import { DenseList } from '@shared/ui/DenseList';
import { EntryBlocked } from '@shared/ui/FirstEntry';
import { InspectorLayout } from '@shared/ui/Inspector';
import { denseHeadCls, denseRowCls } from '@shared/ui/table-styles';
import { AlertTriangle, RotateCw } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { RoastedInventory } from '../model/useRoastedInventory';
import { RoastedDetail } from './RoastedDetail';
import { RoastedFirstEntry } from './RoastedFirstEntry';
import { stockItems } from './stockItemOptions';

interface RoastedInventoryTabProps {
    state: RoastedInventory;
    onNeedBeans: () => void;
}

export const RoastedInventoryTab = ({ state, onNeedBeans }: RoastedInventoryTabProps) => {
    const { t } = useTranslation();
    const { rows, selected, select, stockFailed, isLoading } = state;

    if (stockFailed && !selected) {
        return (
            <div role="alert" className="flex flex-col items-center gap-3 py-16 text-center">
                <AlertTriangle size={20} strokeWidth={1.5} className="text-warning" />
                <p className="max-w-sm text-sm leading-relaxed text-muted">{t('inventory.stockLoad.error')}</p>
                <Button variant="outline" size="sm" disabled={state.retrying} onClick={state.retry}>
                    <RotateCw size={13} strokeWidth={1.75} />
                    {t('inventory.stockLoad.retry')}
                </Button>
            </div>
        );
    }

    if (state.entry.shown) {
        const { beans, blends } = stockItems(state);
        if (beans.length + blends.length > 0) return <RoastedFirstEntry state={state} />;
        return (
            <EntryBlocked
                title={t('inventory.entry.needBeans.title')}
                description={t('inventory.entry.needBeans.roasted')}
                action={t('beans.addBean')}
                onAction={onNeedBeans}
            />
        );
    }

    const columns = selected ? 'grid-cols-[minmax(0,1fr)_116px]' : 'grid-cols-[minmax(0,1fr)_120px_140px]';

    return (
        <InspectorLayout
            onClose={() => select(null)}
            panel={
                selected && (
                    <RoastedDetail
                        key={state.openCount}
                        row={selected}
                        events={state.events}
                        historyFailed={state.historyFailed}
                        startAdjusting={state.startAdjusting}
                        onClose={() => select(null)}
                    />
                )
            }
        >
            <DenseList
                label={t('inventory.tabs.roasted')}
                ids={rows.map((row) => row.key)}
                selectedId={selected?.key ?? null}
                onSelect={select}
                head={
                    <div className={cn(denseHeadCls, columns)}>
                        <div>{t('inventory.roasted.col.name')}</div>
                        {!selected && <div>{t('inventory.roasted.col.type')}</div>}
                        <div className="text-right">{t('inventory.roasted.col.stock')} (kg)</div>
                    </div>
                }
            >
                {isLoading ? (
                    <div className="py-12 text-center text-[13px] text-muted">{t('beans.loading')}</div>
                ) : rows.length === 0 ? (
                    <div className="px-5 py-10 text-center text-[13px] text-muted">
                        {t(state.hasStock ? 'inventory.roasted.noMatch' : 'inventory.roasted.empty')}
                    </div>
                ) : (
                    rows.map((row) => (
                        <div
                            key={row.key}
                            data-row-id={row.key}
                            data-selected={selected?.key === row.key}
                            onClick={() => select(selected?.key === row.key ? null : row.key)}
                            className={cn(denseRowCls, columns)}
                        >
                            <div className="flex min-w-0 items-baseline gap-2" title={row.name}>
                                <span className="truncate font-medium">{row.name}</span>
                                {row.hasEstimate && !selected && (
                                    <span className="shrink-0 text-xs text-warning">
                                        {t('inventory.roasted.estimateBadge')}
                                    </span>
                                )}
                            </div>
                            {!selected && (
                                <div className="text-muted">
                                    {t(row.blendId ? 'inventory.roasted.blendBadge' : 'inventory.roasted.singleBadge')}
                                </div>
                            )}
                            <div className={cn('text-right', (row.grams ?? 0) < 0 && 'text-danger')}>
                                {row.grams === undefined ? '—' : formatKg(row.grams)}
                            </div>
                        </div>
                    ))
                )}
            </DenseList>
        </InspectorLayout>
    );
};
