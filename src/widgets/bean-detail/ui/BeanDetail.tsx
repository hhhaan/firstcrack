import { type StockSummary, useBeanStockEvents } from '@entities/bean-stock-event';
import { useBlendNamesUsingBean } from '@entities/blend';
import { cn } from '@shared/lib/cn';
import { dayText, eventDayText } from '@shared/lib/day-text';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { currencySymbol, formatAmount, formatKg } from '@shared/lib/format';
import { isOptimisticId } from '@shared/lib/optimistic-id';
import { Button } from '@shared/ui/Button';
import { DangerDeleteConfirmModal } from '@shared/ui/DangerDeleteConfirmModal';
import { InspectorFacts, InspectorHeader, InspectorSection } from '@shared/ui/Inspector';
import { type RowAction, RowActionMenu } from '@shared/ui/RowActionMenu';
import { type BeanRow, beanOriginText } from '@widgets/bean-list/model/rows';
import { addDays } from 'date-fns';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BeanDeleteBlockedModal } from './BeanDeleteBlockedModal';
import { AdjustForm, RestockForm } from './StockForms';
import { StockHistory } from './StockHistory';

interface BeanDetailProps {
    row: BeanRow;
    summary: StockSummary | undefined;
    /** Green grams roasted in the last 28 days. */
    usedGrams: number;
    hidden: boolean;
    onToggleHidden: () => void;
    onEdit: () => void;
    onStartRoast: () => void;
    onDelete: (id: string) => void;
    onRestore: (id: string) => void;
    onClose: () => void;
}

