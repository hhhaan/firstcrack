import { useBeans } from '@entities/bean';
import { useRoastingRequirements } from '@entities/order';
import { useActiveWorkspace } from '@entities/organization';
import { orderProductionPlanErrorCode, useCreateOrderProductionPlan } from '@entities/plan';
import { useRoastProfiles } from '@entities/roast-profile';
import { zodResolver } from '@hookform/resolvers/zod';
import { cn } from '@shared/lib/cn';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { createPayloadOpIdSlot } from '@shared/lib/payload-op-id';
import { splitOutputGrams } from '@shared/lib/production-batches';
import { useToastStore } from '@shared/store/toast';
import {
    capsLabelCls,
    checkboxCls,
    formErrorBoxCls,
    formErrorCls,
    inputCls,
    inputSmCls,
    labelCls,
    modalHeaderChrome,
} from '@shared/ui/form-styles';
import { ModalFooter } from '@shared/ui/modal-shell/ModalFooter';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { format } from 'date-fns';
import { AlertTriangle } from 'lucide-react';
import { useMemo, useState } from 'react';
import { useForm, useWatch } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { buildPlanDraft, type PlanDraftGroup } from '../lib/build-plan-draft';
import { buildProductionPlanSchema, type ProductionPlanForm, toFormGroups } from '../lib/schema';

type Props = { open: boolean; onClose: () => void };

const kg = (grams: number) => `${(grams / 1000).toFixed(2)} kg`;

/**
 * Mounts its body only while open: closing unmounts it, so every open starts from fresh
 * requirements, a new form and a new request id.
 */
export const ProductionPlanModal = ({ open, onClose }: Props) => {
    const { workspaceOwnerId: userId } = useActiveWorkspace();
    const { data: req, isLoading } = useRoastingRequirements(userId);
    const { data: profiles = EMPTY_ARRAY } = useRoastProfiles(userId);
    const draft = useMemo(() => {
        const batchKg = new Map(profiles.map((p) => [p.id, p.batch_size_kg]));
        return buildPlanDraft(req, { profileBatchKg: (id) => (id ? batchKg.get(id) : null) });
    }, [req, profiles]);

    if (!open || isLoading || !userId) return null;
    return (
        <ProductionPlanBody userId={userId} draft={draft} unmappedLines={req?.unmapped?.lines ?? 0} onClose={onClose} />
    );
};

type BodyProps = { userId: string; draft: PlanDraftGroup[]; unmappedLines: number; onClose: () => void };

