import { useActiveWorkspace, useMyOrganization, useRevokeOrgInvite } from '@entities/organization';
import { useCreateInvite, useRedeemInvite, useRemoveMember } from '@features/team-invite';
import { FEATURE, useFeature } from '@shared/lib/features';
import { logger } from '@shared/lib/logger';
import { Button } from '@shared/ui/Button';
import { IconButton } from '@shared/ui/IconButton';
import { Check, Copy, Lock, Trash2, UserMinus, Users } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SettingsOptionRow, settingsOptionLabelCls } from './SettingsOptionRow';
import { SettingsSection } from './SettingsSection';

export function TeamSettingsTab() {
    const { t } = useTranslation();
    // Team management is always for the authenticated user's own org (invites/members),
    // not the currently selected foreign workspace.
    const { authUserId, isForeignWorkspace } = useActiveWorkspace();
    const userId = authUserId;
    /** Hosting a team (invite create) is enterprise-only; redeem/join is open to all plans. */
    const canHostTeam = useFeature(FEATURE.team);
    const { data: org, isLoading } = useMyOrganization(userId);
    const { create, isPending: creating } = useCreateInvite();
    const { redeem, isPending: redeeming } = useRedeemInvite();
    const { remove, isPending: removing } = useRemoveMember();
    const revokeInvite = useRevokeOrgInvite();

    const [lastToken, setLastToken] = useState<string | null>(null);
    const [copied, setCopied] = useState(false);
    const [redeemCode, setRedeemCode] = useState('');
    const [errorKey, setErrorKey] = useState<string | null>(null);
    const [successKey, setSuccessKey] = useState<string | null>(null);

    const activeInvites = (org?.invites ?? []).filter(
        (i) => !i.accepted_at && !i.revoked_at && new Date(i.expires_at) > new Date(),
    );
    const members = org?.members ?? [];
    const seatsUsed = members.length + activeInvites.length;
    const seatLimit = org?.seat_limit ?? 1;
    const seatsFull = seatsUsed >= seatLimit;
    const iAmOrgOwner = !org || org.owner_id === userId;

    const handleCreate = async () => {
        setErrorKey(null);
        setSuccessKey(null);
        const res = await create();
        if (res.error) {
            setErrorKey(res.error);
            return;
        }
        setLastToken(res.token);
        setSuccessKey('inviteCreated');
    };

    const handleCopy = async (token: string) => {
        try {
            await navigator.clipboard.writeText(token);
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
        } catch (err) {
            logger.capture(err, { scope: 'teamSettings.copyInvite' });
            setErrorKey('generic');
        }
    };

    const handleRedeem = async () => {
        setErrorKey(null);
        setSuccessKey(null);
        if (!redeemCode.trim()) return;
        const res = await redeem(redeemCode);
        if (res.error) {
            setErrorKey(res.error);
            return;
        }
        setRedeemCode('');
        setSuccessKey('joined');
    };

    const handleRemove = async (memberId: string) => {
        if (!org) return;
        setErrorKey(null);
        const res = await remove(org.id, memberId);
        if (res.error) setErrorKey(res.error);
    };

    const handleRevoke = async (inviteId: string) => {
        setErrorKey(null);
        try {
            await revokeInvite.mutateAsync(inviteId);
        } catch {
            setErrorKey('generic');
        }
    };

    const errMsg = errorKey
        ? t(`settings.tabs.team.errors.${errorKey}`, { defaultValue: t('settings.tabs.team.errors.generic') })
        : null;
    const okMsg = successKey ? t(`settings.tabs.team.success.${successKey}`) : null;

    return (
        <div className="grid gap-8">
            {isForeignWorkspace && (
                <div className="text-[13px] px-3 py-2 rounded-lg bg-[#F3F4F6] dark:bg-surface-elevated text-[#6B7280] dark:text-muted">
                    {t('settings.tabs.team.ownOrgNote')}
                </div>
            )}
            {(errMsg || okMsg) && (
                <div
                    className={`text-[13px] px-3 py-2 rounded-lg ${
                        errMsg
                            ? 'bg-red-50 dark:bg-red-950/30 text-red-700 dark:text-red-300'
                            : 'bg-palette-teal/10 text-palette-teal'
                    }`}
                >
                    {errMsg ?? okMsg}
                </div>
            )}

            <SettingsSection>
                <SettingsSection.Header
                    icon={<Users size={16} strokeWidth={1.8} />}
                    title={t('settings.tabs.team.membersTitle')}
                    description={t('settings.tabs.team.membersDescription', {
                        count: members.length,
                        limit: org?.seat_limit ?? '—',
                    })}
                />
                <SettingsSection.Body className="flex flex-col gap-2">
                    {isLoading && <p className="text-[13px] text-[#6B7280] dark:text-muted">{t('common.loading')}</p>}
                    {!isLoading && members.length === 0 && (
                        <p className="text-[13px] text-[#6B7280] dark:text-muted">
                            {t('settings.tabs.team.noMembers')}
                        </p>
                    )}
                    {members.map((m) => {
                        const primary = m.display_name?.trim() || m.business_name?.trim() || m.email?.trim() || null;
                        const showEmailSub =
                            !!m.email?.trim() &&
                            !!primary &&
                            primary !== m.email.trim() &&
                            (m.display_name?.trim() || m.business_name?.trim());
                        const isSelf = m.user_id === userId;
                        // Host admin cannot be removed (incl. self). Members may leave via isSelf.
                        const isAdmin = m.role === 'admin' || m.user_id === org?.owner_id;
                        const canRemove = !isAdmin && (iAmOrgOwner || isSelf);
                        const roleLabel = isAdmin
                            ? t('settings.tabs.team.roles.admin')
                            : t('settings.tabs.team.roles.member');
                        return (
                            <SettingsOptionRow key={m.user_id} tone="muted">
                                <div className="flex items-center justify-between w-full gap-2">
                                    <div className="min-w-0">
                                        <div className="flex items-baseline gap-2 min-w-0">
                                            <span className={settingsOptionLabelCls}>
                                                {primary ?? t('settings.tabs.team.unknownMember')}
                                            </span>
                                            <span className="text-[11px] uppercase tracking-wide text-[#9CA3AF] shrink-0">
                                                {roleLabel}
                                                {isSelf ? ` · ${t('settings.tabs.team.you')}` : ''}
                                            </span>
                                        </div>
                                        {showEmailSub && (
                                            <p className="text-[12px] text-[#6B7280] dark:text-muted m-0 truncate">
                                                {m.email}
                                            </p>
                                        )}
                                    </div>
                                    {canRemove && (
                                        <IconButton
                                            disabled={removing}
                                            onClick={() => void handleRemove(m.user_id)}
                                            size="sm"
                                            tone="danger"
                                            aria-label={t('settings.tabs.team.removeMember')}
                                        >
                                            <UserMinus size={14} />
                                        </IconButton>
                                    )}
                                </div>
                            </SettingsOptionRow>
                        );
                    })}
                </SettingsSection.Body>
            </SettingsSection>

            <SettingsSection>
                <SettingsSection.Header
                    icon={<Copy size={16} strokeWidth={1.8} />}
                    title={t('settings.tabs.team.inviteTitle')}
                    description={t('settings.tabs.team.inviteDescription')}
                />
                <SettingsSection.Body className="flex flex-col gap-3">
                    {!canHostTeam ? (
                        <div className="flex items-start gap-2.5 rounded-lg border border-[#E5E7EB] dark:border-border bg-[#F9FAFB] dark:bg-main-bg px-3 py-3">
                            <Lock size={14} className="mt-0.5 shrink-0 text-[#9CA3AF]" aria-hidden />
                            <div>
                                <p className="text-[13px] font-medium text-[#111827] dark:text-primary m-0">
                                    {t('settings.tabs.team.locked.title')}
                                </p>
                                <p className="mt-1 text-[12px] leading-relaxed text-[#6B7280] dark:text-muted m-0">
                                    {t('settings.tabs.team.locked.description')}
                                </p>
                            </div>
                        </div>
                    ) : (
                        <>
                            <Button
                                disabled={creating || seatsFull}
                                onClick={() => void handleCreate()}
                                shape="rect"
                                title={seatsFull ? t('settings.tabs.team.errors.seat_limit') : undefined}
                            >
                                {creating ? t('common.loading') : t('settings.tabs.team.createInvite')}
                            </Button>
                            {seatsFull && (
                                <p className="text-[12px] text-[#6B7280] dark:text-muted m-0">
                                    {t('settings.tabs.team.errors.seat_limit')}
                                </p>
                            )}
                            {lastToken && (
                                <SettingsOptionRow tone="muted">
                                    <div className="flex items-center gap-2 w-full min-w-0">
                                        <code className="text-[12px] font-mono truncate flex-1">{lastToken}</code>
                                        <Button
                                            onClick={() => void handleCopy(lastToken)}
                                            variant="outline"
                                            shape="rect"
                                        >
                                            {copied ? <Check size={14} /> : <Copy size={14} />}
                                            {copied ? t('settings.tabs.team.copied') : t('settings.tabs.team.copy')}
                                        </Button>
                                    </div>
                                </SettingsOptionRow>
                            )}
                            {activeInvites.length > 0 && (
                                <div className="flex flex-col gap-2 mt-1">
                                    <span className="text-[12px] font-medium text-[#6B7280] dark:text-muted">
                                        {t('settings.tabs.team.activeInvites')}
                                    </span>
                                    {activeInvites.map((inv) => (
                                        <SettingsOptionRow key={inv.id} tone="muted">
                                            <div className="flex items-center gap-2 w-full min-w-0">
                                                <code className="text-[11px] font-mono truncate flex-1">
                                                    {inv.token}
                                                </code>
                                                <IconButton
                                                    onClick={() => void handleCopy(inv.token)}
                                                    size="sm"
                                                    aria-label={t('settings.tabs.team.copy')}
                                                >
                                                    <Copy size={14} />
                                                </IconButton>
                                                <IconButton
                                                    onClick={() => void handleRevoke(inv.id)}
                                                    size="sm"
                                                    tone="danger"
                                                    aria-label={t('settings.tabs.team.revoke')}
                                                >
                                                    <Trash2 size={14} />
                                                </IconButton>
                                            </div>
                                        </SettingsOptionRow>
                                    ))}
                                </div>
                            )}
                        </>
                    )}
                </SettingsSection.Body>
            </SettingsSection>

            <SettingsSection>
                <SettingsSection.Header
                    icon={<Users size={16} strokeWidth={1.8} />}
                    title={t('settings.tabs.team.joinTitle')}
                    description={t('settings.tabs.team.joinDescription')}
                />
                <SettingsSection.Body className="flex flex-col gap-3">
                    <input
                        type="text"
                        value={redeemCode}
                        onChange={(e) => setRedeemCode(e.target.value)}
                        placeholder={t('settings.tabs.team.redeemPlaceholder')}
                        className="w-full px-3 py-2.5 rounded-lg border border-[#E5E7EB] dark:border-border bg-white dark:bg-main-bg text-[13px] text-[#111827] dark:text-primary outline-none focus-visible:border-secondary"
                    />
                    <Button disabled={redeeming || !redeemCode.trim()} onClick={() => void handleRedeem()} shape="rect">
                        {redeeming ? t('common.loading') : t('settings.tabs.team.redeem')}
                    </Button>
                </SettingsSection.Body>
            </SettingsSection>
        </div>
    );
}
