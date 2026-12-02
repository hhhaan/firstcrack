import { useActiveWorkspace } from '@entities/organization';
import {
    type ChannelPlatform,
    type SalesChannelConnection,
    useDisconnectChannel,
    useSalesChannels,
    useSetAutoFulfill,
    useSyncOrders,
} from '@entities/sales-channel';
import { cn } from '@shared/lib/cn';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { formatDateShort } from '@shared/lib/format';
import { useToastStore } from '@shared/store/toast';
import { Badge } from '@shared/ui/Badge';
import { Button } from '@shared/ui/Button';
import { Card } from '@shared/ui/Card';
import { confirmDialog } from '@shared/ui/confirm-dialog/confirmDialog';
import { EmptyState } from '@shared/ui/EmptyState';
import { checkboxCls, formErrorCls } from '@shared/ui/form-styles';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { ConnectChannelModal } from '@widgets/connect-channel-modal';
import { Link2, RefreshCw, Store } from 'lucide-react';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { formatChannelSyncError } from './formatChannelSyncError';
import { ChannelsListSkeleton } from './OrdersSkeleton';
import { channelStatusTone } from './orderUi';

const PLATFORMS: ChannelPlatform[] = ['naver', 'cafe24', 'shopify'];

export function ChannelsTab() {
    const { t } = useTranslation();
    const { workspaceOwnerId: userId, isWorkspaceReady } = useActiveWorkspace();
    const { data: channels = EMPTY_ARRAY, isLoading } = useSalesChannels(userId);
    const disconnect = useDisconnectChannel(userId);
    const sync = useSyncOrders(userId);
    const setAutoFulfill = useSetAutoFulfill(userId);
    const [connectPlatform, setConnectPlatform] = useState<ChannelPlatform | null>(null);

    const handleSync = async (connectionId?: string) => {
        const { show } = useToastStore.getState();
        try {
            const res = await sync.mutateAsync(connectionId);
            const total = res.results.reduce((n, r) => n + (r.upserted ?? 0), 0);
            const failed = res.results.filter((r) => !r.ok);
            if (failed.length) {
                show(t('orders.channel.syncPartial', { n: total, err: failed[0]?.error ?? '' }));
            } else {
                show(t('orders.channel.syncOk', { n: total }), 'success');
            }
        } catch (e) {
            // Raw server messages can run long; a fixed-position toast cannot wrap like the old
            // inline paragraph did, so reuse the truncating resolver the global error bridge uses.
            show(formatChannelSyncError(t, e));
        }
    };

    return (
        <div className="space-y-5">
            <p className="text-[13px] leading-relaxed text-muted tracking-[0.14px]">{t('orders.channel.intro')}</p>

            <div className="flex flex-wrap items-center gap-2">
                {PLATFORMS.map((p) => (
                    <Button variant="outline" size="sm" key={p} onClick={() => setConnectPlatform(p)}>
                        <Link2 size={14} strokeWidth={1.75} />
                        {t(`orders.channel.connect.${p}`)}
                    </Button>
                ))}
                {channels.length > 0 ? (
                    <SurfaceButton
                        onClick={() => void handleSync()}
                        disabled={sync.isPending}
                        icon={
                            <RefreshCw
                                size={13}
                                strokeWidth={2}
                                className={sync.isPending ? 'animate-spin' : undefined}
                            />
                        }
                    >
                        {t('orders.channel.syncAll')}
                    </SurfaceButton>
                ) : null}
            </div>

            {/* While memberships resolve the owner id is empty and the query is disabled —
                show the skeleton rather than a misleading "no channels" state. */}
            {isLoading || !isWorkspaceReady ? (
                <ChannelsListSkeleton />
            ) : channels.length === 0 ? (
                <EmptyState icon={<Store size={20} strokeWidth={1.5} />} message={t('orders.channel.empty')} />
            ) : (
                <div className="space-y-2.5">
                    {channels.map((c) => (
                        <ChannelCard
                            key={c.id}
                            channel={c}
                            busy={sync.isPending || disconnect.isPending || setAutoFulfill.isPending}
                            onSync={() => void handleSync(c.id)}
                            onToggleAutoFulfill={(enabled) => setAutoFulfill.mutate({ connectionId: c.id, enabled })}
                            onDisconnect={async () => {
                                if (
                                    await confirmDialog({
                                        message: t('orders.channel.disconnectConfirm'),
                                        tone: 'danger',
                                    })
                                ) {
                                    disconnect.mutate(c.id);
                                }
                            }}
                        />
                    ))}
                </div>
            )}

            <ConnectChannelModal
                open={!!connectPlatform}
                platform={connectPlatform}
                onClose={() => setConnectPlatform(null)}
            />
        </div>
    );
}

function ChannelCard({
    channel,
    busy,
    onSync,
    onDisconnect,
    onToggleAutoFulfill,
}: {
    channel: SalesChannelConnection;
    busy: boolean;
    onSync: () => void;
    onDisconnect: () => Promise<void>;
    onToggleAutoFulfill: (enabled: boolean) => void;
}) {
    const { t } = useTranslation();
    return (
        <Card className="flex flex-wrap items-center justify-between gap-3 transition-colors hover:border-black/10">
            <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                    <p className="truncate text-sm font-medium text-primary tracking-[0.14px]">
                        {channel.display_name || channel.shop_identifier}
                    </p>
                    <Badge tone={channelStatusTone(channel.status)} size="sm">
                        {t(`orders.channel.status.${channel.status}`, { defaultValue: channel.status })}
                    </Badge>
                    <Badge tone="soft" size="sm">
                        {t(`orders.channel.platform.${channel.platform}`, { defaultValue: channel.platform })}
                    </Badge>
                </div>
                <p className="mt-1 text-xs text-muted tracking-[0.14px]">
                    {channel.shop_identifier}
                    {channel.last_polled_at
                        ? ` · ${t('orders.channel.lastSync', { at: formatDateShort(channel.last_polled_at) })}`
                        : ''}
                </p>
                <label className="mt-2 flex cursor-pointer items-center gap-2 text-xs text-secondary tracking-[0.14px]">
                    <input
                        type="checkbox"
                        className={checkboxCls}
                        checked={channel.auto_fulfill_on_shipped}
                        disabled={busy}
                        onChange={(e) => onToggleAutoFulfill(e.target.checked)}
                    />
                    {t('orders.channel.autoFulfill')}
                </label>
                {channel.last_error ? (
                    <p className={cn(formErrorCls, 'mt-1.5 leading-relaxed')}>{channel.last_error}</p>
                ) : null}
            </div>
            <div className="flex shrink-0 gap-1.5">
                <Button variant="outline" size="sm" disabled={busy} onClick={onSync}>
                    <RefreshCw size={13} strokeWidth={1.75} />
                    {t('orders.channel.sync')}
                </Button>
                <Button
                    variant="outline"
                    size="sm"
                    disabled={busy}
                    onClick={onDisconnect}
                    className="hover:text-danger hover:border-danger/25"
                >
                    {t('orders.channel.disconnect')}
                </Button>
            </div>
        </Card>
    );
}
