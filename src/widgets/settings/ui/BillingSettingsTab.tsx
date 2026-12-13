import { useActiveWorkspace } from '@entities/organization';
import { useProfile } from '@entities/profile';
import { TRIAL_BATCH_CAP, TRIAL_EVENT_BATCH_CAP, useRoastChargeUsage } from '@shared/lib/features';
import { useExpiryClock } from '@shared/lib/features/useExpiryClock';
import { logger } from '@shared/lib/logger';
import { Button } from '@shared/ui/Button';
import { Card } from '@shared/ui/Card';
import { LinkButton } from '@shared/ui/LinkButton';
import { openUrl } from '@tauri-apps/plugin-opener';
import { useTranslation } from 'react-i18next';
import { SettingsSection } from './SettingsSection';

const CONTACT_EMAIL = 'contact@firstcrackiscoming.com';
const COMPARE_PLANS_URL = 'https://firstcrackiscoming.com/compare-plans';

const PLAN_NAMES: Record<string, string> = {
    starter: 'Starter',
    pro: 'Pro',
    pro_plus: 'Pro+',
    enterprise: 'Enterprise',
    team: 'Enterprise',
    tester: 'Tester',
};

const PLAN_DESC: Record<string, string> = {
    starter: 'planGate.starter_description',
    pro: 'settings.tabs.billing.proDesc',
    pro_plus: 'settings.tabs.billing.proPlusDesc',
    enterprise: 'settings.tabs.billing.enterpriseDesc',
    team: 'settings.tabs.billing.enterpriseDesc',
    tester: 'settings.tabs.billing.enterpriseDesc',
};

function OutlineButton({
    children,
    disabled,
    onClick,
}: {
    children: string;
    disabled?: boolean;
    onClick?: () => void;
}) {
    return (
        <Button disabled={disabled} onClick={onClick} variant="outline" size="sm">
            {children}
        </Button>
    );
}

