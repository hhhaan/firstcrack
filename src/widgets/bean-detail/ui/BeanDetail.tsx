import { getStatus, processColor, stockBarClass, stockLevelPct } from '@entities/bean/lib';
import { type BeanAssetLine, useBeanStockEvents, useBeanStockSummary } from '@entities/bean-stock-event';
import { useBlendNamesUsingBean } from '@entities/blend';
import { cn } from '@shared/lib/cn';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { currencySymbol, formatAmount } from '@shared/lib/format';
import { isOptimisticId } from '@shared/lib/optimistic-id';
import type { Bean } from '@shared/types/database.types';
import { Badge } from '@shared/ui/Badge';
import { Button } from '@shared/ui/Button';
import { Card } from '@shared/ui/Card';
import { DangerDeleteConfirmModal } from '@shared/ui/DangerDeleteConfirmModal';
import { capsLabelCls } from '@shared/ui/form-styles';
import { IconButton } from '@shared/ui/IconButton';
import { ArchiveRestore, ArrowDownLeft, ArrowUpRight, ChevronDown, ChevronUp, Edit3, Trash2 } from 'lucide-react';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { BeanDeleteBlockedModal } from './BeanDeleteBlockedModal';

const EVENT_TYPE_LABEL_KEY: Record<string, string> = {
    purchase: 'beanDetail.stockHistory.purchase',
    roast: 'beanDetail.stockHistory.roast',
    write_off: 'beanDetail.stockHistory.writeOff',
};

interface BeanDetailProps {
    bean: Bean | null;
    hasAny: boolean;
    isLoading: boolean;
    assetLine?: BeanAssetLine | null;
    onEdit: (bean: Bean) => void;
    onRestock: (id: string) => void;
    onStartRoast: () => void;
    onDelete: (id: string) => void;
    onRestore: (id: string) => void;
}

const Skeleton = () => (
    <Card padding="lg">
        <div className="mb-6">
            <div className="w-50 h-8 rounded-lg bg-surface mb-2.5 animate-pulse" />
            <div className="flex gap-1.5">
                <div className="w-15 h-5.5 rounded-full bg-surface animate-pulse" />
                <div className="w-20 h-5.5 rounded-full bg-surface animate-pulse" />
            </div>
        </div>
        <div className="grid grid-cols-2 gap-4 mb-6">
            {Array.from({ length: 6 }).map((_, i) => (
                <div key={i}>
                    <div className="w-12.5 h-2.5 rounded bg-surface mb-1.5 animate-pulse" />
                    <div className="w-25 h-3.5 rounded-md bg-surface animate-pulse" />
                </div>
            ))}
        </div>
        <div className="h-1.5 rounded-full bg-surface mb-6 animate-pulse" />
        <div className="flex gap-2.5">
            <div className="flex-1 h-10 rounded-full bg-surface animate-pulse" />
            <div className="flex-1 h-10 rounded-full bg-surface animate-pulse" />
        </div>
    </Card>
);

const Empty = ({ hasAny }: { hasAny: boolean }) => {
    const { t } = useTranslation();
    return (
        <Card padding="xl" className="flex items-center justify-center text-sm text-muted tracking-[0.14px]">
            {hasAny ? t('beanDetail.empty.select') : t('beanDetail.empty.addFirst')}
        </Card>
    );
};

