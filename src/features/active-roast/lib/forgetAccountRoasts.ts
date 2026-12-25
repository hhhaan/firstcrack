import { logger } from '@shared/lib/logger';
import { deleteBbpTsv, deleteSessionTsv } from '@shared/lib/tsv-writer';
import { BBP_INPROGRESS_ID, forgetLiveBbp, useBbpStore } from '../model/bbp';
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
    // Same rule as the stored wait: one without an owner was recorded on this device and goes too.
    const active = bbp.active && (bbp.ownerId === userId || !bbp.ownerId);
    if (active) bbp.abort();
    // A chart-only wait writes no file, so the one on disk may be another workspace's.
    const wroteFile = active && bbp.recording;
    if (forgetLiveBbp(userId) || wroteFile) files.push(deleteBbpTsv(BBP_INPROGRESS_ID));
    const completed = useRoastingStore.getState().completed?.snapshot;
    if (completed?.sessionOwnerId === userId) {
        files.push(deleteSessionTsv(completed.sessionId), deleteBbpTsv(completed.sessionId));
        useRoastingStore.setState({ completed: null, reviewSessionId: null });
    }
    // tsv-writer reports its own failures.
    await Promise.allSettled(files);
}