export function BillingSettingsTab() {
    const { t } = useTranslation();
    const { workspaceOwnerId, isForeignWorkspace, isWorkspaceReady } = useActiveWorkspace();
    const { data: profile } = useProfile(workspaceOwnerId);
    const currentPlan = profile?.plan ?? '';
    const isEvent = currentPlan === 'trial-event';
    const isTrial = currentPlan === 'trial' || isEvent;
    const { data: usage } = useRoastChargeUsage(workspaceOwnerId, currentPlan, isWorkspaceReady);
    const endsAt = usage?.period_end ? new Date(usage.period_end).getTime() : 0;
    const nowMs = useExpiryClock(endsAt ? new Date(endsAt).toISOString() : null);
    const daysLeft = profile ? Math.max(0, Math.ceil((endsAt - nowMs) / 86_400_000)) : 0;
    const batchCap = usage?.batch_cap ?? (isEvent ? TRIAL_EVENT_BATCH_CAP : TRIAL_BATCH_CAP);
    const batchesLeft = Math.max(0, batchCap - (usage?.used_batches ?? 0));
    const trialActive = !!profile && isTrial && !!usage && daysLeft > 0 && batchesLeft > 0;
    const planName = isEvent
        ? t('settings.tabs.billing.trialEvent')
        : (PLAN_NAMES[currentPlan] ??
          (trialActive || (isTrial && !usage)
              ? t('settings.tabs.billing.trial')
              : t('settings.tabs.billing.readOnly')));
    const detailKey = PLAN_DESC[currentPlan];
    const detail =
        isTrial && !usage
            ? t('settings.tabs.billing.trialEventLoading')
            : trialActive
              ? t('settings.tabs.billing.trialStatus', { days: daysLeft, batches: batchesLeft })
              : detailKey
                ? t(detailKey)
                : t('settings.tabs.billing.readOnlyDesc');

    const openCompare = async () => {
        try {
            await openUrl(COMPARE_PLANS_URL);
        } catch (err) {
            logger.capture(err, { context: 'billing open compare plans' });
        }
    };

    const openContact = async () => {
        try {
            await openUrl(`mailto:${CONTACT_EMAIL}?subject=Enterprise%20plan`);
        } catch (err) {
            logger.capture(err, { context: 'billing contact enterprise' });
        }
    };

    return (
        <SettingsSection>
            {isForeignWorkspace && (
                <p className="m-0 text-xs leading-relaxed text-muted">{t('settings.tabs.billing.workspaceNote')}</p>
            )}
            <div className="grid grid-cols-1 items-stretch gap-3 @[560px]:grid-cols-2">
                {!isWorkspaceReady ? (
                    [0, 1].map((i) => (
                        <div
                            key={i}
                            className="h-36 animate-pulse rounded-xl border border-border bg-surface"
                            aria-hidden
                        />
                    ))
                ) : (
                    <>
                        <Card className="flex flex-col gap-3">
                            <div className="text-[13px] text-muted">{t('settings.tabs.billing.planCardLabel')}</div>
                            <div className="text-lg font-semibold text-primary">{planName}</div>
                            <div className="text-[13px] text-secondary">{detail}</div>
                            {currentPlan === 'starter' && usage && (
                                <p className="m-0 text-[13px] text-secondary">
                                    {t('planGate.starter_usage', { batches: usage.used_batches })}
                                </p>
                            )}
                            <div className="mt-auto flex flex-wrap items-center gap-2 pt-2">
                                <OutlineButton onClick={() => void openCompare()}>
                                    {t('settings.tabs.billing.changePlan')}
                                </OutlineButton>
                                <LinkButton onClick={() => void openContact()}>
                                    {t('settings.tabs.billing.contact')}
                                </LinkButton>
                            </div>
                        </Card>
                        <Card className="flex flex-col gap-3">
                            <div className="text-[13px] text-muted">{t('settings.tabs.billing.credits')}</div>
                            <div className="text-xl font-semibold tracking-tight text-primary">—</div>
                            <div className="flex items-center gap-2">
                                <span className="text-[13px] text-secondary">
                                    {t('settings.tabs.billing.creditsPending')}
                                </span>
                                <span className="rounded-full bg-surface px-2.5 py-0.5 text-xs font-medium text-muted">
                                    {t('settings.tabs.billing.creditsSettings')}
                                </span>
                            </div>
                            <div className="mt-auto flex flex-wrap items-center gap-2 pt-2">
                                <OutlineButton disabled>{t('settings.tabs.billing.creditsBuy')}</OutlineButton>
                                <LinkButton disabled>{t('settings.tabs.billing.creditsUsage')}</LinkButton>
                            </div>
                        </Card>
                    </>
                )}
            </div>
            <div className="mt-6">
                <h2 className="m-0 mb-2.5 text-[13px] font-semibold text-primary">
                    {t('settings.tabs.billing.invoices')}
                </h2>
                <div className="overflow-hidden rounded-xl border border-border">
                    <table className="w-full border-collapse text-left text-[13px]">
                        <thead>
                            <tr className="border-b border-border text-muted">
                                <th className="px-4 py-3 font-medium">{t('settings.tabs.billing.colDate')}</th>
                                <th className="px-4 py-3 font-medium">{t('settings.tabs.billing.colAmount')}</th>
                                <th className="px-4 py-3 font-medium">{t('settings.tabs.billing.colType')}</th>
                                <th className="px-4 py-3 font-medium">{t('settings.tabs.billing.colStatus')}</th>
                            </tr>
                        </thead>
                        <tbody>
                            <tr>
                                <td colSpan={4} className="px-4 py-8 text-center text-muted">
                                    {t('settings.tabs.billing.invoicesEmpty')}
                                </td>
                            </tr>
                        </tbody>
                    </table>
                </div>
            </div>
        </SettingsSection>
    );
}
