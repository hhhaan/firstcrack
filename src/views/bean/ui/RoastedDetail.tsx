import { runningBalances } from '@entities/bean-stock-event';
import type { RoastedStockEvent } from '@entities/roasted-stock-event';
import { InlineAdjustForm } from '@features/adjust-stock';
import { cn } from '@shared/lib/cn';
import { formatKg } from '@shared/lib/format';
import { Button } from '@shared/ui/Button';
import { InspectorHeader } from '@shared/ui/Inspector';
import { LedgerHistory } from '@shared/ui/LedgerHistory';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RoastedRow } from '../model/useRoastedInventory';

/** The history query loads this many rows across all items, so a full page may hide older ones. */
const HISTORY_LIMIT = 200;

interface RoastedDetailProps {
    row: RoastedRow;
    events: RoastedStockEvent[];
    historyFailed: boolean;
    startAdjusting: boolean;
    onClose: () => void;
}

/** Side panel of one roasted stock item. Mount it with a new key per selection. */
export const RoastedDetail = ({ row, events, historyFailed, startAdjusting, onClose }: RoastedDetailProps) => {
    const { t } = useTranslation();
    const panelRef = useRef<HTMLDivElement>(null);
    const [adjusting, setAdjusting] = useState(startAdjusting);
    const own = events.filter((e) => (row.blendId ? e.blend_id === row.blendId : e.bean_id === row.beanId));
    const balances = row.grams === undefined ? null : runningBalances(own, row.grams);

    return (
        <div ref={panelRef} tabIndex={-1} className="outline-none">
            <InspectorHeader title={row.name} onClose={onClose} />
            <div
                className={cn(
                    'mt-4 text-3xl leading-9 tabular-nums text-primary',
                    (row.grams ?? 0) < 0 && 'text-danger',
                )}
            >
                {row.grams === undefined ? '—' : formatKg(row.grams)}
                <span className="ml-1 text-sm text-muted">kg</span>
            </div>
            <p className="mt-1 text-secondary">
                {t(row.blendId ? 'inventory.roasted.blendBadge' : 'inventory.roasted.singleBadge')}
                {row.hasEstimate && ` · ${t('inventory.roasted.estimateBadge')}`}
            </p>

            {adjusting ? (
                <InlineAdjustForm
                    target={{ kind: 'roasted', beanId: row.beanId, blendId: row.blendId }}
                    current={row.grams}
                    onClose={() => {
                        setAdjusting(false);
                        // The focused field is gone; keep focus in the panel so Escape still closes it.
                        panelRef.current?.focus();
                    }}
                />
            ) : (
                <Button size="sm" variant="secondary" className="mt-4 w-full" onClick={() => setAdjusting(true)}>
                    {t('beanDetail.menu.adjust')}
                </Button>
            )}

            {historyFailed ? (
                <p className="mt-5 text-warning">{t('inventory.stockLoad.historyError')}</p>
            ) : (
                <LedgerHistory
                    format={formatKg}
                    partial={events.length >= HISTORY_LIMIT}
                    rows={own.map((e, i) => ({
                        id: e.id,
                        createdAt: e.created_at,
                        label: t(`inventory.event.${e.event_type}`, { defaultValue: e.event_type }),
                        delta: e.delta_grams,
                        balance: balances?.[i] ?? null,
                        note: e.note,
                    }))}
                />
            )}
        </div>
    );
};
