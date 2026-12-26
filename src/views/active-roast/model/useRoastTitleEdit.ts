import { useActiveWorkspace } from '@entities/organization';
import { isChargedPhase, useRoastingStore } from '@features/active-roast/model/status';

/** A null session edits the title of the next batch before its Charge. */
export const useRoastTitleEdit = (sessionId: string | null, fallbackTitle: string) => {
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();
    const ownerMatches = useRoastingStore(
        (state) => (sessionId ? state.sessionOwnerId : state.prepared.workspaceOwnerId) === workspaceOwnerId,
    );
    const phaseMatches = useRoastingStore((state) =>
        sessionId ? state.phase === 'roasting' && state.sessionId === sessionId : !isChargedPhase(state.phase),
    );
    const editableTitle = useRoastingStore((state) =>
        sessionId
            ? (state.activeSelection?.identity?.title ?? fallbackTitle)
            : (state.prepared.title ?? state.prepared.beanName ?? ''),
    );
    const canWrite = isWorkspaceReady && !!workspaceOwnerId && ownerMatches && phaseMatches;

    const save = (draft: string) => {
        if (!canWrite) return;
        const state = useRoastingStore.getState();
        if (sessionId) state.setRunningBatchTitle(sessionId, draft);
        else state.setPreparedTitle(draft, workspaceOwnerId);
    };

    return { editableTitle, canWrite, save };
};
