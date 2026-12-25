import { logger } from '@shared/lib/logger';
import { deleteBbpTsv, deleteSessionTsv } from '@shared/lib/tsv-writer';
import { BBP_INPROGRESS_ID, useBbpStore } from '../model/bbp';
import { forgetRoastCharges } from '../model/pendingRoastCharges';
import { clearPendingRoastSave, listPendingRoastSaves } from '../model/pendingRoastSave';
import { useRoastingStore } from '../model/status';

/**
 * Removes the local roast records of a deleted account's workspace, including their curve files.
 * A roast it recorded for another workspace belongs to that workspace and stays in its recovery list.
 */
export async function forgetAccountRoasts(userId: string): Promise<void> {
    const files: Promise<void>[] = [];
    try {
        for (const { params } of listPendingRoastSaves()) {
            if (params.userId !== userId) continue;
            clearPendingRoastSave(userId, params.sessionId);
            if (params.sessionId) files.push(deleteSessionTsv(params.sessionId), deleteBbpTsv(params.sessionId));
        }
    } catch (error) {
        logger.capture(error, { context: 'account deletion pending roasts' });
    }
    forgetRoastCharges(userId);
    const bbp = useBbpStore.getState();
    if (bbp.active && bbp.ownerId === userId) {
        bbp.abort();
        files.push(deleteBbpTsv(BBP_INPROGRESS_ID));
    }
    if (useRoastingStore.getState().completed?.snapshot.sessionOwnerId === userId)
        useRoastingStore.setState({ completed: null, reviewSessionId: null });
    // tsv-writer reports its own failures.
    await Promise.allSettled(files);
}
