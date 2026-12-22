import { useBeans } from '@entities/bean';
import { useRoastingRequirements } from '@entities/order';
import { useActiveWorkspace } from '@entities/organization';
import { PackagingModal } from '@features/packaging-work-order';
import { ProductionPlanModal, plannedSurplus } from '@features/production-plan';
import { cn } from '@shared/lib/cn';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { Button } from '@shared/ui/Button';
import { Card } from '@shared/ui/Card';
import { capsLabelCls } from '@shared/ui/form-styles';
import { Skeleton } from '@shared/ui/Skeleton';
import { AlertTriangle, CalendarPlus, Flame, Package } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';

type BeanRow = { beanId: string; greenNeeded: number; plannedRoasted: number; greenAvailable: number };

const kg = (grams: number) => `${(grams / 1000).toFixed(2)} kg`;

/** What to roast to cover unfulfilled paid orders, and the entry to plan it on the schedule. */
export const RoastingRequirementsCard = () => {
    const { t } = useTranslation();
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const { data: req, isLoading } = useRoastingRequirements(userId);
    const { data: beans = EMPTY_ARRAY } = useBeans(userId);
    const [planOpen, setPlanOpen] = useState(false);
    const [packOpen, setPackOpen] = useState(false);

    const beanName = useMemo(() => {
        const map = new Map(beans.map((b) => [b.id, b.name]));
        return (id: string) => map.get(id) ?? id.slice(0, 8);
    }, [beans]);

    // The RPC emits one row per (bean, profile) and joins the bean's whole stock onto each.
    // Sum the need per bean; every row carries the same stock, so one is enough.
    const beanRows = useMemo(() => {
        const byBean = new Map<string, BeanRow>();
        for (const row of req?.beans ?? []) {
            const planned = row.planned_roasted_grams ?? 0;
            if (row.green_grams_needed <= 0 && planned <= 0) continue;
            const merged = byBean.get(row.bean_id);
            if (merged) {
                merged.greenNeeded += Math.max(0, row.green_grams_needed);
                merged.plannedRoasted += planned;
            } else {
                byBean.set(row.bean_id, {
                    beanId: row.bean_id,
                    greenNeeded: Math.max(0, row.green_grams_needed),
                    plannedRoasted: planned,
                    greenAvailable: row.green_available,
                });
            }
        }
        return [...byBean.values()];
    }, [req?.beans]);

    const canPlan = (req?.beans ?? []).some((row) => row.roasted_grams_needed > 0 && row.green_grams_needed > 0);
    const unmapped = req?.unmapped?.lines ?? 0;
    const surplus = useMemo(() => plannedSurplus(req), [req]);

    return (
        <Card padding="md">
            <div className="mb-4 flex items-center gap-2">
                <Flame size={16} className="text-primary" />
                <h3 className="text-sm font-semibold text-primary">{t('orders.requirements.title')}</h3>
                <Button
                    size="sm"
                    variant="secondary"
                    className="ml-auto gap-1.5"
                    disabled={!canPlan}
                    onClick={() => setPlanOpen(true)}
                >
                    <CalendarPlus size={14} />
                    {t('orders.requirements.plan')}
                </Button>
                <Button size="sm" variant="secondary" className="gap-1.5" onClick={() => setPackOpen(true)}>
                    <Package size={14} />
                    {t('orders.packaging.open')}
                </Button>
            </div>

            {unmapped > 0 ? (
                <p className="mb-3 flex items-center gap-1.5 text-xs text-warning">
                    <AlertTriangle size={13} className="shrink-0" />
                    {t('orders.requirements.unmapped', { count: unmapped })}
                </p>
            ) : null}

            {isLoading ? (
                <div className="space-y-3" role="status" aria-busy="true">
                    {Array.from({ length: 3 }, (_, i) => (
                        <div key={i} className="flex items-center justify-between gap-4">
                            <Skeleton width="30%" height={14} borderRadius="4px" />
                            <Skeleton width={64} height={14} borderRadius="4px" />
                            <Skeleton width={64} height={14} borderRadius="4px" />
                        </div>
                    ))}
                </div>
            ) : beanRows.length === 0 ? (
                <p className="text-[13px] text-muted">{t('orders.requirements.empty')}</p>
            ) : (
                <table className="w-full border-collapse text-left">
                    <thead>
                        <tr className="border-b border-border-subtle">
                            <th className={cn(capsLabelCls, 'pb-2')}>{t('orders.requirements.bean')}</th>
                            <th className={cn(capsLabelCls, 'pb-2 text-right')}>{t('orders.requirements.green')}</th>
                            <th className={cn(capsLabelCls, 'pb-2 text-right')}>{t('orders.requirements.planned')}</th>
                            <th className={cn(capsLabelCls, 'pb-2 text-right')}>
                                {t('orders.requirements.available')}
                            </th>
                        </tr>
                    </thead>
                    <tbody>
                        {beanRows.map((b) => {
                            const short = b.greenNeeded > b.greenAvailable;
                            return (
                                <tr key={b.beanId} className="border-b border-border-subtle last:border-0">
                                    <td className="py-2.5 text-[13px] font-medium text-primary">
                                        {beanName(b.beanId)}
                                    </td>
                                    <td className="py-2.5 text-right font-mono text-[13px] text-secondary">
                                        {kg(b.greenNeeded)}
                                    </td>
                                    <td className="py-2.5 text-right font-mono text-[13px] text-muted">
                                        {b.plannedRoasted > 0 ? kg(b.plannedRoasted) : '—'}
                                    </td>
                                    <td
                                        className={`py-2.5 text-right font-mono text-[13px] ${short ? 'text-danger' : 'text-secondary'}`}
                                    >
                                        {kg(b.greenAvailable)}
                                    </td>
                                </tr>
                            );
                        })}
                    </tbody>
                </table>
            )}

            {surplus.length > 0 ? (
                <p className="mt-3 text-xs text-muted">
                    {t('orders.requirements.surplus', {
                        list: surplus.map((s) => `${beanName(s.beanId)} ${kg(s.grams)}`).join(', '),
                    })}
                </p>
            ) : null}

            <ProductionPlanModal open={planOpen} onClose={() => setPlanOpen(false)} />
            <PackagingModal open={packOpen} onClose={() => setPackOpen(false)} userId={userId} />
        </Card>
    );
};
