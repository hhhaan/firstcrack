import type { MachineSnapshot } from '@entities/machine';
import { formatElapsed } from '@shared/lib/format';
import { useAuthStore } from '@shared/store/auth';
import type { PlanBatchHandoff } from '@shared/types/database.types';
import type { LiveRoastPoint, LogEntry } from '@shared/types/roast';
import { type BbpCapture, captureBatchBbp, splitBatchBbp } from '../lib/batch-timeline';
import { automaticBatchTitle, type RoastBatchIdentity } from '../lib/batch-title';
import { buildDropSummary, type DropOnset, planDropTransition } from '../lib/drop-transition';
import { formatTemp } from '../lib/temperature';
import { currentBbpWindowSec, useBbpStore } from './bbp';
import { writeRoastLiveMarker } from './roastLiveMarker';
import { getRoastSettings, type TemperatureUnit } from './settings';

export type RoastPhase = 'idle' | 'preheating' | 'standby' | 'roasting' | 'ended';
export const isChargedPhase = (phase: RoastPhase): boolean => phase === 'roasting' || phase === 'ended';

/** Save-form values entered while the roast runs. The save form reads them once when it opens. */
export interface RoastSaveDraft {
    weightKg?: number;
    roastLevel?: string | null;
    notes?: string;
}
export interface RoastSelection {
    identity?: RoastBatchIdentity;
    draft?: RoastSaveDraft;
    blendId?: string | null;
    beanId: string | null;
    beanName: string | null;
    profileId: string | null;
    profileName?: string | null;
    planBatchHandoff: PlanBatchHandoff | null;
}
/** Object identity is the selection generation, consumed once or invalidated by ownership changes. */
export interface ProfileSourceRequest {
    profileId: string;
    workspaceOwnerId: string | null;
}
export interface PreparedRoast extends RoastSelection {
    profileSourceRequest?: ProfileSourceRequest | null;
    workspaceOwnerId: string | null;
    sourceOrigin?: 'default' | 'profile' | 'user' | 'handoff';
    beanInitialized: boolean;
    profileInitialized: boolean;
    profileUserSelected: boolean;
}
export interface LastAdhocSave {
    beanId: string | null;
    weightKg: number;
    roastLevel: string | null;
}
export interface RoastSummaryData {
    batchName?: string;
    totalTime: string;
    development: string;
    finalBt: string;
    logEntries: LogEntry[];
    sessionId?: string | null;
    elapsedSec?: number;
    selectedBeanId?: string | null;
    selectedBlendId?: string | null;
    planBatchHandoff?: PlanBatchHandoff | null;
    handoffBeanName?: string | null;
}
export interface CompletedRoastRestore {
    bbpCapture?: BbpCapture | null;
    sessionId: string;
    sessionOwnerId: string | null;
    sessionUserId?: string | null;
    roastStartMs: number;
    elapsed: number;
    logEntries: LogEntry[];
    livePoints: LiveRoastPoint[];
    replayActive: boolean;
    selection: RoastSelection;
    machineSnapshot: MachineSnapshot | null;
}
export interface CompletedRoastSnapshot {
    bbpCapture?: BbpCapture | null;
    sessionId: string;
    curveRecorded: boolean;
    sessionOwnerId: string | null;
    /** Account that recorded the roast. Another account on this device must not see the summary. */
    sessionUserId?: string | null;
    roastStartMs: number;
    elapsed: number;
    rawBT: number | null;
    selection: RoastSelection;
    logEntries: LogEntry[];
    livePoints: LiveRoastPoint[];
    machineSnapshot: MachineSnapshot | null;
}
export interface CompletedRoast {
    summary: RoastSummaryData | null;
    snapshot: CompletedRoastSnapshot;
    restore: CompletedRoastRestore | null;
    submitted: boolean;
}
export interface BatchState {
    bbpCapture?: BbpCapture | null;
    phase: RoastPhase;
    sessionId: string | null;
    sessionOwnerId: string | null;
    sessionUserId: string | null;
    elapsed: number;
    roastStartMs: number;
    logEntries: LogEntry[];
    livePoints: LiveRoastPoint[];
    machineSnapshot: MachineSnapshot | null;
    sidecarConnected: boolean;
    awaitingNextCharge: boolean;
    heatHoldAfterDrop: boolean;
    pendingBeanId: string | null;
    pendingBeanName: string | null;
    pendingProfileId: string | null;
    pendingProfileSource: { beanId: string | null; blendId: string | null; name: string } | null;
    prepared: PreparedRoast;
    activeSelection: RoastSelection | null;
    completed: CompletedRoast | null;
    lastAdhocSave: LastAdhocSave | null;
    reviewSessionId: string | null;
    /** The last roast was cut off after Charge without Drop. Held until the next Charge. */
    interruptedRoast: { sessionId: string; chargedAtMs: number | null } | null;
}
export const emptySelection: RoastSelection = {
    blendId: null,
    beanId: null,
    beanName: null,
    profileId: null,
    planBatchHandoff: null,
};
export const initialBatchState = {
    prepared: {
        ...emptySelection,
        workspaceOwnerId: null,
        beanInitialized: false,
        profileInitialized: false,
        profileUserSelected: false,
    } as PreparedRoast,
    activeSelection: null as RoastSelection | null,
    completed: null as CompletedRoast | null,
    lastAdhocSave: null as LastAdhocSave | null,
    reviewSessionId: null as string | null,
    interruptedRoast: null as BatchState['interruptedRoast'],
};
export const selectRoastSelection = (state: BatchState): RoastSelection => state.activeSelection ?? state.prepared;
/** Saved curve to keep on the roast chart. Charge and a workspace change clear it. */
export const selectReviewSnapshot = (state: BatchState): CompletedRoastSnapshot | null => {
    const id = state.reviewSessionId;
    const snapshot = state.completed?.snapshot;
    if (!id || !snapshot || snapshot.sessionId !== id || isChargedPhase(state.phase)) return null;
    return snapshot;
};
/** The completed batch, unless another account recorded it. Its owner can still save it later. */
export const completedVisibleTo = (
    completed: CompletedRoast | null,
    userId: string | null | undefined,
): CompletedRoast | null => {
    const recordedBy = completed?.snapshot.sessionUserId;
    return !recordedBy || recordedBy === userId ? completed : null;
};
export const selectDropCancelable = (state: BatchState): boolean => {
    const completed = state.completed;
    return Boolean(
        completed?.restore &&
            !completed.submitted &&
            !(isChargedPhase(state.phase) && state.sessionId && state.sessionId !== completed.snapshot.sessionId),
    );
};
const copySelection = (selection: RoastSelection): RoastSelection =>
    structuredClone({
        blendId: selection.blendId ?? null,
        beanId: selection.beanId,
        beanName: selection.beanName,
        profileId: selection.profileId,
        ...(selection.profileName !== undefined && { profileName: selection.profileName }),
        planBatchHandoff: selection.planBatchHandoff,
        ...(selection.identity && { identity: selection.identity }),
        ...(selection.draft && { draft: selection.draft }),
    });
