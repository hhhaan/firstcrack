import { useActiveWorkspace } from '@entities/organization';
import { dayBatchesQuery, invalidateScheduledBatchQueries, planKeys, useDayBatches } from '@entities/plan';
import { splitBatchBbp } from '@features/active-roast/lib/batch-timeline';
import { getRemainingDayBatches } from '@features/active-roast/lib/remaining-day-batches';
import { discardPendingStarterRoast } from '@features/active-roast/lib/resumePendingRoastSave';
import type { RoastSummaryForm } from '@features/active-roast/lib/roastSummarySchema';
import { formatRoastSaveError } from '@features/active-roast/lib/saveErrorClassification';
import { startSelectedContinueBatch } from '@features/active-roast/lib/startNextFromContinue';
import { toPlanBatchHandoff } from '@features/active-roast/lib/toPlanBatchHandoff';
import { type CompletedRoastSnapshot, selectRoastSelection } from '@features/active-roast/model/batch';
import { useBbpStore } from '@features/active-roast/model/bbp';
import {
    clearPendingRoastSave,
    createPendingRoastSave,
    listPendingRoastSaves,
    type PendingRoastParams,
    readPendingRoastSave,
    writePendingRoastSave,
} from '@features/active-roast/model/pendingRoastSave';
import { getRoastSettings } from '@features/active-roast/model/settings';
import { isChargedPhase, type RoastPhase, useRoastingStore } from '@features/active-roast/model/status';
import { type SaveRoastFormData, useSaveRoast } from '@features/active-roast/model/useSaveRoast';
import { useUploadRoastProfile } from '@features/upload-roast-profile';
import { i18n } from '@shared/i18n';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { logger } from '@shared/lib/logger';
import { roastChargeKeys } from '@shared/lib/query-keys';
import { useAuthStore } from '@shared/store/auth';
import { useToastStore } from '@shared/store/toast';
import type { PlanBatchHandoff, PlanBatchWithProgress } from '@shared/types/database.types';
import type { LogEntry } from '@shared/types/roast';
import { useQueryClient } from '@tanstack/react-query';
import { message } from '@tauri-apps/plugin-dialog';
import { format } from 'date-fns';
import { useCallback, useEffect, useRef, useState } from 'react';
import { type RoastSummaryData, useRoastCompletionFlow } from './useRoastCompletionFlow';

export interface UseRoastSaveFlowParams {
    rawBT: number | null;
    ambientTemperature?: number | null;
    ambientHumidity?: number | null;
    onResetActiveRoast: () => void;
    starter?: boolean;
    /**
     * `null` forces an empty saved profile. `undefined` keeps the batch selection.
     * A history target is not a registered profile, so the summary profile stays blank.
     * Saving the last history-or-profile choice as the used profile is deferred.
     */
    savedProfileId?: () => string | null | undefined;
}

/** After save, load fresh day batches and keep remaining as rows (materialize on select). */
export async function resolveContinueCandidates(params: {
    preferBatchId: string | null;
    fetchDayBatches: () => Promise<PlanBatchWithProgress[]>;
}): Promise<PlanBatchWithProgress[]> {
    const fresh = await params.fetchDayBatches();
    return getRemainingDayBatches(fresh, { preferBatchId: params.preferBatchId });
}

/** Next Charge already owns the machine — A's save must not mutate it. */
export const isLiveDetachedFromPending = (
    live: { sessionId: string | null; phase: RoastPhase; awaitingNextCharge: boolean },
    pendingSessionId: string | null | undefined,
): boolean =>
    Boolean(live.sessionId && live.sessionId !== pendingSessionId) ||
    Boolean(live.awaitingNextCharge && !isChargedPhase(live.phase));

