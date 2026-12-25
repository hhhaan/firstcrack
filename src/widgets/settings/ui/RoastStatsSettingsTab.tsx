import { useActiveWorkspace } from '@entities/organization';
import { useRoastTimeStats } from '@features/roast-time-stats';
import { Card } from '@shared/ui/Card';
import { EmptyState } from '@shared/ui/EmptyState';
import { Skeleton } from '@shared/ui/Skeleton';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { CircleAlert } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { RoastStatsCard } from './RoastStatsCard';
import { SettingsSection } from './SettingsSection';

const Stats = ({ ownerId }: { ownerId: string }) => {
    const { t } = useTranslation();
    const { stats, isError, refetch } = useRoastTimeStats(ownerId);

    return (
        <SettingsSection className="@container">
            {stats ? (
                <RoastStatsCard key={stats.totalSeconds} stats={stats} />
            ) : isError ? (
                <EmptyState
                    icon={<CircleAlert size={20} strokeWidth={1.5} />}
                    message={t('settings.tabs.stats.loadError')}
                    action={<SurfaceButton onClick={() => void refetch()}>{t('app.retry')}</SurfaceButton>}
                />
            ) : (
                <Card aria-busy="true" padding="none" className="flex flex-col gap-6 p-5.5">
                    <Skeleton width={220} height={80} />
                    <Skeleton height={130} />
                    <Skeleton height={44} />
                </Card>
            )}
        </SettingsSection>
    );
};

export function RoastStatsSettingsTab() {
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();
    const ownerId = isWorkspaceReady ? workspaceOwnerId : '';
    return <Stats key={ownerId} ownerId={ownerId} />;
}
