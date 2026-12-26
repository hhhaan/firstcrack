import {
    checkoutUrl,
    formatPlanPrice,
    type PlanBlock,
    type SellablePlan,
    type useCheckoutStatus,
    usePlanPickerStore,
    usePlanPricing,
} from '@features/select-plan';
import { planChargeCap, useAccountPlan, useRoastChargeUsage } from '@shared/lib/features';
import { logger } from '@shared/lib/logger';
import { useAuthStore } from '@shared/store/auth';
import { useToastStore } from '@shared/store/toast';
import { Button } from '@shared/ui/Button';
import { Card } from '@shared/ui/Card';
import { LinkButton } from '@shared/ui/LinkButton';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { Spinner } from '@shared/ui/Spinner';
import { openUrl } from '@tauri-apps/plugin-opener';
import { Check, CircleCheck } from 'lucide-react';
import { useTranslation } from 'react-i18next';

const COMPARE_PLANS_URL = 'https://firstcrackiscoming.com/compare-plans';
const TITLE_ID = 'plan-picker-title';

const PLANS: Record<SellablePlan, { name: string; features: readonly string[] }> = {
    starter: { name: 'Starter', features: ['starterBatches', 'starterMachine', 'starterRecords'] },
    pro: { name: 'Pro', features: ['proBatches', 'proMachine', 'proControl', 'proProduction'] },
    pro_plus: { name: 'Pro+', features: ['proPlusBatches', 'proPlusReplay', 'proPlusStock', 'proPlusAll'] },
};
const PLAN_NAMES: Record<string, string> = { starter: 'Starter', pro: 'Pro', pro_plus: 'Pro+' };

type PlanPickerModalProps = {
    block: PlanBlock | null;
    status: ReturnType<typeof useCheckoutStatus>;
};

export const PlanPickerModal = ({ block, status }: PlanPickerModalProps) => {
    const { t } = useTranslation();
    const plan = useAccountPlan();
    const user = useAuthStore((s) => s.user);
    // An event trial can have its own cap, so the server's number comes first.
    const { data: usage } = useRoastChargeUsage(user?.id ?? '', plan, block === 'batches');
    const { close, startCheckout } = usePlanPickerStore.getState();

    const openPage = async (url: string) => {
        try {
            await openUrl(url);
            return true;
        } catch (err) {
            logger.capture(err, { context: 'plan picker open page' });
            useToastStore.getState().show(t('planPicker.openFailed'));
            return false;
        }
    };
    const choosePlan = async (id: SellablePlan) => {
        if (user && (await openPage(checkoutUrl(id)))) startCheckout(user.id);
    };

    if (status === 'paid') {
        return (
            <ModalShell
                onClose={close}
                labelledBy={TITLE_ID}
                contentClassName={`${modalPanel.sm} outline-none`}
                data-testid="plan-picker"
            >
                <div className="flex flex-col items-center gap-3 text-center">
                    <CircleCheck size={28} strokeWidth={1.5} className="text-success" />
                    <h2 id={TITLE_ID} className="m-0 text-lg font-semibold text-primary">
                        {t('planPicker.paidTitle', { plan: PLAN_NAMES[plan] ?? plan })}
                    </h2>
                    <p className="m-0 text-sm text-secondary">{t('planPicker.paidBody')}</p>
                    <Button onClick={close} className="mt-3 w-full">
                        {t('common.confirm')}
                    </Button>
                </div>
            </ModalShell>
        );
    }

    const max = usage?.batch_cap ?? planChargeCap(plan);
    return (
        <ModalShell
            onClose={close}
            labelledBy={TITLE_ID}
            contentClassName={`${modalPanel.formXl} outline-none`}
            data-testid="plan-picker"
        >
            <ModalHeader
                compact
                title={t(`planPicker.title.${block ?? 'expired'}`, { max })}
                titleId={TITLE_ID}
                onClose={close}
                subtitle={<p className="m-0 mt-1 text-sm text-secondary">{t('planPicker.subtitle')}</p>}
            />
            <ModalScrollBody contentClassName="flex flex-col gap-4 px-6 pt-5 pb-6">
                <PlanCards onChoose={(id) => void choosePlan(id)} />
                <div className="flex items-end justify-between gap-6 text-[13px] text-muted">
                    <div className="flex min-w-0 flex-col gap-1" role="status">
                        {status === 'waiting' ? (
                            <span className="flex items-center gap-2 text-secondary">
                                <Spinner size={14} />
                                {t('planPicker.waiting')}
                            </span>
                        ) : (
                            <span>{t('planPicker.browserNote')}</span>
                        )}
                        {user?.email && (
                            <span className="truncate">{t('planPicker.account', { email: user.email })}</span>
                        )}
                    </div>
                    <LinkButton
                        variant="underline"
                        className="shrink-0"
                        onClick={() => void openPage(COMPARE_PLANS_URL)}
                    >
                        {t('planPicker.compare')}
                    </LinkButton>
                </div>
            </ModalScrollBody>
        </ModalShell>
    );
};

const PlanCards = ({ onChoose }: { onChoose: (id: SellablePlan) => void }) => {
    const { t } = useTranslation();
    const { data: pricing, isError, isFetching, refetch } = usePlanPricing();

    // Never fall back to a guessed price: no answer means no plan cards.
    if (!pricing) {
        return (
            <Card className="flex min-h-72 flex-col items-center justify-center gap-4">
                {isError && !isFetching ? (
                    <>
                        <p role="alert" className="m-0 text-sm text-secondary">
                            {t('planPicker.priceFailed')}
                        </p>
                        <Button variant="secondary" size="sm" onClick={() => void refetch()}>
                            {t('planPicker.retry')}
                        </Button>
                    </>
                ) : (
                    <>
                        <Spinner size={20} />
                        <p className="m-0 text-sm text-muted">{t('planPicker.priceLoading')}</p>
                    </>
                )}
            </Card>
        );
    }

    return (
        <div className="grid auto-cols-fr grid-flow-col gap-3">
            {pricing.plans.map(({ id, monthly }) => (
                <Card key={id} as="section" padding="md" aria-label={PLANS[id].name} className="flex flex-col gap-4">
                    <h3 className="m-0 text-base font-medium text-primary">{PLANS[id].name}</h3>
                    <p className="m-0 flex items-baseline gap-1">
                        <span className="font-heading text-3xl leading-9 text-primary">
                            {formatPlanPrice(monthly, pricing.currency)}
                        </span>
                        <span className="text-[13px] text-muted">{t('planPicker.perMonth')}</span>
                    </p>
                    <ul className="m-0 flex list-none flex-col gap-2 p-0 text-[13px] text-secondary">
                        {PLANS[id].features.map((feature) => (
                            <li key={feature} className="flex gap-2">
                                <Check size={14} strokeWidth={1.5} className="mt-0.5 shrink-0 text-muted" />
                                {t(`planPicker.features.${feature}`)}
                            </li>
                        ))}
                    </ul>
                    <Button
                        variant={id === 'pro_plus' ? 'primary' : 'outline'}
                        className="mt-auto w-full"
                        onClick={() => onChoose(id)}
                    >
                        {t('planPicker.choose', { plan: PLANS[id].name })}
                    </Button>
                </Card>
            ))}
        </div>
    );
};