/** Side panel of one bean. Mount it with `key={bean.id}` so a half-typed form never moves to another bean. */
export const BeanDetail = ({
    row,
    summary,
    usedGrams,
    hidden,
    onToggleHidden,
    onEdit,
    onStartRoast,
    onDelete,
    onRestore,
    onClose,
}: BeanDetailProps) => {
    const { bean, asset, daysLeft, outlook } = row;
    const { t, i18n } = useTranslation();
    const panelRef = useRef<HTMLDivElement>(null);
    const [form, setForm] = useState<'restock' | 'adjust' | null>(null);
    const [confirming, setConfirming] = useState(false);
    const { data: events = EMPTY_ARRAY } = useBeanStockEvents(bean.id);
    // remove_bean refuses a bean that an active blend still uses; ask first so the user sees which blends.
    const usage = useBlendNamesUsingBean(bean.id, { enabled: confirming });
    const deleteGate = usage.isError
        ? 'failed'
        : usage.isFetching || !usage.data
          ? 'checking'
          : usage.data.length > 0
            ? 'blocked'
            : 'allowed';

    const locked = isOptimisticId(bean.id);
    const archived = bean.archived_at != null;
    const stockKnown = summary !== undefined;
    const currentGrams = summary?.currentGrams ?? 0;
    const reservedGrams = summary?.reservedGrams ?? 0;
    const currency = currencySymbol(i18n.language);

    const closeForm = () => {
        setForm(null);
        // The focused field is gone; keep focus in the panel so Escape still closes it.
        panelRef.current?.focus();
    };

    const outlookText = () => {
        if (outlook === 'unknown') return null;
        if (outlook === 'days') {
            return t('beanDetail.outlook.runsOut', {
                date: dayText(addDays(new Date(), daysLeft ?? 0), i18n.language),
            });
        }
        return t(`beanDetail.outlook.${outlook}`, { kg: formatKg(-currentGrams) });
    };

    const actions: RowAction[] = [
        { label: t('beanDetail.menu.edit'), onSelect: onEdit, disabled: locked },
        { label: t('beanDetail.menu.adjust'), onSelect: () => setForm('adjust'), disabled: locked || !stockKnown },
        ...(archived
            ? [{ label: t('catalog.unarchive'), onSelect: () => onRestore(bean.id) }]
            : [
                  {
                      label: t(hidden ? 'beanDetail.menu.unhide' : 'beanDetail.menu.hide'),
                      onSelect: onToggleHidden,
                      disabled: locked,
                  },
                  {
                      label: t('common.delete'),
                      onSelect: () => setConfirming(true),
                      tone: 'danger' as const,
                      disabled: locked,
                  },
              ]),
    ];

    const lastPurchase = events.find((event) => event.event_type === 'purchase')?.created_at;
    const received = lastPurchase ?? (bean.purchase_date ? `${bean.purchase_date}T00:00:00` : null);

    return (
        <div ref={panelRef} tabIndex={-1} className="outline-none">
            {confirming && (deleteGate === 'failed' || deleteGate === 'blocked') && (
                <BeanDeleteBlockedModal
                    title={t(
                        deleteGate === 'failed' ? 'deleteBeanModal.checkFailedTitle' : 'deleteBeanModal.blockedTitle',
                    )}
                    description={
                        deleteGate === 'failed'
                            ? t('deleteBeanModal.checkFailedDescription')
                            : t('deleteBeanModal.blockedDescription', {
                                  name: bean.name,
                                  names: usage.data?.join(', '),
                              })
                    }
                    closeLabel={t('deleteBeanModal.close')}
                    onClose={() => setConfirming(false)}
                />
            )}
            <DangerDeleteConfirmModal
                open={confirming && (deleteGate === 'checking' || deleteGate === 'allowed')}
                titleId="delete-bean-modal-title"
                title={t('deleteBeanModal.title')}
                description={t('deleteBeanModal.description', { name: bean.name })}
                warning={
                    currentGrams !== 0 ? (
                        <p className="mb-5.5 text-sm leading-[1.6] text-danger">
                            {t('deleteBeanModal.stockWarning', { kg: formatKg(currentGrams) })}
                        </p>
                    ) : null
                }
                cancelLabel={t('deleteBeanModal.cancel')}
                confirmLabel={t('deleteBeanModal.confirm')}
                pendingLabel={t('deleteBeanModal.checking')}
                isLoading={deleteGate === 'checking'}
                onClose={() => setConfirming(false)}
                onConfirm={() => {
                    onDelete(bean.id);
                    setConfirming(false);
                }}
            />

            <InspectorHeader
                title={bean.name}
                actions={<RowActionMenu label={t('common.more')} actions={actions} />}
                onClose={onClose}
            />
            <div
                data-testid="bean-current-stock"
                className={cn(
                    'mt-4 text-3xl leading-9 tabular-nums',
                    currentGrams < 0 ? 'text-danger' : 'text-primary',
                )}
            >
                {stockKnown ? formatKg(currentGrams) : '—'}
                <span className="ml-1 text-sm text-muted">kg</span>
            </div>
            <p className="mt-1 text-secondary">{outlookText()}</p>

            {form === 'restock' && <RestockForm bean={bean} onClose={closeForm} />}
            {form === 'adjust' && <AdjustForm bean={bean} currentGrams={currentGrams} onClose={closeForm} />}
            {form === null && (
                <div className="mt-4 grid grid-cols-2 gap-2">
                    <Button size="sm" variant="secondary" disabled={locked} onClick={() => setForm('restock')}>
                        {t('beanDetail.restock')}
                    </Button>
                    <Button size="sm" variant="secondary" disabled={locked} onClick={onStartRoast}>
                        {t('beanDetail.startRoast')}
                    </Button>
                </div>
            )}

            <div className="mt-5">
                <InspectorFacts
                    facts={[
                        { label: t('beanDetail.used28'), value: usedGrams > 0 && `${formatKg(usedGrams)} kg` },
                        {
                            label: t('beanDetail.reserved28'),
                            value: reservedGrams > 0 && `${formatKg(reservedGrams)} kg`,
                        },
                        {
                            label: t('beanDetail.afterReserved'),
                            value: reservedGrams > 0 && `${formatKg(currentGrams - reservedGrams)} kg`,
                            danger: currentGrams < reservedGrams,
                        },
                        {
                            label: t('beanDetail.avgCost'),
                            value:
                                asset?.unitCostPerKg != null &&
                                `${currency}${formatAmount(asset.unitCostPerKg, i18n.language)} /kg`,
                        },
                    ]}
                />
            </div>

            {stockKnown && <StockHistory events={events} currentGrams={currentGrams} />}

            <InspectorSection title={t('beanDetail.about')}>
                <InspectorFacts
                    facts={[
                        { label: t('beanDetail.origin'), value: beanOriginText(bean) },
                        { label: t('beanDetail.region'), value: bean.region },
                        { label: t('beanDetail.vendor'), value: bean.vendor },
                        { label: t('beanDetail.farm'), value: bean.farm },
                        {
                            label: t('beanDetail.altitude'),
                            value: bean.altitude_masl && `${bean.altitude_masl.toLocaleString(i18n.language)} masl`,
                        },
                        { label: t('beanDetail.variety'), value: bean.variety },
                        { label: t('beanDetail.tastingNotes'), value: bean.tasting_notes },
                        { label: t('beanDetail.received'), value: received && eventDayText(received, i18n.language) },
                    ]}
                />
            </InspectorSection>
        </div>
    );
};