const automaticTitleName = (selection: Pick<RoastSelection, 'beanName' | 'profileName'>): string | null =>
    getRoastSettings().batchTitleSource === 'profile'
        ? (selection.profileName ?? selection.beanName)
        : selection.beanName;
const signedInUserId = () => useAuthStore.getState().user?.id ?? null;
/** A teammate who finishes a running roast in its own workspace takes it over. Anyone else does not. */
const recordingUserId = (state: BatchState): string | null =>
    state.sessionOwnerId === state.prepared.workspaceOwnerId
        ? (signedInUserId() ?? state.sessionUserId)
        : (state.sessionUserId ?? signedInUserId());
const snapshotBatch = (state: BatchState, summary: RoastSummaryData, rawBT: number | null): CompletedRoastSnapshot => ({
    sessionId: summary.sessionId ?? state.sessionId ?? crypto.randomUUID(),
    curveRecorded: Boolean(summary.sessionId || state.sessionId),
    sessionOwnerId: state.sessionOwnerId,
    sessionUserId: recordingUserId(state),
    roastStartMs: state.roastStartMs,
    elapsed: summary.elapsedSec ?? state.elapsed,
    rawBT,
    selection: copySelection({
        ...selectRoastSelection(state),
        ...(summary.selectedBlendId !== undefined && { blendId: summary.selectedBlendId }),
        ...(summary.selectedBeanId !== undefined && { beanId: summary.selectedBeanId }),
        ...(summary.handoffBeanName !== undefined && { beanName: summary.handoffBeanName }),
        ...(summary.planBatchHandoff !== undefined && { planBatchHandoff: summary.planBatchHandoff }),
    }),
    logEntries: structuredClone(summary.logEntries),
    livePoints: structuredClone(state.livePoints),
    bbpCapture: structuredClone(state.bbpCapture ?? null),
    machineSnapshot: structuredClone(state.machineSnapshot),
});
const summaryForSnapshot = (summary: RoastSummaryData, snapshot: CompletedRoastSnapshot): RoastSummaryData => ({
    ...summary,
    sessionId: snapshot.sessionId,
    logEntries: snapshot.logEntries,
    selectedBlendId: snapshot.selection.blendId ?? null,
    selectedBeanId: snapshot.selection.beanId,
    planBatchHandoff: snapshot.selection.planBatchHandoff,
    handoffBeanName: snapshot.selection.beanName,
    ...(snapshot.selection.identity?.title && { batchName: snapshot.selection.identity.title }),
});
export type BatchActions = ReturnType<typeof createBatchActions>;
/** All actions below change memory only. Callers perform I/O using returned snapshots. */
export const createBatchActions = (
    set: (patch: Partial<BatchState>) => void,
    get: () => BatchState,
    resetCurrent: (patch: Partial<BatchState>) => void,
) => ({
    prepareWorkspace: (workspaceOwnerId: string | null) => {
        if (get().prepared.workspaceOwnerId === workspaceOwnerId) return;
        const { prepared: previous, completed, phase } = get();
        useBbpStore.getState().setWorkspace(workspaceOwnerId);
        // Notes of a restorable Drop wait belong to that batch's workspace. Its save stays clipped at Drop.
        const restoreOwnerId = completed?.restore?.sessionOwnerId;
        const foreignWait =
            !isChargedPhase(phase) &&
            Boolean(workspaceOwnerId && restoreOwnerId && restoreOwnerId !== workspaceOwnerId);
        set({
            reviewSessionId: null,
            ...(completed && foreignWait && { completed: { ...completed, restore: null }, logEntries: [] }),
            prepared: {
                ...(previous.workspaceOwnerId === null ? previous : initialBatchState.prepared),
                workspaceOwnerId,
                profileSourceRequest: null,
            },
            ...(previous.workspaceOwnerId !== null && {
                pendingBeanId: null,
                pendingBeanName: null,
                pendingProfileId: null,
                pendingProfileSource: null,
            }),
        });
    },
    initializeBean: (beanId: string | null) => {
        const prepared = get().prepared;
        if (prepared.beanInitialized) return;
        set({ prepared: { ...prepared, beanId, sourceOrigin: 'default', beanInitialized: true } });
    },
    initializeProfile: (profileId: string | null) => {
        const state = get();
        if (isChargedPhase(state.phase) || state.prepared.profileUserSelected) return;
        if (state.prepared.profileInitialized && state.prepared.profileId === profileId) return;
        set({
            prepared: {
                ...state.prepared,
                profileId,
                profileName: null,
                profileInitialized: true,
            },
        });
    },
    prepareBean: (beanId: string | null, beanName: string | null = null) => {
        const state = get();
        set({
            prepared: {
                ...state.prepared,
                beanId,
                blendId: null,
                beanName,
                sourceOrigin: 'user',
                profileSourceRequest: null,
                beanInitialized: true,
            },
        });
    },
    invalidatePreparedBean: (expectedBeanId: string) => {
        const state = get();
        if (state.activeSelection || state.prepared.beanId !== expectedBeanId) return;
        set({ prepared: { ...state.prepared, beanId: null, beanName: null } });
    },
    prepareBlend: (blendId: string | null, beanName: string | null = null) => {
        const state = get();
        if (isChargedPhase(state.phase)) return;
        set({
            prepared: {
                ...state.prepared,
                beanId: null,
                blendId,
                beanName,
                sourceOrigin: 'user',
                profileSourceRequest: null,
                beanInitialized: true,
            },
        });
    },
    /** Explicit correction of the running batch; future preparation stays independent. */
    editRunningSource: (
        source: Pick<RoastSelection, 'beanId' | 'blendId' | 'beanName'>,
        expectedSessionId: string | null,
        expectedOwnerId: string | null,
    ) => {
        const state = get();
        if (
            state.phase !== 'roasting' ||
            !state.activeSelection ||
            !expectedSessionId ||
            state.sessionId !== expectedSessionId ||
            state.sessionOwnerId !== expectedOwnerId
        )
            return false;
        const current = state.activeSelection;
        const changed = current.beanId !== source.beanId || (current.blendId ?? null) !== (source.blendId ?? null);
        const identity = current.identity
            ? { ...current.identity, name: automaticTitleName({ ...current, beanName: source.beanName }) }
            : undefined;
        if (identity && !identity.edited) identity.title = automaticBatchTitle(identity);
        set({
            activeSelection: {
                ...current,
                ...source,
                blendId: source.blendId ?? null,
                identity,
                ...(changed && { planBatchHandoff: null }),
            },
        });
        return true;
    },
    applyProfileSource: (
        source: { beanId: string | null; blendId: string | null; name: string } | null,
        requiresChoice: boolean,
        request: ProfileSourceRequest | null | undefined,
    ) => {
        const state = get();
        const prepared = state.prepared;
        if (
            !request ||
            prepared.profileSourceRequest !== request ||
            request.profileId !== prepared.profileId ||
            request.workspaceOwnerId !== prepared.workspaceOwnerId ||
            isChargedPhase(state.phase) ||
            prepared.planBatchHandoff
        )
            return;
        set({
            prepared: {
                ...prepared,
                profileSourceRequest: null,
                ...(source || requiresChoice
                    ? {
                          beanId: source?.beanId ?? null,
                          blendId: source?.blendId ?? null,
                          beanName: source?.name ?? null,
                          sourceOrigin: 'profile' as const,
                          beanInitialized: true,
                      }
                    : {}),
            },
        });
    },
    commitProfile: (
        profileId: string | null,
        expectedSessionId: string | null,
        expectedWorkspaceOwnerId: string | null,
        source: BatchState['pendingProfileSource'] = null,
    ) => {
        const state = get();
        if (state.sessionId !== expectedSessionId || state.prepared.workspaceOwnerId !== expectedWorkspaceOwnerId)
            return false;
        const activeSelection = state.activeSelection ? { ...state.activeSelection, profileId } : null;
        if (activeSelection && state.activeSelection?.profileId !== profileId) {
            activeSelection.profileName = null;
            if (activeSelection.identity) {
                activeSelection.identity = { ...activeSelection.identity, name: activeSelection.beanName };
                if (!activeSelection.identity.edited)
                    activeSelection.identity.title = automaticBatchTitle(activeSelection.identity);
            }
        }
        set({
            prepared: {
                ...state.prepared,
                profileId,
                ...(state.prepared.profileId !== profileId && { profileName: null }),
                profileInitialized: true,
                profileUserSelected: true,
                profileSourceRequest:
                    !isChargedPhase(state.phase) &&
                    !state.prepared.planBatchHandoff &&
                    !source &&
                    profileId &&
                    state.prepared.profileId !== profileId
                        ? { profileId, workspaceOwnerId: expectedWorkspaceOwnerId }
                        : null,
                ...(!isChargedPhase(state.phase) && source
                    ? {
                          beanId: source.beanId,
                          blendId: source.blendId,
                          beanName: source.name,
                          sourceOrigin: 'user',
                          beanInitialized: true,
                          planBatchHandoff: null,
                      }
                    : {}),
            },
            ...(activeSelection && { activeSelection }),
        });
        return true;
    },
    startBatch: (handoff: PlanBatchHandoff) => {
        set({
            prepared: {
                ...get().prepared,
                blendId: handoff.blendId ?? null,
                sourceOrigin: 'handoff',
                profileSourceRequest: null,
                beanId: handoff.beanId ?? null,
                beanName: handoff.beanName || null,
                planBatchHandoff: structuredClone(handoff),
                beanInitialized: true,
            },
            pendingBeanId: null,
            pendingBeanName: null,
            pendingProfileId: handoff.profileId ?? null,
            pendingProfileSource: null,
        });
    },
    completeBatch: () =>
        set({
            prepared: { ...get().prepared, planBatchHandoff: null },
            pendingProfileId: null,
            pendingProfileSource: null,
        }),
    recordAdhocSave: (lastAdhocSave: LastAdhocSave) => set({ lastAdhocSave }),
    setProfileDisplayName: (profileId: string, profileName: string, ownerId: string) => {
        const state = get();
        const name = profileName.trim() || null;
        const patch: Partial<BatchState> = {};
        if (
            state.prepared.workspaceOwnerId === ownerId &&
            state.prepared.profileId === profileId &&
            state.prepared.profileName !== name
        )
            patch.prepared = { ...state.prepared, profileName: name };
        const selection = state.activeSelection;
        const titleName = automaticTitleName({ beanName: selection?.beanName ?? null, profileName: name });
        if (
            state.sessionOwnerId === ownerId &&
            selection?.profileId === profileId &&
            selection.identity &&
            (selection.profileName !== name || selection.identity.name !== titleName)
        ) {
            const identity = { ...selection.identity, name: titleName };
            if (!identity.edited) identity.title = automaticBatchTitle(identity);
            patch.activeSelection = { ...selection, profileName: name, identity };
        }
        if (Object.keys(patch).length) set(patch);
    },
    setSourceDisplayName: (source: Pick<RoastSelection, 'beanId' | 'blendId' | 'beanName'>, ownerId: string) => {
        if (!source.beanName) return;
        const state = get();
        const patch: Partial<BatchState> = {};
        const matchesSource = (selection: RoastSelection) =>
            selection.beanId === source.beanId && (selection.blendId ?? null) === (source.blendId ?? null);
        if (
            state.prepared.workspaceOwnerId === ownerId &&
            matchesSource(state.prepared) &&
            state.prepared.beanName !== source.beanName
        )
            patch.prepared = { ...state.prepared, beanName: source.beanName };
        const selection = state.activeSelection;
        const titleName = automaticTitleName({ beanName: source.beanName, profileName: selection?.profileName });
        if (
            state.sessionOwnerId === ownerId &&
            selection?.identity &&
            matchesSource(selection) &&
            (selection.beanName !== source.beanName || selection.identity.name !== titleName)
        ) {
            const identity = { ...selection.identity, name: titleName };
            if (!identity.edited) identity.title = automaticBatchTitle(identity);
            patch.activeSelection = { ...selection, beanName: source.beanName, identity };
        }
        if (Object.keys(patch).length) set(patch);
    },
    setRunningBatchTitle: (sessionId: string, title: string) => {
        const state = get();
        const selection = state.activeSelection;
        if (state.phase !== 'roasting' || state.sessionId !== sessionId || !selection?.identity) return;
        const identity = { ...selection.identity, edited: Boolean(title.trim()) };
        identity.title = title.trim().slice(0, 120) || automaticBatchTitle(identity);
        set({ activeSelection: { ...selection, identity } });
    },
    setRunningDraft: (sessionId: string, patch: RoastSaveDraft) => {
        const state = get();
        const selection = state.activeSelection;
        if (state.phase !== 'roasting' || state.sessionId !== sessionId || !selection) return;
        set({ activeSelection: { ...selection, draft: { ...selection.draft, ...patch } } });
    },
    startCharge: (
        originMs?: number,
        ownerId?: string,
        charge?: { bt: number | null; unit: TemperatureUnit; sessionId?: string },
    ) => {
        const state = get();
        if (isChargedPhase(state.phase)) return null;
        const now = Date.now();
        const origin = originMs != null && originMs > 0 && originMs <= now ? originMs : now;
        const sessionId = charge?.sessionId ?? crypto.randomUUID();
        const wait = useBbpStore.getState();
        if (wait.active && ownerId !== undefined && wait.ownerId && wait.ownerId !== ownerId) wait.abort();
        const bbpCapture = captureBatchBbp(
            useBbpStore.getState(),
            sessionId,
            origin,
            state.livePoints,
            currentBbpWindowSec(),
        );
        const transferred = bbpCapture ? splitBatchBbp(bbpCapture) : null;
        set({
            phase: 'roasting',
            prepared: { ...state.prepared, profileSourceRequest: null },
            bbpCapture,
            reviewSessionId: null,
            sessionId,
            sessionOwnerId: ownerId || null,
            sessionUserId: signedInUserId(),
            roastStartMs: origin,
            elapsed: Math.floor((now - origin) / 1000),
            awaitingNextCharge: false,
            heatHoldAfterDrop: false,
            activeSelection: {
                ...copySelection(state.prepared),
                identity: {
                    name: automaticTitleName(state.prepared),
                    title: automaticBatchTitle({ name: automaticTitleName(state.prepared) }),
                },
            },
            livePoints: transferred?.roastPoints ?? [],
            ...(charge && {
                logEntries: [
                    {
                        id: crypto.randomUUID(),
                        time: '0:00',
                        timeSec: 0,
                        event: 'Charge',
                        temp: formatTemp(charge.bt, charge.unit),
                        tempC: charge.bt,
                        note: 'Bean drop detected',
                    },
                    ...(transferred?.roastEvents ?? []),
                ],
            }),
            ...(!charge && transferred?.roastEvents.length
                ? {
                      logEntries: [...state.logEntries, ...transferred.roastEvents].sort(
                          (a, b) => (a.timeSec ?? 0) - (b.timeSec ?? 0),
                      ),
                  }
                : {}),
            completed: state.completed ? { ...state.completed, restore: null } : null,
            interruptedRoast: null,
        });
        writeRoastLiveMarker({ owner: ownerId || null, sessionId, chargedAtMs: origin });
        return sessionId;
    },
    resetCurrentBatch: (opts: { chargeWait?: boolean; keepHeatHold?: boolean } = {}) => {
        const state = get();
        const chargeWait = opts.chargeWait ?? state.awaitingNextCharge;
        resetCurrent({
            phase: state.sidecarConnected ? (chargeWait ? 'standby' : 'preheating') : 'idle',
            awaitingNextCharge: chargeWait,
            heatHoldAfterDrop: opts.keepHeatHold ?? false,
            activeSelection: null,
        });
    },
    drop: (input: {
        rawBT: number | null;
        unit: TemperatureUnit;
        onset?: DropOnset;
        replayActive: boolean;
        livePoints?: LiveRoastPoint[];
    }) => {
        const state = get();
        const planned = planDropTransition({
            sessionId: state.sessionId,
            charged: isChargedPhase(state.phase),
            phase: state.phase,
            roastStartMs: state.roastStartMs,
            elapsed: state.elapsed,
            rawBT: input.rawBT,
            unit: input.unit,
            logEntries: state.logEntries,
            livePoints: input.livePoints ?? state.livePoints,
            onset: input.onset,
            droppedSessionId: state.completed?.snapshot.sessionId ?? null,
        });
        if (!planned) return null;
        const snapshot = snapshotBatch(state, planned.summary, planned.dropBt);
        snapshot.livePoints = structuredClone(
            (input.livePoints ?? state.livePoints).filter(
                (point) => Number.isFinite(point.time) && point.time <= planned.dropTimeSec,
            ),
        );
        const restore: CompletedRoastRestore = {
            ...snapshot,
            livePoints: structuredClone(input.livePoints ?? state.livePoints),
            replayActive: input.replayActive,
        };
        const summary = summaryForSnapshot(planned.summary, snapshot);
        resetCurrent({
            phase: state.sidecarConnected ? 'standby' : 'idle',
            awaitingNextCharge: true,
            heatHoldAfterDrop: true,
            activeSelection: null,
            completed: { summary, snapshot, restore, submitted: false },
        });
        return { ...planned, summary, snapshot };
    },
    abortRoast: (rawBT: number | null, unit: TemperatureUnit) => {
        const state = get();
        const sessionId = state.sessionId ?? crypto.randomUUID();
        const entries = [
            ...state.logEntries,
            {
                id: crypto.randomUUID(),
                time: formatElapsed(state.elapsed),
                timeSec: state.elapsed,
                event: 'End',
                temp: formatTemp(rawBT, unit),
                tempC: rawBT,
                note: 'Roast complete',
            },
        ];
        const endSummary = buildDropSummary(entries, state.elapsed, rawBT, unit, sessionId);
        const snapshot = snapshotBatch(state, endSummary, rawBT);
        snapshot.curveRecorded = Boolean(state.sessionId);
        const summary = summaryForSnapshot(endSummary, snapshot);
        resetCurrent({
            phase: state.sidecarConnected ? 'standby' : 'idle',
            awaitingNextCharge: true,
            heatHoldAfterDrop: true,
            activeSelection: null,
            completed: { summary, snapshot, restore: null, submitted: false },
        });
        return summary;
    },
    recoverChargeWait: () => {
        const state = get();
        if (isChargedPhase(state.phase)) return;
        set({
            awaitingNextCharge: true,
            ...(state.sidecarConnected &&
                (state.phase === 'idle' || state.phase === 'preheating') && { phase: 'standby' as const }),
        });
    },
    retainDropWaitEvents: (events: LogEntry[], originMs: number) => {
        const state = get();
        const restore = state.completed?.restore;
        if (!restore || !selectDropCancelable(state)) return;
        const offset = (originMs - restore.roastStartMs) / 1000;
        set({
            logEntries: [
                ...state.logEntries,
                ...events.flatMap((entry) => {
                    if (entry.timeSec == null || !Number.isFinite(entry.timeSec)) return [];
                    const timeSec = entry.timeSec + offset;
                    return [{ ...entry, timeSec, time: formatElapsed(timeSec) }];
                }),
            ],
        });
    },
    cancelDrop: (expectedSessionId?: string | null) => {
        const state = get();
        if (
            !selectDropCancelable(state) ||
            (expectedSessionId !== undefined && state.completed?.snapshot.sessionId !== expectedSessionId)
        )
            return null;
        const restore = state.completed?.restore;
        if (!restore) return null;
        const elapsed = Math.max(0, Math.floor((Date.now() - restore.roastStartMs) / 1000));
        const points = new Map(restore.livePoints.map((point) => [Math.round(point.time * 1e6), point]));
        for (const point of state.livePoints) {
            if (point.observedAtMs == null) continue;
            const time = (point.observedAtMs - restore.roastStartMs) / 1000;
            if (!Number.isFinite(time) || time < 0) continue;
            const key = Math.round(time * 1e6);
            if (!points.has(key)) points.set(key, { ...point, time, label: formatElapsed(time) });
        }
        const bbp = useBbpStore.getState();
        const offset = (bbp.startMs - restore.roastStartMs) / 1000;
        const events = new Map<string | LogEntry, LogEntry>();
        for (const entry of [
            ...restore.logEntries,
            ...state.logEntries,
            ...bbp.events.map((entry) => {
                const timeSec = (entry.timeSec ?? 0) + offset;
                return { ...entry, timeSec, time: formatElapsed(timeSec) };
            }),
        ]) {
            if (entry.event !== 'Drop') events.set(entry.id ?? entry, entry);
        }
        set({
            phase: 'roasting',
            sessionId: restore.sessionId,
            sessionOwnerId: restore.sessionOwnerId,
            sessionUserId: restore.sessionUserId ?? null,
            roastStartMs: restore.roastStartMs,
            elapsed,
            awaitingNextCharge: false,
            heatHoldAfterDrop: false,
            logEntries: [...events.values()].sort((a, b) => (a.timeSec ?? 0) - (b.timeSec ?? 0)),
            livePoints: [...points.values()].sort((a, b) => a.time - b.time),
            bbpCapture: restore.bbpCapture ?? null,
            activeSelection: copySelection(restore.selection),
            machineSnapshot: restore.machineSnapshot,
            completed: null,
        });
        writeRoastLiveMarker({
            owner: restore.sessionOwnerId,
            sessionId: restore.sessionId,
            chargedAtMs: restore.roastStartMs,
        });
        return restore;
    },
    captureSummary: (summary: RoastSummaryData, fallbackOwnerId: string | null, rawBT: number | null) => {
        const state = get();
        const previous = state.completed;
        const snapshot =
            previous && previous.snapshot.sessionId === summary.sessionId
                ? previous.snapshot
                : snapshotBatch(state, summary, rawBT);
        const frozen = summaryForSnapshot(summary, snapshot);
        const ownedSnapshot = { ...snapshot, sessionOwnerId: snapshot.sessionOwnerId ?? fallbackOwnerId };
        set({
            completed: {
                summary: frozen,
                snapshot: ownedSnapshot,
                restore: previous?.snapshot.sessionId === snapshot.sessionId ? previous.restore : null,
                submitted: false,
            },
        });
        return ownedSnapshot;
    },
    saveSucceeded: (ownerId: string, sessionId: string | null) => {
        const completed = get().completed;
        if (!completed || completed.snapshot.sessionId !== sessionId || completed.snapshot.sessionOwnerId !== ownerId)
            return false;
        if (!completed.submitted)
            set({
                completed: { ...completed, summary: null, restore: null, submitted: true },
                reviewSessionId: isChargedPhase(get().phase) ? null : sessionId,
            });
        return true;
    },
    dismissCompletedReview: () => set({ reviewSessionId: null }),
    replaceReviewTitle: (sessionId: string, ownerId: string | null, title: string) => {
        const completed = get().completed;
        if (!completed || completed.snapshot.sessionId !== sessionId || completed.snapshot.sessionOwnerId !== ownerId)
            return;
        const selection = completed.snapshot.selection;
        const identity = selection.identity ?? {
            name: selection.beanName,
        };
        set({
            completed: {
                ...completed,
                snapshot: {
                    ...completed.snapshot,
                    selection: { ...selection, identity: { ...identity, title, edited: true } },
                },
            },
        });
    },
    discardSummary: (ownerId: string | null, sessionId: string | null) => {
        const completed = get().completed;
        if (!completed || completed.snapshot.sessionId !== sessionId || completed.snapshot.sessionOwnerId !== ownerId)
            return false;
        set({ completed: { ...completed, summary: null } });
        return true;
    },
});
