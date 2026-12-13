import { useActiveWorkspace, useMyOrganization, useRevokeOrgInvite } from '@entities/organization';
import { useCreateInvite, useRedeemInvite, useRemoveMember } from '@features/team-invite';
import { cn } from '@shared/lib/cn';
import { FEATURE, useFeature } from '@shared/lib/features';
import { Button } from '@shared/ui/Button';
import { capsLabelCls, inputCls } from '@shared/ui/form-styles';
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
        } catch {
            // Clipboard permission denial; the error text tells the user.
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
        // Look the token up before the mutation: the refetch drops the invite from the list.
        const revokedToken = org?.invites.find((i) => i.id === inviteId)?.token;
        try {
            await revokeInvite.mutateAsync(inviteId);
            // Stop offering a code that no longer works.
            if (revokedToken && revokedToken === lastToken) {
                setLastToken(null);
                setSuccessKey(null);
            }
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
                <div className="text-[13px] px-3 py-2 rounded-lg bg-surface text-muted">
                    {t('settings.tabs.team.ownOrgNote')}
                </div>
            )}
            {(errMsg || okMsg) && (
                <div
                    className={`text-[13px] px-3 py-2 rounded-lg ${
                        errMsg ? 'bg-danger-bg text-danger' : 'bg-palette-teal/10 text-palette-teal'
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
                    {isLoading && <p className="text-[13px] text-muted">{t('common.loading')}</p>}
                    {!isLoading && members.length === 0 && (
                        <p className="text-[13px] text-muted">{t('settings.tabs.team.noMembers')}</p>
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
                                            <span className={cn(capsLabelCls, 'shrink-0')}>
                                                {roleLabel}
                                                {isSelf ? ` · ${t('settings.tabs.team.you')}` : ''}
                                            </span>
                                        </div>
                                        {showEmailSub && <p className="text-xs text-muted m-0 truncate">{m.email}</p>}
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
                        <div className="flex items-start gap-2.5 rounded-lg border border-border bg-surface-elevated px-3 py-3">
                            <Lock size={14} className="mt-0.5 shrink-0 text-muted" aria-hidden />
                            <div>
                                <p className="text-[13px] font-medium text-primary m-0">
                                    {t('settings.tabs.team.locked.title')}
                                </p>
                                <p className="mt-1 text-xs leading-relaxed text-muted m-0">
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
                                <p className="text-xs text-muted m-0">{t('settings.tabs.team.errors.seat_limit')}</p>
                            )}
                            {lastToken && (
                                <SettingsOptionRow tone="muted">
                                    <div className="flex items-center gap-2 w-full min-w-0">
                                        <code className="text-xs font-mono truncate flex-1">{lastToken}</code>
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
                                    <span className="text-xs font-medium text-muted">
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
                        className={inputCls}
                    />
                    <Button disabled={redeeming || !redeemCode.trim()} onClick={() => void handleRedeem()} shape="rect">
                        {redeeming ? t('common.loading') : t('settings.tabs.team.redeem')}
                    </Button>
                </SettingsSection.Body>
            </SettingsSection>
        </div>
    );
}
