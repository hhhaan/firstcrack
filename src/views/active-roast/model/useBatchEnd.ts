import type { DropOnset } from '@features/active-roast/lib/drop-transition';
import { useRoastingStore } from '@features/active-roast/model/status';
import type { DischargeDelivery } from '@features/machine-control';
import { logger } from '@shared/lib/logger';
import { captureAutoDetectionManualFallback } from '@shared/lib/sentry';
import { type RefObject, useCallback, useLayoutEffect, useRef } from 'react';
import type { UseRoastLifecycleReturn } from './useRoastLifecycle';
import type { useRoastSaveFlow } from './useRoastSaveFlow';
import type { LiveRoastPoint } from './useSidecarPolling';

interface UseBatchEndParams {
    lifecycle: Pick<UseRoastLifecycleReturn, 'finishDrop' | 'confirmEndRoast' | 'cancelDrop'>;
    livePoints: LiveRoastPoint[];
    saveFlow: Pick<ReturnType<typeof useRoastSaveFlow>, 'confirmEndRoast' | 'flow'>;
    detection: {
        holdAutoChargeUntilRecovery: () => void;
        holdAutoDrop: () => void;
        releaseAutoDropHold: () => void;
    };
    /** Automatic Drop is wired before this hook runs; it reaches Drop through this ref. */
    dropRef: RefObject<(onset?: DropOnset) => void>;
}

/**
 * The batch end transitions: Drop (manual, automatic, discharge command), End, Drop cancel.
 * Owns which detectors are armed afterwards and the Replay restore / summary close order.
 */
export const useBatchEnd = ({ lifecycle, livePoints, saveFlow, detection, dropRef }: UseBatchEndParams) => {
    const { holdAutoChargeUntilRecovery, holdAutoDrop, releaseAutoDropHold } = detection;

    const drop = useCallback(
        (onset?: DropOnset) => {
            return lifecycle.finishDrop({
                livePoints,
                onset,
                commitSummary: saveFlow.confirmEndRoast,
                holdAutoChargeUntilRecovery,
            });
        },
        [lifecycle, livePoints, saveFlow, holdAutoChargeUntilRecovery],
    );
    useLayoutEffect(() => {
        dropRef.current = drop;
    }, [drop, dropRef]);

    const markDrop = useCallback(() => {
        captureAutoDetectionManualFallback('drop');
        drop();
    }, [drop]);

    const end = useCallback(() => {
        lifecycle.confirmEndRoast(saveFlow.confirmEndRoast);
        // End mid-roast empties the drum like a Drop: the BT fall must not read as the next Charge.
        holdAutoChargeUntilRecovery();
    }, [lifecycle, saveFlow, holdAutoChargeUntilRecovery]);

    const holdAutoDropRef = useRef(holdAutoDrop);
    const releaseAutoDropHoldRef = useRef(releaseAutoDropHold);
    useLayoutEffect(() => {
        holdAutoDropRef.current = holdAutoDrop;
        releaseAutoDropHoldRef.current = releaseAutoDropHold;
    }, [holdAutoDrop, releaseAutoDropHold]);
    // Drop mark at the sample the command was sent. A delivery that was not accepted is not a Drop.
    const onDischargeDelivery = useCallback(
        (event: DischargeDelivery) => {
            if (event.phase === 'started') {
                holdAutoDropRef.current();
                return;
            }
            releaseAutoDropHoldRef.current();
            if (event.accepted) dropRef.current({ timeSec: event.timeSec, bt: event.bt });
        },
        [dropRef],
    );

    const cancelDrop = useCallback(
        (replay: { restore: (replayActive: boolean) => void }) => {
            const sessionId = saveFlow.flow.summaryData?.sessionId;
            const restore = useRoastingStore.getState().completed?.restore;
            if (!sessionId || restore?.sessionId !== sessionId) return;
            if (!lifecycle.cancelDrop(sessionId)) {
                logger.capture(new Error('Roast summary Drop cancellation failed'));
                return;
            }
            replay.restore(restore?.replayActive ?? false);
            saveFlow.flow.closeSummary();
        },
        [lifecycle, saveFlow.flow],
    );

    return { markDrop, end, onDischargeDelivery, cancelDrop };
};