export const BeanDetail = ({
    bean,
    hasAny,
    isLoading,
    assetLine = null,
    onEdit,
    onRestock,
    onStartRoast,
    onDelete,
    onRestore,
}: BeanDetailProps) => {
    const { t, i18n } = useTranslation();
    const [confirming, setConfirming] = useState(false);
    const historyId = useId();
    const [history, setHistory] = useState({ beanId: bean?.id, expanded: false });
    if (history.beanId !== bean?.id) setHistory({ beanId: bean?.id, expanded: false });
    const { data: summary } = useBeanStockSummary(bean?.id ?? '');
    const { data: events = EMPTY_ARRAY } = useBeanStockEvents(bean?.id ?? '');
    // remove_bean refuses a bean that an active blend still uses; ask first so the user sees which blends.
    const usage = useBlendNamesUsingBean(bean?.id ?? '', { enabled: confirming });
    const deleteGate = usage.isError
        ? 'failed'
        : usage.data === undefined || usage.isFetching
          ? 'checking'
          : usage.data.length > 0
            ? 'blocked'
            : 'allowed';

    if (isLoading) return <Skeleton />;
    if (!bean) return <Empty hasAny={hasAny} />;

    const actionsLocked = isOptimisticId(bean.id);
    const archived = bean.archived_at != null;

    const currentGrams = summary?.currentGrams ?? 0;
    const effectiveGrams = summary?.effectiveGrams ?? 0;
    const currentStockKg = (currentGrams / 1000).toFixed(2);
    const stockStatus = getStatus(currentGrams, bean.low_stock_threshold_grams);
    const stockPct = stockLevelPct(currentGrams, bean.capacity_grams);

    const cur = currencySymbol(i18n.language);
    const unitCostLabel =
        assetLine?.unitCostPerKg != null ? `${cur}${formatAmount(assetLine.unitCostPerKg, i18n.language)}/kg` : '—';
    const assetValueLabel =
        assetLine?.assetValue != null
            ? `${cur}${formatAmount(assetLine.assetValue, i18n.language)}`
            : assetLine?.costSource === 'none'
              ? t('inventoryAsset.missingCost')
              : '—';

    return (
        <>
            {confirming && deleteGate === 'failed' && (
                <BeanDeleteBlockedModal
                    title={t('deleteBeanModal.checkFailedTitle')}
                    description={t('deleteBeanModal.checkFailedDescription')}
                    closeLabel={t('deleteBeanModal.close')}
                    onClose={() => setConfirming(false)}
                />
            )}
            {confirming && deleteGate === 'blocked' && (
                <BeanDeleteBlockedModal
                    title={t('deleteBeanModal.blockedTitle')}
                    description={t('deleteBeanModal.blockedDescription', {
                        name: bean.name,
                        names: usage.data?.join(', '),
                    })}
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
                    summary && currentGrams !== 0 ? (
                        <p className="mb-5.5 text-sm leading-[1.6] text-(--color-phase-danger)">
                            {t('deleteBeanModal.stockWarning', { kg: currentStockKg })}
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
            <Card padding="lg" className="h-fit relative">
                <div className="absolute top-6 right-6 flex gap-2 z-2">
                    <IconButton disabled={actionsLocked} onClick={() => onEdit(bean)} variant="surface" size="lg">
                        <Edit3 size={16} />
                    </IconButton>
                    {archived ? (
                        <IconButton
                            onClick={() => onRestore(bean.id)}
                            aria-label={t('catalog.unarchive')}
                            title={t('catalog.unarchive')}
                            variant="surface"
                            size="lg"
                        >
                            <ArchiveRestore size={16} />
                        </IconButton>
                    ) : (
                        <IconButton
                            disabled={actionsLocked}
                            onClick={() => setConfirming(true)}
                            variant="surface"
                            size="lg"
                            tone="danger"
                        >
                            <Trash2 size={16} />
                        </IconButton>
                    )}
                </div>

                <div className="mb-6 pr-10">
                    <h2 className="font-heading text-3xl font-normal leading-9 text-primary tracking-[0.24px] mb-1">
                        {bean.name}
                    </h2>
                    <div className="flex gap-1.5">
                        {archived && (
                            <Badge tone="neutral" className="text-xs px-2.25">
                                {t('catalog.archived')}
                            </Badge>
                        )}
                        {bean.process && (
                            <Badge
                                className="text-xs px-2.25"
                                color={processColor[bean.process]?.color ?? 'var(--color-secondary)'}
                                bg={processColor[bean.process]?.bg ?? 'var(--color-surface)'}
                            >
                                {bean.process}
                            </Badge>
                        )}
                        {bean.variety && (
                            <Badge tone="neutral" className="text-xs px-2.25">
                                {bean.variety}
                            </Badge>
                        )}
                    </div>
                </div>

                <div className="grid grid-cols-2 gap-4 mb-6">
                    {[
                        { label: t('beanDetail.origin'), value: bean.origin ?? '—' },
                        { label: t('beanDetail.region'), value: bean.region ?? '—' },
                        { label: t('beanDetail.farm'), value: bean.farm ?? '—' },
                        {
                            label: t('beanDetail.altitude'),
                            value: bean.altitude_masl ? `${bean.altitude_masl.toLocaleString()} masl` : '—',
                        },
                        { label: t('beanDetail.vendor'), value: bean.vendor ?? '—' },
                        { label: t('beanDetail.received'), value: bean.purchase_date ?? '—' },
                        {
                            label: t('beanDetail.currentStock'),
                            value: `${currentStockKg}kg`,
                            testId: 'bean-current-stock',
                        },
                        {
                            label: t('beanDetail.effective'),
                            value: `${(effectiveGrams / 1000).toFixed(2)}kg`,
                        },
                        {
                            label: t('inventoryAsset.avgCost'),
                            value: unitCostLabel,
                            hint:
                                assetLine?.costSource === 'master'
                                    ? t('inventoryAsset.masterFallbackHint')
                                    : assetLine?.costSource === 'none' && (assetLine.valuedGrams ?? 0) > 0
                                      ? t('inventoryAsset.missingCostHint')
                                      : undefined,
                        },
                        {
                            label: t('inventoryAsset.stockValue'),
                            value: assetValueLabel,
                        },
                    ].map(
                        ({
                            label,
                            value,
                            hint,
                            testId,
                        }: {
                            label: string;
                            value: string;
                            hint?: string;
                            testId?: string;
                        }) => (
                            <div key={label} data-testid={testId}>
                                <div className={cn(capsLabelCls, 'mb-0.75')}>{label}</div>
                                <div className="text-sm font-medium text-primary tracking-[0.14px]">{value}</div>
                                {hint && (
                                    <div className="text-[11px] text-muted tracking-[0.14px] mt-0.5 leading-snug">
                                        {hint}
                                    </div>
                                )}
                            </div>
                        ),
                    )}
                </div>

                {bean.tasting_notes && (
                    <div className="bg-surface-warm-solid rounded-lg px-4 py-3.5 mb-6">
                        <div className={cn(capsLabelCls, 'mb-2')}>{t('beanDetail.tastingNotes')}</div>
                        <div className="flex gap-1.5 flex-wrap">
                            {bean.tasting_notes.split(', ').map((note) => (
                                <Badge key={note} tone="soft" className="text-xs px-2.5 py-1">
                                    {note}
                                </Badge>
                            ))}
                        </div>
                    </div>
                )}

                <div className="mb-6">
                    <div className="flex justify-between mb-1.5">
                        <span className="text-xs font-medium text-secondary tracking-[0.14px]">
                            {t('beanDetail.stockLevel')}
                        </span>
                        <span className="text-xs text-muted font-mono">
                            {(currentGrams / 1000).toFixed(2)}kg / {(bean.capacity_grams / 1000).toFixed(2)}kg
                        </span>
                    </div>
                    <div className="h-1.5 bg-surface rounded-full overflow-hidden">
                        <div
                            className={`h-full rounded-full transition-[color,background-color,box-shadow,opacity] duration-500 ${stockBarClass[stockStatus]}`}
                            style={{
                                width: `${stockPct}%`,
                            }}
                        />
                    </div>
                </div>

                <div className="flex gap-2.5">
                    <Button
                        disabled={actionsLocked}
                        onClick={() => onRestock(bean.id)}
                        variant="secondary"
                        className="flex-1"
                    >
                        {t('beanDetail.restock')}
                    </Button>
                    <Button disabled={actionsLocked} onClick={onStartRoast} className="flex-1">
                        {t('beanDetail.startRoast')}
                    </Button>
                </div>

                <div className="mt-6 space-y-3">
                    <div className="flex items-center justify-between">
                        <p className="text-xs font-medium text-gray-500">{t('beanDetail.stockHistory.title')}</p>
                        {events.length > 3 && (
                            <IconButton
                                size="sm"
                                aria-label={t(`beanDetail.stockHistory.${history.expanded ? 'showLess' : 'showMore'}`)}
                                aria-expanded={history.expanded}
                                aria-controls={historyId}
                                onClick={() => setHistory({ beanId: bean.id, expanded: !history.expanded })}
                            >
                                {history.expanded ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                            </IconButton>
                        )}
                    </div>
                    {events.length === 0 && (
                        <p className="text-xs text-gray-300">{t('beanDetail.stockHistory.empty')}</p>
                    )}
                    {events.length > 0 && (
                        <div id={historyId} className="space-y-3">
                            {(history.expanded ? events : events.slice(0, 3)).map((ev) => (
                                <div key={ev.id} className="flex items-start gap-3 text-xs">
                                    {ev.delta_grams > 0 ? (
                                        <ArrowDownLeft
                                            size={14}
                                            className="mt-px shrink-0 text-slate-500"
                                            aria-hidden="true"
                                        />
                                    ) : (
                                        <ArrowUpRight
                                            size={14}
                                            className="mt-px shrink-0 text-slate-500"
                                            aria-hidden="true"
                                        />
                                    )}
                                    <div className="flex-1">
                                        <span className="font-medium">
                                            {ev.delta_grams > 0 ? `+${ev.delta_grams}g` : `${ev.delta_grams}g`}
                                        </span>
                                        <span className="text-gray-400 ml-1">
                                            {t(
                                                EVENT_TYPE_LABEL_KEY[ev.event_type] ??
                                                    'beanDetail.stockHistory.adjustment',
                                            )}
                                        </span>
                                        {ev.note && <span className="text-gray-400 ml-1">— {ev.note}</span>}
                                    </div>
                                    <span className="text-gray-300 whitespace-nowrap">
                                        {new Date(ev.created_at).toLocaleDateString(i18n.language)}
                                    </span>
                                </div>
                            ))}
                        </div>
                    )}
                </div>
            </Card>
        </>
    );
};
