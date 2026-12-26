import { isSimulatorMachine, machineLock, useMachines } from '@entities/machine';
import { formatPlanPrice, type PlanBlock, type SellablePlan, suggestPlan, usePlanPricing } from '@features/select-plan';
import { cn } from '@shared/lib/cn';
import { ENTERPRISE_CONTACT_EMAIL, ENTERPRISE_CONTACT_URL } from '@shared/lib/enterprise-contact';
import { planChargeCap, useAccountPlan, useRoastChargeUsage } from '@shared/lib/features';
import { useAuthStore } from '@shared/store/auth';
import { Badge } from '@shared/ui/Badge';
import { Button } from '@shared/ui/Button';
import { LinkButton } from '@shared/ui/LinkButton';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { Skeleton } from '@shared/ui/Skeleton';
import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { PLAN_NAMES } from './planNames';

const COMPARE_PLANS_URL = 'https://firstcrackiscoming.com/compare-plans';
const ALL_PLANS: readonly SellablePlan[] = ['starter', 'pro', 'pro_plus'];

type ChoosePlanStepProps = {
    titleId: string;
    block: PlanBlock | null;
    /** The plan of a checkout already opened, when the user comes back to the list. */
    initialPlan?: SellablePlan;
    onPay: (id: SellablePlan) => void;
    onOpenPage: (url: string) => void;
    onClose: () => void;
};