const ProductionPlanBody = ({ userId, draft, unmappedLines, onClose }: BodyProps) => {
    const { t } = useTranslation();
    const { data: beans = EMPTY_ARRAY } = useBeans(userId);
    const { data: profiles = EMPTY_ARRAY } = useRoastProfiles(userId);
    const create = useCreateOrderProductionPlan(userId);
    const [opIds] = useState(createPayloadOpIdSlot);
    const [serverError, setServerError] = useState<string | null>(null);

    const schema = useMemo(() => buildProductionPlanSchema(t), [t]);
    const {
        register,
        handleSubmit,
        control,
        formState: { errors },
    } = useForm<ProductionPlanForm>({
        resolver: zodResolver(schema),
        defaultValues: { date: format(new Date(), 'yyyy-MM-dd'), groups: toFormGroups(draft) },
    });
    const groups = useWatch({ control, name: 'groups' });

    const beanName = useMemo(() => {
        const map = new Map(beans.map((b) => [b.id, b.name]));
        return (id: string) => map.get(id) ?? id.slice(0, 8);
    }, [beans]);
    const profileName = useMemo(() => {
        const map = new Map(profiles.map((p) => [p.id, p.name]));
        return (id: string | null) => (id ? (map.get(id) ?? null) : null);
    }, [profiles]);

    const onValid = async (values: ProductionPlanForm) => {
        setServerError(null);
        const batches = values.groups
            .filter((g) => g.include)
            .map((g) => ({
                bean_id: g.beanId,
                roast_profile_id: g.roastProfileId,
                batch_count: g.batchCount,
                batch_size_kg: g.batchSizeKg,
                yield_pct: g.yieldRatio,
                green_lot: g.greenLot,
            }));
        const requestId = opIds.idFor(JSON.stringify({ date: values.date, batches }));
        try {
            const result = await create.mutateAsync({ date: values.date, batches, requestId });
            opIds.clear();
            const slots = result.batches.reduce((sum, b) => sum + b.batch_count, 0);
            useToastStore
                .getState()
                .show(t('orders.productionPlan.created', { count: slots, date: result.plan_date }), 'success');
            onClose();
        } catch (e) {
            const code = orderProductionPlanErrorCode(e);
            // The mutation is silent, so this message is the one report.
            setServerError(code ? t(`orders.productionPlan.err.${code}`) : e instanceof Error ? e.message : String(e));
        }
    };

    const groupsError = (errors.groups as { message?: string } | undefined)?.message;
    const totalSlots = groups.reduce((sum, g) => sum + (g.include ? Number(g.batchCount) || 0 : 0), 0);

    return (
        <ModalShell onClose={onClose} labelledBy="production-plan-title" contentClassName={modalPanel.formXl}>
            <div className={modalHeaderChrome}>
                <ModalHeader
                    titleId="production-plan-title"
                    title={t('orders.productionPlan.title')}
                    subtitle={<p className="mt-1 text-[13px] text-muted">{t('orders.productionPlan.subtitle')}</p>}
                    onClose={onClose}
                    className="px-8 pt-6 pb-5"
                />
            </div>

            <form onSubmit={handleSubmit(onValid)} className="flex min-h-0 flex-1 flex-col overflow-hidden">
                <ModalScrollBody contentClassName="p-8 space-y-5">
                    <div className="max-w-[220px]">
                        <label htmlFor="production-plan-date" className={labelCls}>
                            {t('orders.productionPlan.date')}
                        </label>
                        <input id="production-plan-date" type="date" {...register('date')} className={inputCls} />
                        {errors.date?.message ? <p className={formErrorCls}>{errors.date.message}</p> : null}
                    </div>

                    {unmappedLines > 0 ? (
                        <div className="flex items-start gap-2 rounded-lg bg-warning-bg px-3 py-2 text-[13px] text-primary">
                            <AlertTriangle size={14} className="mt-0.5 shrink-0 text-warning" />
                            <span>{t('orders.productionPlan.unmapped', { count: unmappedLines })}</span>
                        </div>
                    ) : null}

                    {draft.length === 0 ? (
                        <p className="text-[13px] text-muted">{t('orders.productionPlan.empty')}</p>
                    ) : (
                        <table className="w-full border-collapse text-left">
                            <thead>
                                <tr className="border-b border-border-subtle">
                                    <th className="w-8 pb-2" aria-label={t('orders.productionPlan.include')} />
                                    <th className={cn(capsLabelCls, 'pb-2')}>{t('orders.requirements.bean')}</th>
                                    <th className={cn(capsLabelCls, 'pb-2 text-right')}>
                                        {t('orders.productionPlan.roastedNeed')}
                                    </th>
                                    <th className={cn(capsLabelCls, 'pb-2 text-right')}>
                                        {t('orders.productionPlan.greenNeed')}
                                    </th>
                                    <th className={cn(capsLabelCls, 'pb-2 pl-4')}>
                                        {t('orders.productionPlan.batches')}
                                    </th>
                                    <th className={cn(capsLabelCls, 'pb-2')}>{t('orders.productionPlan.greenLot')}</th>
                                    <th className={cn(capsLabelCls, 'pb-2 text-right')}>
                                        {t('orders.productionPlan.output')}
                                    </th>
                                </tr>
                            </thead>
                            <tbody>
                                {draft.map((g, idx) => {
                                    const current = groups[idx];
                                    const count = Number(current.batchCount) || 0;
                                    const size = Number(current.batchSizeKg) || 0;
                                    const output = splitOutputGrams(
                                        { batchCount: count, batchSizeKg: size },
                                        g.yieldRatio,
                                    );
                                    const rowError = errors.groups?.[idx]?.batchCount?.message;
                                    const profile = profileName(g.roastProfileId);
                                    return (
                                        <tr
                                            key={`${g.beanId}:${g.roastProfileId ?? ''}`}
                                            className="border-b border-border-subtle align-top last:border-0"
                                        >
                                            <td className="py-2.5">
                                                <input
                                                    type="checkbox"
                                                    {...register(`groups.${idx}.include`)}
                                                    className={checkboxCls}
                                                    aria-label={beanName(g.beanId)}
                                                />
                                            </td>
                                            <td className="py-2.5 text-[13px]">
                                                <div className="font-medium text-primary">{beanName(g.beanId)}</div>
                                                {profile ? <div className="text-muted">{profile}</div> : null}
                                            </td>
                                            <td className="py-2.5 text-right font-mono text-[13px] text-secondary">
                                                {kg(g.roastedNeededGrams)}
                                            </td>
                                            <td className="py-2.5 text-right font-mono text-[13px]">
                                                <div className="text-secondary">{kg(g.greenNeededGrams)}</div>
                                                <div className={g.greenShort ? 'text-danger' : 'text-muted'}>
                                                    {t('orders.productionPlan.inStock', {
                                                        value: kg(g.greenAvailableGrams),
                                                    })}
                                                </div>
                                            </td>
                                            <td className="py-2.5 pl-4">
                                                <div className="flex items-center gap-1.5 text-[13px] text-muted">
                                                    <input
                                                        type="number"
                                                        min={1}
                                                        step={1}
                                                        {...register(`groups.${idx}.batchCount`)}
                                                        className={cn(inputSmCls, 'w-14 text-right')}
                                                        aria-label={t('orders.productionPlan.batchCount')}
                                                    />
                                                    <span>×</span>
                                                    <input
                                                        type="number"
                                                        min={0.1}
                                                        step={0.1}
                                                        {...register(`groups.${idx}.batchSizeKg`)}
                                                        className={cn(inputSmCls, 'w-16 text-right')}
                                                        aria-label={t('orders.productionPlan.batchSize')}
                                                    />
                                                    <span>kg</span>
                                                </div>
                                                {rowError ? <p className={formErrorCls}>{rowError}</p> : null}
                                            </td>
                                            <td className="py-2.5">
                                                <input
                                                    {...register(`groups.${idx}.greenLot`)}
                                                    className={cn(inputSmCls, 'w-28')}
                                                    aria-label={t('orders.productionPlan.greenLot')}
                                                />
                                            </td>
                                            <td className="py-2.5 text-right font-mono text-[13px] text-secondary">
                                                {kg(output)}
                                            </td>
                                        </tr>
                                    );
                                })}
                            </tbody>
                        </table>
                    )}

                    {groupsError ? <p className={formErrorCls}>{groupsError}</p> : null}
                    {serverError ? (
                        <p role="alert" className={formErrorBoxCls}>
                            {serverError}
                        </p>
                    ) : null}
                    <p className="text-xs text-muted">{t('orders.productionPlan.note')}</p>
                </ModalScrollBody>

                <ModalFooter
                    onCancel={onClose}
                    primaryType="submit"
                    primaryDisabled={draft.length === 0 || create.isPending}
                    primaryLabel={
                        create.isPending
                            ? t('orders.productionPlan.saving')
                            : t('orders.productionPlan.submit', { count: totalSlots })
                    }
                />
            </form>
        </ModalShell>
    );
};
