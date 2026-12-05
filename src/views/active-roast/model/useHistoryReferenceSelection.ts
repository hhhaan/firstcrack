import { useLatestCompletedRoast } from '@entities/roast';
import { type HistoryReference, toHistoryReference } from '@widgets/history-reference/model/reference';
import { useCallback, useMemo, useState } from 'react';

type Input = {
    workspaceOwnerId: string;
    /** The connected machine. Its own last batch is the previous batch; with none, the workspace's. */
    machineId: string | null;
    /** A charged batch keeps the reference it started with, so Replay never switches curves mid-roast. */
    charged: boolean;
};

/**
 * The saved roast drawn behind the live curve. "Previous batch" is a choice that stays: it moves to
 * each batch as it is saved, until the user picks something else.
 */
export const useHistoryReferenceSelection = ({ workspaceOwnerId, machineId, charged }: Input) => {
    const [chosen, setChosen] = useState<HistoryReference | 'previous' | null>(null);
    const [followed, setFollowed] = useState<HistoryReference | null>(null);
    const { data: latest } = useLatestCompletedRoast(workspaceOwnerId, machineId);
    const previousBatch = useMemo(
        () => (latest ? toHistoryReference(latest, workspaceOwnerId) : null),
        [latest, workspaceOwnerId],
    );
    const followsPrevious = chosen === 'previous';
    if (followsPrevious && !charged && followed !== previousBatch) setFollowed(previousBatch);

    const choose = useCallback((reference: HistoryReference | null) => setChosen(reference), []);
    const choosePrevious = useCallback(() => {
        setChosen('previous');
        // A click applies now, even mid-roast, like choosing from history.
        setFollowed(previousBatch);
    }, [previousBatch]);

    return {
        historyReference: followsPrevious ? followed : chosen,
        choose,
        choosePrevious,
        previousBatch,
        followsPrevious,
    };
};
