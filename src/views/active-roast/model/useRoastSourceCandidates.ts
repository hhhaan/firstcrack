import { activeBeans } from '@entities/bean/lib';
import { useBeans } from '@entities/bean/queries';
import { useBlends } from '@entities/blend';
import { activeBlends } from '@entities/blend/lib';
import {
    profileSourceCandidates,
    registeredProfileSourceCandidates,
    useProfileSourceHistory,
    useRoastProfiles,
} from '@entities/roast-profile';
import { useMemo } from 'react';

export const useRoastSourceCandidates = (ownerId: string, profileId: string | null) => {
    const beans = useBeans(ownerId);
    const blends = useBlends(ownerId);
    const profiles = useRoastProfiles(ownerId);
    const history = useProfileSourceHistory(ownerId, profileId);
    // An archived source drops out of the picker and the automatic default, like a deleted one.
    const pickBeans = useMemo(() => activeBeans(beans.data ?? []), [beans.data]);
    const pickBlends = useMemo(() => activeBlends(blends.data ?? []), [blends.data]);
    const candidates = useMemo(
        () =>
            profileSourceCandidates(
                profiles.data?.find((p) => p.id === profileId) ?? null,
                history.data ?? [],
                pickBeans,
                pickBlends,
            ),
        [profiles.data, profileId, history.data, pickBeans, pickBlends],
    );
    const registeredCandidates = useMemo(
        () =>
            registeredProfileSourceCandidates(
                profiles.data?.find((p) => p.id === profileId) ?? null,
                pickBeans,
                pickBlends,
            ),
        [profiles.data, profileId, pickBeans, pickBlends],
    );
    return {
        candidates,
        registeredSources: {
            profileId,
            workspaceOwnerId: ownerId,
            candidates: registeredCandidates,
            ready: Boolean(ownerId) && beans.isSuccess && blends.isSuccess && profiles.isSuccess,
        },
        ready: beans.isSuccess && blends.isSuccess && profiles.isSuccess && (!profileId || history.isSuccess),
    };
};