export const ChoosePlanStep = ({ titleId, block, initialPlan, onPay, onOpenPage, onClose }: ChoosePlanStepProps) => {
    const { t } = useTranslation();
    const group = useId();
    const plan = useAccountPlan();
    const user = useAuthStore((s) => s.user);
    const machines = useMachines((s) => s.machines).filter((machine) => !isSimulatorMachine(machine.id));
    // An event trial can have its own cap, so the server's number comes first.
    const { data: usage } = useRoastChargeUsage(user?.id ?? '', plan, block === 'batches');
    const { data: pricing, isError, isFetching, refetch } = usePlanPricing();

    const suggested = suggestPlan(plan, machines.length);
    const [picked, setPicked] = useState<SellablePlan | null>(initialPlan ?? null);
    // Rows keep their place while prices load. The answer only drops plans not sold in this country.
    const plans = pricing ? ALL_PLANS.filter((id) => pricing.plans.some((row) => row.id === id)) : ALL_PLANS;
    const wanted = picked ?? suggested.id;
    const selected = plans.includes(wanted) ? wanted : plans[plans.length - 1];
    const priceOf = (id: SellablePlan) => pricing?.plans.find((row) => row.id === id)?.monthly;
    const blockedMachine = (id: SellablePlan) =>
        machines.length > 0 && machines.every((machine) => machineLock(machine, id)) ? machines[0].name : null;

    // No plan on sale can connect this roaster, so the one that can goes first.
    const needsEnterprise = blockedMachine('pro_plus') !== null;
    const enterpriseRow = (
        <div className="flex items-center gap-3 py-3 pr-4 pl-11">
            <div className="flex min-w-0 flex-1 flex-col gap-1 break-keep">
                <span className="flex items-center gap-2 text-base font-medium leading-6 text-primary">
                    Enterprise
                    {needsEnterprise && (
                        <Badge size="md" className="-my-1">
                            {t('planPicker.enterprise.machineSupported')}
                        </Badge>
                    )}
                </span>
                <span className="text-[13px] leading-5 text-muted">{t('planPicker.enterprise.features')}</span>
                {/* A computer without a mail app opens nothing, so the address is readable here. */}
                <span className="select-text text-[13px] leading-5 text-muted">{ENTERPRISE_CONTACT_EMAIL}</span>
            </div>
            <Button variant="outline" size="sm" onClick={() => onOpenPage(ENTERPRISE_CONTACT_URL)}>
                {t('planPicker.enterprise.contact')}
            </Button>
        </div>
    );

    return (
        <form
            className="flex min-h-0 flex-col"
            onSubmit={(event) => {
                event.preventDefault();
                if (pricing) onPay(selected);
            }}
        >
            <ModalHeader
                compact
                title={t(`planPicker.title.${block ?? 'expired'}`, { max: usage?.batch_cap ?? planChargeCap(plan) })}
                titleId={titleId}
                onClose={onClose}
                className="shrink-0 items-start pt-6 pr-4 pl-6"
                subtitle={
                    <>
                        <p className="m-0 mt-1 break-keep text-sm leading-6 text-secondary">
                            {t('planPicker.subtitle')}
                        </p>
                        <LinkButton variant="underline" className="mt-2" onClick={() => onOpenPage(COMPARE_PLANS_URL)}>
                            {t('planPicker.compare')}
                        </LinkButton>
                    </>
                }
            />
            <ModalScrollBody contentClassName="flex flex-col gap-4 px-6 pt-4 pb-1">
                <fieldset className="m-0 min-w-0 border-none p-0">
                    <legend className="sr-only">{t('planPicker.plans')}</legend>
                    <div className="divide-y divide-border overflow-hidden rounded-2xl border border-border bg-main-bg">
                        {needsEnterprise && enterpriseRow}
                        {plans.map((id) => {
                            const price = priceOf(id);
                            const blocked = blockedMachine(id);
                            return (
                                <label
                                    key={id}
                                    className={cn(
                                        'flex cursor-pointer items-start gap-3 px-4 py-3 transition-colors hover:bg-surface-elevated',
                                        selected === id && 'bg-surface-elevated',
                                    )}
                                >
                                    <input
                                        type="radio"
                                        name={group}
                                        value={id}
                                        checked={selected === id}
                                        onChange={() => setPicked(id)}
                                        data-autofocus={selected === id ? '' : undefined}
                                        className="mt-1 cursor-pointer focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-strong-border"
                                    />
                                    <span className="flex min-w-0 flex-1 flex-col gap-1 break-keep">
                                        <span className="flex items-center gap-2 text-base font-medium leading-6 text-primary">
                                            {PLAN_NAMES[id]}
                                            {suggested.sameAsTrial && suggested.id === id && (
                                                <Badge size="md" className="-my-1">
                                                    {t('planPicker.sameAsTrial')}
                                                </Badge>
                                            )}
                                            <span className="ml-auto flex shrink-0 items-baseline gap-0.5 whitespace-nowrap">
                                                {pricing && price !== undefined ? (
                                                    <>
                                                        <span className="text-base font-medium text-primary">
                                                            {formatPlanPrice(price, pricing.currency)}
                                                        </span>
                                                        <span className="text-[13px] text-muted">
                                                            {t('planPicker.perMonth')}
                                                        </span>
                                                    </>
                                                ) : (
                                                    isFetching && <Skeleton width={72} height={18} className="mt-1" />
                                                )}
                                            </span>
                                        </span>
                                        <span className="text-[13px] leading-5 text-primary">
                                            {t(`planPicker.limits.${id}`)}
                                        </span>
                                        <span className="text-[13px] leading-5 text-muted">
                                            {t(`planPicker.features.${id}`)}
                                        </span>
                                        {blocked && (
                                            <span className="text-[13px] leading-5 text-warning">
                                                {t('planPicker.machineBlocked', { machine: blocked })}
                                            </span>
                                        )}
                                    </span>
                                </label>
                            );
                        })}
                        {!needsEnterprise && enterpriseRow}
                    </div>
                </fieldset>
                {isError && !isFetching && (
                    <div
                        role="alert"
                        className="flex items-center justify-between gap-3 rounded-xl bg-warning-bg px-4 py-2 text-[13px] text-warning"
                    >
                        {t('planPicker.priceFailed')}
                        <Button variant="outline" size="sm" onClick={() => void refetch()}>
                            {t('planPicker.retry')}
                        </Button>
                    </div>
                )}
            </ModalScrollBody>
            <div className="flex shrink-0 items-center gap-2 px-6 pt-4 pb-6">
                <p className="m-0 min-w-0 flex-1 text-[13px] leading-5 text-muted wrap-anywhere">
                    {user?.email && t('planPicker.account', { email: user.email })}
                </p>
                <Button variant="secondary" onClick={onClose}>
                    {t('planPicker.later')}
                </Button>
                <Button type="submit" disabled={!pricing}>
                    {t('planPicker.pay', { plan: PLAN_NAMES[selected] })}
                </Button>
            </div>
        </form>
    );
};
