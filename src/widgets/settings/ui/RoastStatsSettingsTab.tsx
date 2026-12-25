import { useActiveWorkspace } from '@entities/organization';
import { type RoastTimeDay, useRoastTimeDays } from '@entities/roast';
import { buildRoastTimeStats, useLastSeenRoastTime } from '@features/roast-time-stats';
import { Card } from '@shared/ui/Card';
import { EmptyState } from '@shared/ui/EmptyState';
import { Skeleton } from '@shared/ui/Skeleton';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { format } from 'date-fns';
import { CircleAlert } from 'lucide-react';
import { useEffect, useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { RoastStatsCard } from './RoastStatsCard';
import { SettingsSection } from './SettingsSection';

const Stats = ({ ownerId, days, loaded }: { ownerId: string; days: RoastTimeDay[]; loaded: boolean }) => {
    const { lastSeen, remember } = useLastSeenRoastTime(ownerId);
    const stats = useMemo(() => buildRoastTimeStats(days, new Date(), lastSeen), [days, lastSeen]);
    const { totalSeconds } = stats;
    // Not while the cached total is still being replaced, or the new time would lose its date.
    useEffect(() => {
        if (loaded) remember({ seconds: totalSeconds, day: format(new Date(), 'yyyy-MM-dd') });
    }, [loaded, remember, totalSeconds]);
    return <RoastStatsCard key={totalSeconds} stats={stats} />;
};

export function RoastStatsSettingsTab() {
    const { t } = useTranslation();
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();
    const ownerId = isWorkspaceReady ? workspaceOwnerId : '';
    const query = useRoastTimeDays(ownerId);

    return (
        <SettingsSection className="@container">
            {query.data ? (
                <Stats key={ownerId} ownerId={ownerId} days={query.data} loaded={query.fetchStatus === 'idle'} />
            ) : query.isError ? (
                <EmptyState
                    icon={<CircleAlert size={20} strokeWidth={1.5} />}
                    message={t('settings.tabs.stats.loadError')}
                    action={
                        <SurfaceButton onClick={() => void query.refetch()}>
                            {t('settings.tabs.stats.retry')}
                        </SurfaceButton>
                    }
                />
            ) : (
                <Card aria-busy="true" padding="none" className="flex flex-col gap-6 p-5.5">
                    <Skeleton width={220} height={80} />
                    <Skeleton height={36} />
                    <Skeleton height={130} />
                    <Skeleton height={44} />
                </Card>
            )}
        </SettingsSection>
    );
}
