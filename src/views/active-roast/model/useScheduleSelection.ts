import { invalidateScheduledBatchQueries, useDayBatches } from '@entities/plan';
import { getRemainingDayBatches } from '@features/active-roast/lib/remaining-day-batches';
import { startSelectedContinueBatch } from '@features/active-roast/lib/startNextFromContinue';
import { isChargedPhase, useRoastingStore } from '@features/active-roast/model/status';
import { i18n } from '@shared/i18n';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { logger } from '@shared/lib/logger';
import { useToastStore } from '@shared/store/toast';
import type { PlanBatchWithProgress } from '@shared/types/database.types';
import { useQueryClient } from '@tanstack/react-query';
import { format } from 'date-fns';
import { useCallback, useMemo, useRef } from 'react';

export type ScheduleSelection = {
    batches: PlanBatchWithProgress[];
    onChoose: (batch: PlanBatchWithProgress) => Promise<void>;
};

/** Today's open batches for the header bean menu. Choosing one links it to the next Charge. */
export const useScheduleSelection = (ownerId: string, enabled: boolean): ScheduleSelection => {
    const qc = useQueryClient();
    const { data = EMPTY_ARRAY } = useDayBatches(enabled ? ownerId : '', format(new Date(), 'yyyy-MM-dd'));
    const batches = useMemo(
        () =>
            // Started batches come first so they get finished. The rest keep the schedule order.
            getRemainingDayBatches(data)
                .filter((batch) => batch.bean_id || batch.blend_id)
                .sort((a, b) => Number(b.completed_sessions > 0) - Number(a.completed_sessions > 0)),
        [data],
    );
    const requestRef = useRef(0);
    const onChoose = useCallback(
        async (batch: PlanBatchWithProgress) => {
            const request = ++requestRef.current;
            const before = useRoastingStore.getState();
            if (isChargedPhase(before.phase)) return;
            // A Charge, another pick or a workspace change while the request ran wins.
            const isCurrent = () => {
                const now = useRoastingStore.getState();
                // Defaults and the target's own bean fill in by themselves, so they are not picks.
                const sourcePicked =
                    now.prepared.sourceOrigin === 'user' &&
                    (now.prepared.beanId !== before.prepared.beanId ||
                        now.prepared.blendId !== before.prepared.blendId);
                const targetPicked =
                    now.prepared.profileUserSelected && now.prepared.profileId !== before.prepared.profileId;
                return (
                    request === requestRef.current &&
                    !isChargedPhase(now.phase) &&
                    now.sessionId === before.sessionId &&
                    now.prepared.workspaceOwnerId === ownerId &&
                    !sourcePicked &&
                    !targetPicked &&
                    now.prepared.planBatchHandoff === before.prepared.planBatchHandoff
                );
            };
            try {
                const handoff = await startSelectedContinueBatch(ownerId, batch);
                if (isCurrent()) useRoastingStore.getState().startBatch(handoff);
            } catch (error) {
                logger.error('Failed to start batch from the roast header:', error);
                if (isCurrent()) useToastStore.getState().show(i18n.t('activeRoast.summary.batchUnavailable'));
            }
            invalidateScheduledBatchQueries(qc);
        },
        [ownerId, qc],
    );
    return { batches, onChoose };
};