export const useRoastSaveFlow = (params: UseRoastSaveFlowParams) => {
    const { rawBT, ambientTemperature, ambientHumidity, onResetActiveRoast, savedProfileId, starter = false } = params;
    const savedProfileIdRef = useRef(savedProfileId);
    useEffect(() => {
        savedProfileIdRef.current = savedProfileId;
    }, [savedProfileId]);
    const planBatchHandoff = useRoastingStore((state) => selectRoastSelection(state).planBatchHandoff);
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();
    const today = format(new Date(), 'yyyy-MM-dd');
    const { data: dayBatches = EMPTY_ARRAY } = useDayBatches(
        isWorkspaceReady && !starter ? workspaceOwnerId : '',
        today,
    );
    const qc = useQueryClient();

    const flow = useRoastCompletionFlow();
    const summaryOwnerId = useRoastingStore((state) => state.completed?.snapshot.sessionOwnerId ?? null);
    const { mutateAsync: syncRoastCurve } = useUploadRoastProfile();
    const { startSave } = useSaveRoast(planBatchHandoff, syncRoastCurve);
    // Holds the running operation. A finished one must not release its successor.
    const submitting = useRef<symbol | null>(null);
    const [isSaving, setIsSaving] = useState(false);
    const beginSubmit = useCallback(() => {
        const token = Symbol('roast-submit');
        submitting.current = token;
        setIsSaving(true);
        return () => {
            if (submitting.current !== token) return;
            submitting.current = null;
            setIsSaving(false);
        };
    }, []);

    // Everything but the form and log entries is identical between the two snapshots.
    const snapshotParams = useCallback(
        (
            formData: SaveRoastFormData,
            logEntries: LogEntry[],
            snapshot?: CompletedRoastSnapshot | null,
        ): PendingRoastParams => {
            const state = useRoastingStore.getState();
            const selection = selectRoastSelection(state);
            const savedSessionId = snapshot?.sessionId ?? state.sessionId;
            const capture = snapshot ? snapshot.bbpCapture : state.bbpCapture;
            const result = capture && capture.sessionId === savedSessionId ? splitBatchBbp(capture).bbp : null;
            const bbp = capture
                ? result
                    ? {
                          sessionId: capture.sessionId,
                          seconds: result.seconds,
                          chargeTemp: result.chargeTemp,
                          events: result.events,
                      }
                    : null
                : useBbpStore.getState().finalized;
            const forcedProfileId = savedProfileIdRef.current?.();
            const profileId =
                forcedProfileId !== undefined ? forcedProfileId : (snapshot?.selection ?? selection).profileId;
            const batchName =
                formData.batchName === undefined
                    ? snapshot?.selection.identity?.title
                    : formData.batchName?.trim() || null;
            return {
                formData: { ...formData, batchName },
                userId: snapshot?.sessionOwnerId ?? useRoastingStore.getState().sessionOwnerId ?? workspaceOwnerId,
                actorId: snapshot?.sessionUserId ?? state.sessionUserId,
                elapsed: snapshot?.elapsed ?? state.elapsed,
                roastStartTime: snapshot?.roastStartMs ?? useRoastingStore.getState().roastStartMs,
                rawBT: snapshot ? snapshot.rawBT : rawBT,
                ambientTemperature,
                ambientHumidity,
                selectedBlendId: (snapshot ? snapshot.selection.blendId : selection.blendId) ?? null,
                selectedBeanId: snapshot ? snapshot.selection.beanId : selection.beanId,
                targetProfileId: profileId,
                batchTitleNumbering: getRoastSettings().batchTitleNumbering,
                totalBatchPrefix: getRoastSettings().totalBatchPrefix,
                profileBatchPrefix: getRoastSettings().profileBatchPrefix,
                dayBatchPrefix: getRoastSettings().dayBatchPrefix,
                batchTitleDaily: getRoastSettings().batchTitleDaily,
                planBatchHandoff: starter
                    ? null
                    : snapshot
                      ? snapshot.selection.planBatchHandoff
                      : selection.planBatchHandoff,
                sessionId: savedSessionId,
                handoffBeanName: snapshot ? snapshot.selection.beanName : selection.beanName,
                logEntries,
                machineSnapshot: snapshot ? snapshot.machineSnapshot : useRoastingStore.getState().machineSnapshot,
                bbpCapture: capture ?? null,
                bbpSummary: savedSessionId && bbp?.sessionId === savedSessionId ? bbp : null,
            };
        },
        [workspaceOwnerId, rawBT, ambientTemperature, ambientHumidity, starter],
    );

    const nextStarting = useRef(false);
    const flowEpoch = useRef(0);
    const flowOwner = useRef(workspaceOwnerId);
    useEffect(() => {
        flowOwner.current = workspaceOwnerId;
        return () => {
            flowEpoch.current += 1;
        };
    }, [workspaceOwnerId]);

    const handleSave = useCallback(
        async (formData: RoastSummaryForm) => {
            if (submitting.current) return;
            const release = beginSubmit();
            const epoch = flowEpoch.current;
            let sharedSaveOwnsFailure = false;
            try {
                const frozen = flow.summaryData;
                const completed = useRoastingStore.getState().completed;
                if (!frozen?.sessionId || completed?.snapshot.sessionId !== frozen.sessionId || !completed.summary)
                    return;
                const frozenId = frozen.sessionId;
                const snapshot = completed.snapshot;
                const liveOwner = snapshot.sessionOwnerId ?? workspaceOwnerId;
                const existing = frozenId
                    ? (readPendingRoastSave(liveOwner, frozenId) ??
                      readPendingRoastSave(workspaceOwnerId, frozenId) ??
                      listPendingRoastSaves().find((p) => p.params.sessionId === frozenId) ??
                      null)
                    : null;
                const ownerId = existing?.params.userId ?? liveOwner;
                const frozenHandoff = starter
                    ? null
                    : (existing?.params.planBatchHandoff ?? frozen?.planBatchHandoff ?? null);
                let linkedBatch: PlanBatchHandoff | null = null;
                if (!starter && !frozenHandoff && formData.linkMode === 'schedule' && formData.planBatchId) {
                    const row = dayBatches.find((b) => b.id === formData.planBatchId);
                    if (row) linkedBatch = toPlanBatchHandoff(row);
                }

                // Durable intent: written BEFORE any auth gate so the roast survives
                // an auth kick to the login screen, a crash, or a force quit.
                // Recovered (auto-saved) by PendingRoastRecovery on next launch.
                const enteredTitle = formData.batchName?.trim();
                const formPatch: SaveRoastFormData = {
                    notes: formData.notes,
                    // Empty is an explicit clear. A missing field keeps the title from the roast header.
                    batchName: enteredTitle || (formData.batchName == null ? snapshot.selection.identity?.title : null),
                    weightGrams: formData.weightGrams,
                    outputWeightKg: formData.outputWeightKg,
                    colorWhole: formData.colorWhole,
                    colorGround: formData.colorGround,
                    roastLevel: formData.roastLevel,
                    beanId: formData.beanId,
                    blendId: formData.blendId ?? null,
                    beanLabel: formData.beanId ? null : formData.beanLabel,
                    linkedBatch,
                    deductStock: formData.deductStock,
                    linkedBatchId:
                        !starter && !frozenHandoff && formData.linkMode === 'schedule' ? formData.planBatchId : null,
                };
                const forcedProfileId = savedProfileIdRef.current?.();
                const baseParams = existing?.params ?? snapshotParams(formPatch, snapshot.logEntries, snapshot);
                const mergedParams: PendingRoastParams = {
                    ...baseParams,
                    userId: ownerId,
                    actorId: useAuthStore.getState().user?.id ?? baseParams.actorId,
                    formData: { ...baseParams.formData, ...formPatch },
                    logEntries: frozen?.logEntries ?? baseParams.logEntries,
                    batchTitleNumbering: baseParams.batchTitleNumbering ?? getRoastSettings().batchTitleNumbering,
                    totalBatchPrefix: baseParams.totalBatchPrefix ?? getRoastSettings().totalBatchPrefix,
                    profileBatchPrefix: baseParams.profileBatchPrefix ?? getRoastSettings().profileBatchPrefix,
                    dayBatchPrefix: baseParams.dayBatchPrefix ?? getRoastSettings().dayBatchPrefix,
                    batchTitleDaily: baseParams.batchTitleDaily ?? getRoastSettings().batchTitleDaily,
                    ...(forcedProfileId !== undefined && { targetProfileId: forcedProfileId }),
                };
                const pending = existing
                    ? { ...existing, submitted: true, params: mergedParams }
                    : createPendingRoastSave(mergedParams, true);
                if (!snapshot.curveRecorded) pending.profile = 'not_required';
                writePendingRoastSave(pending);

                const saveStarted = Date.now();
                sharedSaveOwnsFailure = true;
                const run = startSave(pending);
                const savedSession = await run.committed;
                sharedSaveOwnsFailure = false;
                logger.debug('roast-save-stage', { stage: 'commit', ms: Date.now() - saveStarted });
                // Upload and refresh go on after the modal closes. The coordinator reports their failures.
                void run.settled
                    .then(
                        (result) => Boolean(result.syncPending),
                        () => true,
                    )
                    .then((syncPending) => {
                        logger.debug('roast-save-stage', { stage: 'resume-save', ms: Date.now() - saveStarted });
                        if (syncPending && flowOwner.current === workspaceOwnerId)
                            useToastStore.getState().show(i18n.t('activeRoast.recovery.syncPending'), 'info');
                    });
                if (savedSession.batch_name)
                    useRoastingStore
                        .getState()
                        .replaceReviewTitle(
                            pending.params.sessionId ?? '',
                            pending.params.userId,
                            savedSession.batch_name,
                        );
                const matched = useRoastingStore
                    .getState()
                    .saveSucceeded(pending.params.userId, pending.params.sessionId);
                if (epoch !== flowEpoch.current || flowOwner.current !== workspaceOwnerId || !matched) return;

                const preferBatchId =
                    savedSession.plan_batch_id ??
                    existing?.params.planBatchHandoff?.planBatchId ??
                    planBatchHandoff?.planBatchId ??
                    linkedBatch?.planBatchId ??
                    null;

                flow.onSaveSuccess({
                    shouldOpenContinue: false,
                    ownerId: pending.params.userId,
                    sessionId: pending.params.sessionId,
                });
                release();

                // Drop already released the machine. A's save must not reset B / Charge-wait / handoff.
                const live = useRoastingStore.getState();
                if (isLiveDetachedFromPending(live, pending.params.sessionId)) return;

                let continueCandidates: PlanBatchWithProgress[] = [];
                // The remaining count is right only after this roast's schedule progress is stored.
                if (!starter && isWorkspaceReady && workspaceOwnerId && (await run.progress)) {
                    const continueStarted = Date.now();
                    try {
                        continueCandidates = await resolveContinueCandidates({
                            preferBatchId,
                            fetchDayBatches: async () => {
                                await qc.invalidateQueries({
                                    queryKey: planKeys.dayBatches(workspaceOwnerId, today),
                                });
                                return qc.fetchQuery(dayBatchesQuery(workspaceOwnerId, today));
                            },
                        });
                    } catch {
                        // QueryCache reports the fetch failure.
                        continueCandidates = [];
                    }
                    logger.debug('roast-save-stage', {
                        stage: 'continue-candidates',
                        ms: Date.now() - continueStarted,
                    });
                }

                if (epoch !== flowEpoch.current || flowOwner.current !== workspaceOwnerId) return;
                if (isLiveDetachedFromPending(useRoastingStore.getState(), pending.params.sessionId)) return;

                if (continueCandidates.length === 0) {
                    useRoastingStore.getState().completeBatch();
                } else {
                    flow.onSaveSuccess({
                        shouldOpenContinue: true,
                        ownerId: pending.params.userId,
                        sessionId: pending.params.sessionId,
                        continueCandidates,
                    });
                }
                onResetActiveRoast();
            } catch (err) {
                if (!sharedSaveOwnsFailure)
                    logger.capture(err, { feature: 'roast-save', context: 'roastSummary save' });
                const detail = formatRoastSaveError(err);
                await message(i18n.t('activeRoast.dialogs.saveFailedMsg', { error: detail }), {
                    title: i18n.t('activeRoast.dialogs.saveFailedTitle'),
                    kind: 'error',
                });
            } finally {
                release();
            }
        },
        [
            starter,
            beginSubmit,
            workspaceOwnerId,
            isWorkspaceReady,
            today,
            qc,
            startSave,
            snapshotParams,
            planBatchHandoff,
            dayBatches,
            flow.summaryData,
            flow.onSaveSuccess,
            onResetActiveRoast,
        ],
    );

    // Crash/auth-kick backstop: the roast becomes durable the moment the summary
    // opens, with modal-default form values. Overwritten with the real form on Save.
    const confirmEndRoast = useCallback(
        (summaryData: RoastSummaryData) => {
            const state = useRoastingStore.getState();
            const selection = selectRoastSelection(state);
            const snapshot = state.captureSummary(
                {
                    ...summaryData,
                    sessionId: summaryData.sessionId ?? state.sessionId,
                    elapsedSec: summaryData.elapsedSec ?? state.elapsed,
                    selectedBeanId:
                        summaryData.selectedBeanId !== undefined ? summaryData.selectedBeanId : selection.beanId,
                    handoffBeanName:
                        summaryData.handoffBeanName !== undefined ? summaryData.handoffBeanName : selection.beanName,
                    planBatchHandoff:
                        summaryData.planBatchHandoff !== undefined
                            ? summaryData.planBatchHandoff
                            : selection.planBatchHandoff,
                },
                workspaceOwnerId,
                rawBT,
            );
            const frozen = useRoastingStore.getState().completed?.summary;
            if (!frozen) return;
            const pending = createPendingRoastSave(
                snapshotParams(
                    {
                        notes: snapshot.selection.draft?.notes ?? '',
                        weightGrams:
                            snapshot.selection.draft?.weightKg ?? snapshot.selection.planBatchHandoff?.batchSizeKg ?? 0,
                        roastLevel: snapshot.selection.draft?.roastLevel ?? null,
                        beanId: snapshot.selection.beanId,
                        blendId: snapshot.selection.blendId ?? null,
                        beanLabel: null,
                        linkedBatch: null,
                        deductStock: false,
                    },
                    snapshot.logEntries,
                    snapshot,
                ),
                false,
            );
            if (!snapshot.curveRecorded) pending.profile = 'not_required';
            try {
                const existing = readPendingRoastSave(pending.params.userId, pending.params.sessionId);
                if (!existing?.submitted) writePendingRoastSave(pending);
            } catch (err) {
                logger.capture(err, { context: 'confirmEndRoast.pendingCheckpoint' });
                useToastStore.getState().show(formatRoastSaveError(err));
            }
            flow.confirmEndRoast(frozen);
        },
        [workspaceOwnerId, rawBT, snapshotParams, flow.confirmEndRoast],
    );
    const discardSummary = useCallback(() => {
        const sessionId = flow.summaryData?.sessionId;
        const completed = useRoastingStore.getState().completed;
        if (
            submitting.current ||
            !sessionId ||
            completed?.snapshot.sessionId !== sessionId ||
            completed.snapshot.sessionOwnerId !== summaryOwnerId
        )
            return;
        const owner = summaryOwnerId ?? workspaceOwnerId;
        if (!starter) {
            clearPendingRoastSave(owner, sessionId);
            flow.discardSummary(summaryOwnerId, sessionId);
            return;
        }
        const release = beginSubmit();
        void discardPendingStarterRoast(owner, sessionId)
            .then((discarded) => {
                if (!discarded) return;
                void qc.invalidateQueries({ queryKey: roastChargeKeys.all(owner) });
                flow.discardSummary(summaryOwnerId, sessionId);
            })
            .catch((error) => useToastStore.getState().show(formatRoastSaveError(error)))
            .finally(release);
    }, [flow.discardSummary, flow.summaryData?.sessionId, summaryOwnerId, workspaceOwnerId, starter, qc, beginSubmit]);

    const handleStartNext = useCallback(
        async (row: PlanBatchWithProgress) => {
            if (nextStarting.current) return;
            nextStarting.current = true;
            const epoch = flowEpoch.current;
            try {
                if (!isWorkspaceReady || !workspaceOwnerId)
                    throw new Error(i18n.t('activeRoast.summary.workspaceLoading'));
                const handoff = await startSelectedContinueBatch(workspaceOwnerId, row);
                invalidateScheduledBatchQueries(qc);
                if (epoch !== flowEpoch.current || flowOwner.current !== workspaceOwnerId) return;
                const liveNow = useRoastingStore.getState();
                if (liveNow.sessionId) return;
                useRoastingStore.getState().startBatch(handoff);
                flow.dismissContinue();
            } catch (err) {
                invalidateScheduledBatchQueries(qc);
                throw err;
            } finally {
                nextStarting.current = false;
            }
        },
        [workspaceOwnerId, isWorkspaceReady, qc, flow.dismissContinue],
    );

    return {
        flow,
        isSaving,
        handleSave,
        handleStartNext,
        confirmEndRoast,
        discardSummary,
    };
};
