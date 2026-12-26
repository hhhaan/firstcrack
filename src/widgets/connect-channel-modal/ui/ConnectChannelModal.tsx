import { useActiveWorkspace } from '@entities/organization';
import { type ChannelPlatform, useConnectChannel, useStartCafe24OAuth } from '@entities/sales-channel';
import { zodResolver } from '@hookform/resolvers/zod';
import { useToastStore } from '@shared/store/toast';
import { Badge } from '@shared/ui/Badge';
import { Button } from '@shared/ui/Button';
import { formErrorBoxCls, inputCls, labelCls } from '@shared/ui/form-styles';
import { ModalHeader } from '@shared/ui/modal-shell/ModalHeader';
import { ModalScrollBody } from '@shared/ui/modal-shell/ModalScrollBody';
import { ModalShell } from '@shared/ui/modal-shell/ModalShell';
import { modalPanel } from '@shared/ui/modal-shell/modalPanel';
import { openUrl } from '@tauri-apps/plugin-opener';
import { Info } from 'lucide-react';
import { type FormEvent, useMemo, useState } from 'react';
import { type FieldErrors, useForm } from 'react-hook-form';
import { useTranslation } from 'react-i18next';
import { buildConnectChannelSchema, type ConnectChannelForm, emptyConnectChannelForm } from '../lib/schema';
import { Cafe24ConfirmForm } from './Cafe24ConfirmForm';

type Props = {
    open: boolean;
    platform: ChannelPlatform | null;
    onClose: () => void;
};

/**
 * Body mounts only while open, keyed by platform: closing or switching platform
 * remounts it, which clears the form, the error and the Cafe24 confirm step.
 */
export const ConnectChannelModal = ({ open, platform, onClose }: Props) => {
    if (!open || !platform) return null;
    return <ConnectChannelModalBody key={platform} platform={platform} onClose={onClose} />;
};

