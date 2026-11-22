import { BBP_INPROGRESS_ID, useBbpStore } from '@features/active-roast/model/bbp';
import { writeRoastLiveMarker } from '@features/active-roast/model/roastLiveMarker';
import { isChargedPhase, useRoastingStore } from '@features/active-roast/model/status';
import { deleteBbpTsv } from '@shared/lib/tsv-writer';
import type { LiveRoastPoint, LogEntry } from '@shared/types/roast';

/**
 * User pressed Disconnect and the sidecar released the link.
 * Link loss does not come through here, so an in-progress roast stays.
 * The live screen goes idle: no preheat, no BBP, no Charge wait.
 * An unsubmitted Drop summary stays so that batch can still be saved.
 * Disconnecting mid-roast leaves beans in the drum: the hopper and automatic Charge stay held
 * until the operator confirms, the same as after a reload.
 */
export const applyExplicitDisconnectReset = (
    setLivePoints: (points: LiveRoastPoint[]) => void,
    setLogEntries: (entries: LogEntry[]) => void,
): void => {
    useBbpStore.getState().abort();
    void deleteBbpTsv(BBP_INPROGRESS_ID);

    const store = useRoastingStore.getState();
    const unsaved = store.completed?.submitted === false ? store.completed : null;
    // A hold already waiting for confirmation survives the disconnect too.
    const cutOff =
        isChargedPhase(store.phase) && store.sessionId
            ? { owner: store.sessionOwnerId, sessionId: store.sessionId, chargedAtMs: store.roastStartMs }
            : store.interruptedRoast && { owner: null, ...store.interruptedRoast };
    store.reset();
    if (cutOff) writeRoastLiveMarker(cutOff);
    useRoastingStore.setState({
        sidecarConnected: false,
        ...(unsaved && { completed: unsaved }),
        ...(cutOff && { interruptedRoast: { sessionId: cutOff.sessionId, chargedAtMs: cutOff.chargedAtMs } }),
    });

    setLivePoints([]);
    setLogEntries([]);
};
