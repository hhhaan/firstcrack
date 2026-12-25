import type { StockSummary } from '@entities/bean-stock-event';
import type { BlendWithComponents } from '@entities/blend';
import type { BlendRoastableResult } from '@shared/lib/blend-stock';
import { cn } from '@shared/lib/cn';
import { formatKg } from '@shared/lib/format';
import { DangerDeleteConfirmModal } from '@shared/ui/DangerDeleteConfirmModal';
import { InspectorHeader, InspectorSection } from '@shared/ui/Inspector';
import { RowActionMenu } from '@shared/ui/RowActionMenu';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';

export type BlendDetailProps = {
    blend: BlendWithComponents;
    roastable: BlendRoastableResult;
    stockSummaries: Record<string, StockSummary>;
    /** Roasted stock booked to this blend; null = unknown, so no warning. */
    roastedGrams: number | null;
    onEdit: (blend: BlendWithComponents) => void;
    onDelete: (id: string) => void;
    onRestore: (id: string) => void;
    onClose: () => void;
};

/** Side panel of one blend. Mount it with `key={blend.id}`. */
export const BlendDetail = ({
    blend,
    roastable,
    stockSummaries,
    roastedGrams,
    onEdit,
    onDelete,
    onRestore,
    onClose,
}: BlendDetailProps) => {
    const { t } = useTranslation();
    const [confirming, setConfirming] = useState(false);
    const canRoast = roastable.maxGrams > 0;

    return (
        <div>
            <DangerDeleteConfirmModal
                open={confirming}
                titleId="delete-blend-modal-title"
                title={t('beans.blend.deleteConfirm.title')}
                description={t('beans.blend.deleteConfirm.description', { name: blend.name })}
                warning={
                    roastedGrams != null && roastedGrams !== 0 ? (
                        <p className="mb-5.5 text-sm leading-[1.6] text-danger">
                            {t('beans.blend.deleteConfirm.stockWarning', { kg: formatKg(roastedGrams) })}
                        </p>
                    ) : null
                }
                cancelLabel={t('beans.blend.deleteConfirm.cancel')}
                confirmLabel={t('beans.blend.deleteConfirm.confirm')}
                onClose={() => setConfirming(false)}
                onConfirm={() => {
                    setConfirming(false);
                    onDelete(blend.id);
                }}
            />
            <InspectorHeader
                title={blend.name}
                actions={
                    <RowActionMenu
                        label={t('common.more')}
                        actions={[
                            { label: t('beans.blend.modal.titleEdit'), onSelect: () => onEdit(blend) },
                            blend.archived_at != null
                                ? { label: t('catalog.unarchive'), onSelect: () => onRestore(blend.id) }
                                : {
                                      label: t('common.delete'),
                                      onSelect: () => setConfirming(true),
                                      tone: 'danger',
                                  },
                        ]}
                    />
                }
                onClose={onClose}
            />
            <div className="mt-4 text-3xl leading-9 tabular-nums text-primary">
                {formatKg(roastable.maxGrams)}
                <span className="ml-1 text-sm text-muted">kg</span>
            </div>
            <p className="mt-1 text-secondary">{t(canRoast ? 'beans.blend.roastableNow' : 'beans.blend.noStock')}</p>

            <InspectorSection title={t('beans.blend.composition')}>
                <div className="grid gap-3">
                    {blend.blend_components.map((component) => {
                        const left = stockSummaries[component.bean_id]?.effectiveGrams ?? 0;
                        const mark = canRoast
                            ? component.bean_id === roastable.limitingBeanId && t('beans.blend.runsOutFirst')
                            : left <= 0 && t('beans.blend.shortBean');
                        return (
                            <div
                                key={component.id}
                                className="grid grid-cols-[minmax(0,1fr)_auto] gap-x-3 gap-y-0.5 tabular-nums"
                            >
                                <span className="font-medium text-primary">{component.beans.name}</span>
                                <span className="text-right">{component.ratio_pct}%</span>
                                <span className={cn('text-xs', left < 0 ? 'text-danger' : 'text-muted')}>
                                    {t('beans.blend.left', { kg: formatKg(left) })}
                                </span>
                                <span className="text-right text-xs text-secondary">{mark}</span>
                            </div>
                        );
                    })}
                </div>
            </InspectorSection>

            {blend.description && (
                <InspectorSection title={t('beans.blend.description')}>
                    <p className="whitespace-pre-line text-primary">{blend.description}</p>
                </InspectorSection>
            )}
        </div>
    );
};