const ConnectChannelModalBody = ({ platform, onClose }: { platform: ChannelPlatform; onClose: () => void }) => {
    const { t } = useTranslation();
    // Connections are workspace-owned rows (RLS: has_workspace_access(user_id)) — key by
    // the workspace owner so the list and the cache read the same rows.
    const { workspaceOwnerId: userId, isWorkspaceReady } = useActiveWorkspace();
    const connect = useConnectChannel(userId);
    const startCafe24 = useStartCafe24OAuth();
    const [cafe24ConfirmId, setCafe24ConfirmId] = useState<string | null>(null);
    const [error, setError] = useState<string | null>(null);

    const schema = useMemo(() => buildConnectChannelSchema(platform, t), [platform, t]);
    // Secrets stay in this in-memory form only: no persistence, no devtools.
    const { register, handleSubmit } = useForm<ConnectChannelForm>({
        resolver: zodResolver(schema),
        defaultValues: emptyConnectChannelForm,
    });

    const onValid = async (values: ConnectChannelForm) => {
        // Checked in onFormSubmit; repeated so TS narrows userId.
        if (!userId) return;
        const displayName = values.displayName || undefined;
        try {
            if (platform === 'naver') {
                await connect.mutateAsync({
                    platform,
                    credentials: { client_id: values.clientId, client_secret: values.clientSecret },
                    displayName,
                    workspaceOwnerId: userId,
                });
                onClose();
            } else if (platform === 'shopify') {
                await connect.mutateAsync({
                    platform,
                    credentials: {
                        shop: values.shop,
                        access_token: values.accessToken,
                        webhook_secret: values.webhookSecret || undefined,
                    },
                    displayName,
                    workspaceOwnerId: userId,
                });
                onClose();
            } else {
                const { authorizeUrl, confirmId } = await startCafe24.mutateAsync({
                    mallId: values.mallId,
                    displayName,
                    workspaceOwnerId: userId,
                });
                await openUrl(authorizeUrl);
                setCafe24ConfirmId(confirmId);
            }
        } catch (e) {
            // Both mutations are silent, so this toast is the one report.
            useToastStore.getState().show(e instanceof Error ? e.message : String(e));
        }
    };

    const onInvalid = (errors: FieldErrors<ConnectChannelForm>) => {
        const first = Object.values(errors).find((fieldError) => fieldError.message);
        setError(first?.message ?? t('orders.channel.errRequired'));
    };

    // The workspace check runs before field validation, as it did before the form refactor.
    const onFormSubmit = (e: FormEvent<HTMLFormElement>) => {
        e.preventDefault();
        setError(null);
        if (!isWorkspaceReady || !userId) {
            setError(t('orders.channel.errWorkspaceLoading'));
            return;
        }
        void handleSubmit(onValid, onInvalid)(e);
    };

    const pending = platform === 'cafe24' ? startCafe24.isPending : connect.isPending;
    const ctaLabel =
        platform === 'cafe24'
            ? t('orders.channel.oauthCta')
            : connect.isPending
              ? t('orders.channel.connecting')
              : t('orders.channel.connectCta');

    return (
        <ModalShell
            onClose={onClose}
            labelledBy="connect-channel-title"
            contentClassName={modalPanel.formSm}
            // Closing drops the confirm id, so a stray click on the way back from the browser would waste the consent.
            dismissable={!cafe24ConfirmId}
            closeOnEscape={!cafe24ConfirmId}
        >
            <div className="shrink-0 border-b border-black/4 bg-white/60">
                <ModalHeader
                    titleId="connect-channel-title"
                    title={t(`orders.channel.connect.${platform}`)}
                    subtitle={
                        <div className="mt-2">
                            <Badge tone="soft" size="sm">
                                {t(`orders.channel.platform.${platform}`, { defaultValue: platform })}
                            </Badge>
                        </div>
                    }
                    onClose={onClose}
                    className="px-8 pt-6 pb-5"
                />
            </div>

            <ModalScrollBody contentClassName="p-8">
                {cafe24ConfirmId ? (
                    <Cafe24ConfirmForm
                        confirmId={cafe24ConfirmId}
                        workspaceOwnerId={userId}
                        onConnected={onClose}
                        onCancel={onClose}
                    />
                ) : (
                    <form onSubmit={onFormSubmit} className="space-y-4">
                        <div className="flex gap-2.5 rounded-xl bg-surface-warm-solid px-3.5 py-3">
                            <Info size={14} strokeWidth={2} className="mt-0.5 shrink-0 text-muted" />
                            <p className="text-xs leading-relaxed text-muted tracking-[0.14px]">
                                {t(`orders.channel.help.${platform}`)}
                            </p>
                        </div>

                        <div>
                            <label className={labelCls} htmlFor="channel-display-name">
                                {t('orders.channel.displayName')}
                            </label>
                            <input
                                id="channel-display-name"
                                className={inputCls}
                                {...register('displayName')}
                                placeholder={t('orders.channel.displayNamePh')}
                            />
                        </div>

                        {platform === 'naver' && (
                            <>
                                <div>
                                    <label className={labelCls} htmlFor="channel-client-id">
                                        {t('orders.channel.clientId')}
                                    </label>
                                    <input
                                        id="channel-client-id"
                                        className={inputCls}
                                        {...register('clientId')}
                                        autoComplete="off"
                                    />
                                </div>
                                <div>
                                    <label className={labelCls} htmlFor="channel-client-secret">
                                        {t('orders.channel.clientSecret')}
                                    </label>
                                    <input
                                        id="channel-client-secret"
                                        className={inputCls}
                                        type="password"
                                        {...register('clientSecret')}
                                        autoComplete="off"
                                    />
                                </div>
                            </>
                        )}

                        {platform === 'shopify' && (
                            <>
                                <div>
                                    <label className={labelCls} htmlFor="channel-shop-domain">
                                        {t('orders.channel.shopDomain')}
                                    </label>
                                    <input
                                        id="channel-shop-domain"
                                        className={inputCls}
                                        {...register('shop')}
                                        placeholder="mystore.myshopify.com"
                                        autoComplete="off"
                                    />
                                </div>
                                <div>
                                    <label className={labelCls} htmlFor="channel-access-token">
                                        {t('orders.channel.accessToken')}
                                    </label>
                                    <input
                                        id="channel-access-token"
                                        className={inputCls}
                                        type="password"
                                        {...register('accessToken')}
                                        autoComplete="off"
                                    />
                                </div>
                                <div>
                                    <label className={labelCls} htmlFor="channel-webhook-secret">
                                        {t('orders.channel.webhookSecret')}
                                    </label>
                                    <input
                                        id="channel-webhook-secret"
                                        className={inputCls}
                                        type="password"
                                        {...register('webhookSecret')}
                                        autoComplete="off"
                                    />
                                    <p className="mt-1.5 text-[11px] leading-relaxed text-muted tracking-[0.14px]">
                                        {t('orders.channel.webhookSecretHelp')}
                                    </p>
                                </div>
                            </>
                        )}

                        {platform === 'cafe24' && (
                            <div>
                                <label className={labelCls} htmlFor="channel-mall-id">
                                    {t('orders.channel.mallId')}
                                </label>
                                <input
                                    id="channel-mall-id"
                                    className={inputCls}
                                    {...register('mallId')}
                                    placeholder="yourmall"
                                    autoComplete="off"
                                />
                            </div>
                        )}

                        {error ? <p className={formErrorBoxCls}>{error}</p> : null}

                        <div className="!mt-8 flex gap-3">
                            <Button onClick={onClose} variant="secondary" className="flex-1">
                                {t('common.cancel')}
                            </Button>
                            <Button type="submit" disabled={pending} className="flex-1">
                                {ctaLabel}
                            </Button>
                        </div>
                    </form>
                )}
            </ModalScrollBody>
        </ModalShell>
    );
};
