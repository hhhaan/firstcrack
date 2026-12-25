import { useRoastTimeDays } from '@entities/roast';
import { formatDateLocal } from '@shared/lib/rrule';
import { useEffect, useMemo } from 'react';
import { buildRoastTimeStats } from '../lib/roast-time-stats';
import { useLastSeenRoastTime } from './useLastSeenRoastTime';

/** Lifetime stats, compared with what this device last showed. Remount with a key for another workspace. */
export const useRoastTimeStats = (workspaceOwnerId: string) => {
    const { data, isError, fetchStatus, refetch } = useRoastTimeDays(workspaceOwnerId);
    const { lastSeen, remember } = useLastSeenRoastTime(workspaceOwnerId);
    const stats = useMemo(() => data && buildRoastTimeStats(data, new Date(), lastSeen), [data, lastSeen]);
    const totalSeconds = stats?.totalSeconds;
    // Not while the cached total is still being replaced, or the new time would lose its date.
    const loaded = fetchStatus === 'idle' && !isError;
    useEffect(() => {
        if (loaded && totalSeconds !== undefined) {
            remember({ seconds: totalSeconds, day: formatDateLocal(new Date()) });
        }
    }, [loaded, remember, totalSeconds]);
    return { stats, isError, refetch };
};
