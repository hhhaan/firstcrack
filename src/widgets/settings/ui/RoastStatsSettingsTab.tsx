import { useActiveWorkspace } from '@entities/organization';
import { useRoastTimeStats } from '@features/roast-time-stats';
import { Card } from '@shared/ui/Card';
import { Skeleton } from '@shared/ui/Skeleton';
import { RoastStatsCard, RoastStatsUnavailableCard } from './RoastStatsCard';
import { SettingsSection } from './SettingsSection';

const Stats = ({ ownerId }: { ownerId: string }) => {
    const { stats, isError, refetch } = useRoastTimeStats(ownerId);

    return (
        <SettingsSection className="@container">
            {stats ? (
                <RoastStatsCard key={stats.totalSeconds} stats={stats} />
            ) : isError ? (
                <RoastStatsUnavailableCard onRetry={() => void refetch()} />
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
