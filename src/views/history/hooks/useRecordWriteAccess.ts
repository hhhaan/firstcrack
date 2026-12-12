import { useActiveWorkspace } from '@entities/organization';
import { useWriteAccess } from '@shared/lib/features';
import type { RoastSession } from '@shared/types/database.types';

/** One write rule for every History editor: writable plan, workspace ready, and the record belongs to that workspace. */
export const useRecordWriteAccess = (session: Pick<RoastSession, 'user_id'>) => {
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();
    const planWritable = useWriteAccess();
    return {
        workspaceOwnerId,
        canWrite: planWritable && isWorkspaceReady && !!workspaceOwnerId && session.user_id === workspaceOwnerId,
    };
};
