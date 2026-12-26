import { useRoastTimeDays } from '@entities/roast';
import { formatDateLocal } from '@shared/lib/rrule';
import { useEffect, useMemo } from 'react';
import { buildRoastTimeStats } from '../lib/roast-time-stats';
import { useLastSeenRoastTime } from './useLastSeenRoastTime';

export const useRoastTimeStats = (workspaceOwnerId: string) => {
    const { data, isError, fetchStatus, refetch } = useRoastTimeDays(workspaceOwnerId);
    const { lastSeen, remember } = useLastSeenRoastTime(workspaceOwnerId);
    const stats = useMemo(() => data && buildRoastTimeStats(data, new Date(), lastSeen), [data, lastSeen]);
    const totalSeconds = stats?.totalSeconds;
    const loaded = fetchStatus === 'idle' && !isError;
    useEffect(() => {
        if (loaded && totalSeconds !== undefined) {
            remember({ seconds: totalSeconds, day: formatDateLocal(new Date()) });
        }
    }, [loaded, remember, totalSeconds]);
    return { stats, isError, refetch };
};
