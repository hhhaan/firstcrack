import { useBeans } from '@entities/bean/queries';
import { roasterLock } from '@entities/machine';
import { useActiveWorkspace } from '@entities/organization';
import { useProfile, useUpdateProfile } from '@entities/profile';
import {
    btSmoothingToAlpha,
    computePhaseSegments,
    formatTemp,
    isRoastShortcutBaseEnabled,
    rorUnitLabel,
    selectHopperOpenAllowed,
    updateRoastSettings,
    useBbpStore,
    useBbpTimer,
    useEffectivePollIntervalMs,
    useRoastActions,
    useRoastKeyboardShortcuts,
    useRoastSettings,
} from '@features/active-roast';
import { makeBbpLogEntry } from '@features/active-roast/lib/bbp-events';
import { controlValuesWithoutRepeatHeater, isRepeatHeaterCommit } from '@features/active-roast/lib/repeat-heater';
import { logEntryTimeSec } from '@features/active-roast/lib/serialize-roast-events';
import { detectTurningPoints } from '@features/active-roast/lib/turningPoints';
import {
    manualNotesToControlChanges,
    registeredNoteControlIds,
    virtualControlLinesAllowed,
} from '@features/active-roast/lib/virtual-controls';
import { selectDropCancelable, selectReviewSnapshot, selectRoastSelection } from '@features/active-roast/model/batch';
import { isChargedPhase, useRoastingStore } from '@features/active-roast/model/status';
import { useAutoDetection } from '@features/active-roast/model/useAutoDetection';
import { useMenuBarMetrics } from '@features/active-roast/model/useMenuBarMetrics';
import { useRoastAlerts } from '@features/active-roast/model/useRoastAlerts';
import { useRoastChargeAdmission } from '@features/active-roast/model/useRoastChargeAdmission';
import { useRoastLog } from '@features/active-roast/model/useRoastLog';
import { useRoastMonitorBridge } from '@features/active-roast/model/useRoastMonitorBridge';
import { ActiveRoastOnboarding } from '@features/active-roast/ui/ActiveRoastOnboarding';
import { type DischargeDelivery, MachineControlPanel, useMachineControlComposition } from '@features/machine-control';
import { editedHeatSet } from '@features/machine-control/lib/heater-events';
import type { ReplayStopReason } from '@features/machine-control/model/useReplayControl';
import { useWeather } from '@shared/api/weather';
import { subscribeExplicitMachineDisconnect } from '@shared/lib/explicitMachineDisconnect';
import { FEATURE, STARTER_MAX_DOSE_GRAMS, useEffectivePlan, useFeature } from '@shared/lib/features';
import { formatElapsed } from '@shared/lib/format';
import { logger } from '@shared/lib/logger';
import { sidecar } from '@shared/lib/sidecar';
import { useAuthStore } from '@shared/store/auth';
import { useThemeStore } from '@shared/store/theme';
import type { AppliedRoastControl, RoastNoteControls } from '@shared/types/roast';
import { Button } from '@shared/ui/Button';
import { getCurrentWindow } from '@tauri-apps/api/window';
import { type HistoryReference, HistoryReferencePicker } from '@widgets/history-reference/ui/HistoryReferencePicker';
import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useHotkeys } from 'react-hotkeys-hook';
import { useTranslation } from 'react-i18next';
import { useShallow } from 'zustand/react/shallow';
import {
    autoChargeUnavailable,
    autoDropUnavailable,
    batchRoastFinished,
    bbpChargeWaitActive,
    bbpElapsedWhenEnabled,
    bbpFeatureEnabled,
    buildChartFrame,
    cycleFcWhenEnabled,
    formatDisplayRoR,
    liveWindowTitle,
    orNull,
    profileSelectionEpoch,
} from './lib/active-roast-screen';
import {
    chartOnlyPreheatDecision,
    noteChartOnlyPreheatMount,
    shouldResetChartOnlyPreheatOnPageRestore,
    takePreheatMountEpoch,
} from './lib/bbp-preheat';
import {
    buildEventMarkers,
    buildRoastLogDisplayEntries,
    // calcDelta,
    calcDevTime,
    calcTargetDelta,
} from './lib/display-derivatives';
import { prepareDoorCharge } from './lib/door-charge';
import { applyExplicitDisconnectReset } from './lib/explicit-disconnect-reset';
import { useLeadingLock } from './lib/leading-gate';
import { getRoastPhaseColor, getRoastPhaseName } from './lib/roast-phase';
import { useChartKeyboard } from './model/useChartKeyboard';
import { useDisplayedRoastTimeline } from './model/useDisplayedRoastTimeline';
import { useReferenceRoast } from './model/useReferenceRoast';
import { useReviewCurveEdit } from './model/useReviewCurveEdit';
import { useRoastCurveEditing } from './model/useRoastCurveEditing';
import { useRoastLifecycle } from './model/useRoastLifecycle';
import { useRoastProfileSelection } from './model/useRoastProfileSelection';
import { useRoastSaveFlow } from './model/useRoastSaveFlow';
import { useRoastSourceCandidates } from './model/useRoastSourceCandidates';
import { ActiveRoastSensorNotices } from './ui/ActiveRoastSensorNotices';
import { EndRoastModal } from './ui/EndRoastModal';
import { PlanBatchContinueModal } from './ui/PlanBatchContinueModal';
import { ReadFeedback } from './ui/ReadFeedback';
import { ReplayProfileChangeModal } from './ui/ReplayProfileChangeModal';
import { RoastChartContainer } from './ui/RoastChartContainer';
import { RoastHeader } from './ui/RoastHeader';
import { RoastSidePanel } from './ui/RoastSidePanel';
import { RoastSummaryModal, type RoastSummaryModalHandle } from './ui/RoastSummaryModal';

interface ActiveRoastProps {
    isActive: boolean;
    summaryRequest?: { ownerId: string; sessionId: string } | null;
    onSummaryRequestHandled?: () => void;
    onShowMain?: () => void;
    onPlanBatchComplete?: () => void;
}

/** Chart-only preheat older than this module evaluation is not a saved Charge wait. */
const chartOnlyPreheatBootMs = Date.now();

export const ActiveRoast = ({
    isActive,
    summaryRequest,
    onSummaryRequestHandled,
    onShowMain,
    onPlanBatchComplete,
}: ActiveRoastProps) => {
    const { t, i18n } = useTranslation();
    const hasRawTemperature = useRoastingStore((state) => state.rawTemperature !== null);
    // ── 설정 ──────────────────────────────────────────────────────
    const roastSettings = useRoastSettings();
    const pollIntervalMs = useEffectivePollIntervalMs();
    const unit = roastSettings.temperatureUnit;
    const bbpEnabled = bbpFeatureEnabled(useFeature(FEATURE.bbp), roastSettings.bbpEnabled);
    const bbpElapsed = useBbpTimer();
    const bbpTimer = bbpElapsedWhenEnabled(bbpEnabled, bbpElapsed);
    const bbpActive = useBbpStore((s) => s.active);
    const bbpRecording = useBbpStore((s) => s.recording);
    const awaitingNextCharge = useRoastingStore((s) => s.awaitingNextCharge);
    const heatHoldAfterDrop = useRoastingStore((s) => s.heatHoldAfterDrop);
    const bbpChargeWait = bbpChargeWaitActive(bbpActive, bbpRecording, awaitingNextCharge);

    useEffect(() => {
        if (!roastSettings.bbpEnabled) {
            const bbp = useBbpStore.getState();
            useRoastingStore.getState().retainDropWaitEvents(bbp.events, bbp.startMs);
            useBbpStore.getState().abort();
        } else if (bbpEnabled && awaitingNextCharge && (!bbpActive || !bbpRecording)) {
            useBbpStore.getState().begin(Date.now());
        }
    }, [bbpEnabled, roastSettings.bbpEnabled, awaitingNextCharge, bbpActive, bbpRecording]);

    // ── 스토어 구독 ───────────────────────────────────────────────
    const {
        phase,
        elapsed,
        roastStartMs,
        liveData,
        pid: pidRuntime,
        sessionId,
        sidecarConnected,
        reconnecting,
        machineSnapshot,
        replayBt,
        observationQuality,
        lastValidReceivedAtMs,
        lastValidDeviceTimestamp,
        feedbackReceivedAtMs,
    } = useRoastingStore(
        useShallow((s) => ({
            phase: s.phase,
            elapsed: s.elapsed,
            roastStartMs: s.roastStartMs,
            liveData: s.liveData,
            pid: s.pid,
            sessionId: s.sessionId,
            sidecarConnected: s.sidecarConnected,
            reconnecting: s.reconnecting,
            machineSnapshot: s.machineSnapshot,
            replayBt: s.rawTemperature?.bt ?? null,
            observationQuality: s.observation?.quality ?? null,
            lastValidReceivedAtMs: s.observation?.lastValidReceivedAtMs ?? null,
            lastValidDeviceTimestamp: s.observation?.lastValidDeviceTimestamp ?? null,
            feedbackReceivedAtMs: s.displayObservation?.receivedAtMs ?? null,
        })),
    );
    const storeActions = useRoastingStore.getState();
    const hopperOpenAllowed = useRoastingStore(selectHopperOpenAllowed);
    const interruptedRoast = useRoastingStore((s) => s.interruptedRoast);
    const { enterStandby, startCharge: storeStartCharge, setConnected } = storeActions;

    const charged = isChargedPhase(phase);
    const roastEnded = phase === 'ended';

    // ── 유저 + DB 프로파일 ────────────────────────────────────────
    const user = useAuthStore((s) => s.user);
    const { workspaceOwnerId, isWorkspaceReady } = useActiveWorkspace();
    const isStarter = useEffectivePlan() === 'starter';
    const [historyReference, setHistoryReference] = useState<HistoryReference | null>(null);
    const [referencePickerOpen, setReferencePickerOpen] = useState(false);
    const { data: userProfile } = useProfile(user?.id ?? '');
    const { mutate: updateProfile } = useUpdateProfile(user?.id ?? '');
    const saveDefaultProfile = useCallback(
        (id: string | null) => {
            updateProfile({ default_roast_profile_id: id });
        },
        [updateProfile],
    );

    // ── 배치 핸드오프 ─────────────────────────────────────────────
    const completeBatch = useRoastingStore((s) => s.completeBatch);

    // ── 프로파일/원두 선택 ─────────────────────────────────────────
    const { data: beans = [], isSuccess: beansLoaded } = useBeans(workspaceOwnerId, { enabled: !isStarter });
    const beansReady = isStarter || beansLoaded;
    const replayActiveRef = useRef(false);
    const replayStopRef = useRef<(reason?: ReplayStopReason) => void>(() => {});
    const profileChangeGenRef = useRef(0);
    const pendingProfileChangeRef = useRef<{ resolve: (ok: boolean) => void; gen: number } | null>(null);
    const [profileChangeOpen, setProfileChangeOpen] = useState(false);
    const confirmTargetChange = useCallback((_nextId: string | null) => {
        if (!replayActiveRef.current) return Promise.resolve(true);
        pendingProfileChangeRef.current?.resolve(false);
        return new Promise<boolean>((resolve) => {
            pendingProfileChangeRef.current = { resolve, gen: profileChangeGenRef.current };
            setProfileChangeOpen(true);
        });
    }, []);
    const commitApprovedTarget = useCallback((_id: string | null) => {
        replayStopRef.current('profileChanged');
    }, []);
    const selectionEpoch = profileSelectionEpoch(workspaceOwnerId, sessionId);
    const candidateProfileId = useRoastingStore((s) => selectRoastSelection(s).profileId);
    const sourceOptions = useRoastSourceCandidates(workspaceOwnerId, candidateProfileId);
    const {
        targetProfileId,
        selectedBeanId,
        selectedBlendId,
        setSelectedBlendId,
        setSelectedBeanId,
        handoffBeanName,
        setUserSelectedTarget,
    } = useRoastProfileSelection({
        isActive,
        charged,
        userProfile,
        beans,
        beansReady,
        registeredSources: sourceOptions.registeredSources,
        confirmTargetChange,
        commitApprovedTarget,
        saveDefaultProfile,
        selectionEpoch,
        workspaceOwnerId,
    });

    // ── UI 상태 ───────────────────────────────────────────────────
    const [isFullscreen, setIsFullscreen] = useState(false);
    const toggleFullscreen = useCallback(() => setIsFullscreen((prev) => !prev), []);
    const exitFullscreen = useCallback(() => setIsFullscreen(false), []);

    // ── 도메인 훅 ─────────────────────────────────────────────────
    const rawBT = liveData?.bt ?? null;
    const rawET = liveData?.et ?? null;
    const timeStr = formatElapsed(elapsed);

    const roastLog = useRoastLog(unit, rawBT, elapsed);
    const { logEntries, pressedButtons, markEvent, cycleFc, fcDualUnwind, setLogEntries } = roastLog;

    const livePoints = useRoastingStore((state) => state.livePoints);
    const reviewSnapshot = useRoastingStore(selectReviewSnapshot);
    const reviewing = reviewSnapshot != null;
    const reviewSessionId = reviewSnapshot?.sessionId ?? null;
    const reviewEditor = useReviewCurveEdit(reviewSessionId, unit);
    const { reviewLogEntries, reviewSaveError, reviewHeaterEvents } = reviewEditor;
    const curveEntries = reviewing ? (reviewLogEntries ?? reviewSnapshot.logEntries) : logEntries;
    const curveElapsed = reviewSnapshot?.elapsed ?? elapsed;

    // ── 차트 데이터 준비 ──────────────────────────────────────────
    const {
        reference,
        referenceId,
        historyReferenceFailed,
        backgroundCurvePoints,
        referenceTimeline,
        replayPoints,
        replayDropTime,
        referenceTpTime,
        heatEvents,
        referenceLog,
        heatTarget,
        referenceFcStartSec,
        referenceChargeBtC,
        referenceDropBtC,
        replayMachineMismatch,
    } = useReferenceRoast({ workspaceOwnerId, targetProfileId, historyReference, unit, bbpEnabled, machineSnapshot });
    // biome-ignore lint/correctness/useExhaustiveDependencies: identity for in-flight Replay profile confirm
    useEffect(() => {
        profileChangeGenRef.current += 1;
        const pending = pendingProfileChangeRef.current;
        if (!pending) return;
        pending.resolve(false);
        pendingProfileChangeRef.current = null;
        setProfileChangeOpen(false);
    }, [sessionId, workspaceOwnerId, targetProfileId]);
    const cancelReplayProfileChange = useCallback(() => {
        pendingProfileChangeRef.current?.resolve(false);
        pendingProfileChangeRef.current = null;
        setProfileChangeOpen(false);
    }, []);
    const confirmReplayProfileChange = useCallback(() => {
        const pending = pendingProfileChangeRef.current;
        pendingProfileChangeRef.current = null;
        setProfileChangeOpen(false);
        if (!pending) return;
        if (pending.gen !== profileChangeGenRef.current) {
            pending.resolve(false);
            return;
        }
        pending.resolve(true);
    }, []);

    const timeline = useDisplayedRoastTimeline({
        bbpEnabled,
        settings: roastSettings,
        reference: referenceTimeline,
        reviewEntries: reviewLogEntries,
    });
    const { chart, entries: bbpChartEntries } = timeline;
    const { tempMinC: bbpTempMinC, tempMaxC: bbpTempMaxC } = timeline.temperatureBand;

    // FC 이중 마킹(FC Rolling) 숨김. 예전에 켠 사용자도 끈다. 다시 쓸 때 roastSettings.fcDualMarkEnabled로 복구.
    const fcDualMarkEnabled = false;
    // Drop clears the live clock to 0. 0 is a real duration, so the ended screen must keep its own log.
    const devEntries = reviewing ? curveEntries : logEntries;
    const devElapsed = reviewing ? curveElapsed : elapsed;
    const liveDev = useMemo(() => calcDevTime(devEntries, devElapsed), [devEntries, devElapsed]);
    const { devTimeOnly, dtrPct, rollingDevTimeOnly, rollingDtrPct, roastDurationSec } = liveDev;

    // 라이프사이클과 하위 훅 사이 순환 의존성을 refs로 분리
    const resetAutoDetectionRef = useRef<() => void>(() => {});
    const disableAutoChargeRef = useRef<() => void>(() => {});
    const disableAutoDropRef = useRef<() => void>(() => {});
    const rearmAutoChargeRef = useRef<() => void>(() => {});
    const triggerChargeRef = useRef<(bt?: number | null, chargeTimeMs?: number) => void>(() => {});
    const starterDoseId = useId();
    const [starterDose, setStarterDose] = useState({ owner: '', value: '' });
    const starterDoseValue = starterDose.owner === workspaceOwnerId ? starterDose.value : '';
    const draftWeightGrams = Math.round(Number(starterDoseValue) * 1000);
    const starterDoseOverLimit = draftWeightGrams > STARTER_MAX_DOSE_GRAMS;
    const validStarterDose = Number.isSafeInteger(draftWeightGrams) && draftWeightGrams > 0 && !starterDoseOverLimit;
    const [confirmedStarterDose, setConfirmedStarterDose] = useState<{
        owner: string;
        machineId: string;
        weightGrams: number;
    } | null>(null);
    useEffect(() => {
        if (phase === 'roasting') setConfirmedStarterDose(null);
    }, [phase]);
    const hasStarterMachine = Boolean(
        sidecarConnected &&
            machineSnapshot?.machine_id &&
            machineSnapshot.machine_protocol !== 'virtual' &&
            !roasterLock(machineSnapshot.machine_roaster_key ?? '', 'starter'),
    );
    const starterMachineId = hasStarterMachine ? (machineSnapshot?.machine_id ?? null) : null;
    const starterWeightGrams =
        confirmedStarterDose?.owner === workspaceOwnerId && confirmedStarterDose.machineId === starterMachineId
            ? confirmedStarterDose.weightGrams
            : null;
    const chargeAdmission = useRoastChargeAdmission({
        machineId: starterMachineId,
        weightGrams: starterWeightGrams,
    });

    const lifecycle = useRoastLifecycle({
        phase,
        sidecarConnected,
        rawBT,
        unit,
        enterStandby,
        setConnected,
        resetAutoDetectionRef,
        disableAutoChargeRef,
        disableAutoDropRef,
        rearmAutoChargeRef,
        setZoomRange: chart.setZoomRange,
        setHoveredChartIndex: chart.setHoveredChartIndex,
        triggerChargeRef,
        replayActiveRef,
        chargePrepared: chargeAdmission.ready,
    });

    // ── 날씨 데이터 ───────────────────────────────────────────────
    const { data: weatherData } = useWeather();

    // ── 모달/저장 플로우 ──────────────────────────────────────────
    const historyTargetRef = useRef(reference);
    useEffect(() => {
        historyTargetRef.current = reference;
    }, [reference]);
    const saveFlow = useRoastSaveFlow({
        rawBT,
        starter: isStarter,
        ambientTemperature: weatherData?.temperature,
        ambientHumidity: weatherData?.humidity,
        onResetActiveRoast: lifecycle.resetActiveRoast,
        savedProfileId: () => (historyTargetRef.current ? null : undefined),
    });
    useEffect(() => {
        if (!summaryRequest) return;
        const completed = useRoastingStore.getState().completed;
        if (
            isWorkspaceReady &&
            workspaceOwnerId === summaryRequest.ownerId &&
            completed?.snapshot.sessionOwnerId === summaryRequest.ownerId &&
            completed.snapshot.sessionId === summaryRequest.sessionId &&
            completed.summary
        ) {
            saveFlow.flow.reopenSummary();
        }
        onSummaryRequestHandled?.();
    }, [summaryRequest, isWorkspaceReady, workspaceOwnerId, saveFlow.flow.reopenSummary, onSummaryRequestHandled]);
    const dropCancelable = useRoastingStore(selectDropCancelable);

    const applyDropRef = useRef<(onset?: { timeSec: number; bt: number }) => void>(() => {});
    const handleCancelDropRef = useRef<() => void>(() => {});
    const summaryModalRef = useRef<RoastSummaryModalHandle>(null);
    const saveRoastSummary = useCallback(() => summaryModalRef.current?.save(), []);

    const {
        triggerCharge: startChargeAction,
        handleAutoDrop,
        handleTurningPoint,
    } = useRoastActions({
        unit,
        rawBT,
        setLogEntries,
        onDrop: (onset) => applyDropRef.current(onset),
        storeStartCharge,
        admission: chargeAdmission,
    });

    const triggerCharge = useCallback(
        (bt?: number | null, chargeTimeMs?: number) => {
            startChargeAction(bt, chargeTimeMs);
            resetAutoDetectionRef.current?.();
        },
        [startChargeAction],
    );

    const {
        turningPoints,
        confirmedTP,
        moveTurningPoint,
        resetAutoDetection,
        disableAutoCharge,
        rearmAutoCharge,
        holdAutoChargeUntilRecovery,
        disableAutoDrop,
        holdAutoDrop,
        releaseAutoDropHold,
    } = useAutoDetection({
        livePoints,
        onAutoCharge: triggerCharge,
        onAutoDrop: handleAutoDrop,
        onTurningPoint: handleTurningPoint,
        autoChargeEnabled: roastSettings.autoChargeEnabled && chargeAdmission.ready,
        autoChargeMode: roastSettings.autoChargeMode,
        pollIntervalMs,
        autoDropEnabled: roastSettings.autoDropEnabled,
        autoDropMode: roastSettings.autoDropMode,
        autoDropStartMin: roastSettings.autoDropStartMin,
        yellowTempC: roastSettings.yellowTempC,
        unit,
        markEvent,
        logEntries,
        autoYellowEnabled: roastSettings.autoYellowEnabled,
    });

    const applyDrop = useCallback(
        (onset?: { timeSec: number; bt: number }) => {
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
        applyDropRef.current = applyDrop;
    }, [applyDrop]);

    const markDrop = useCallback(() => {
        applyDrop();
    }, [applyDrop]);

    const fillClose = useMemo(
        () => ({ enabled: roastSettings.fillCloseEnabled, sec: roastSettings.fillCloseSec }),
        [roastSettings.fillCloseEnabled, roastSettings.fillCloseSec],
    );
    const workspaceOwnerRef = useRef(workspaceOwnerId);
    useEffect(() => {
        workspaceOwnerRef.current = workspaceOwnerId;
    }, [workspaceOwnerId]);
    const prepareFillCharge = useCallback(
        () => prepareDoorCharge(chargeAdmission.ready, rawBT, triggerCharge, () => workspaceOwnerRef.current),
        [chargeAdmission.ready, rawBT, triggerCharge],
    );

    const chargeLock = useLeadingLock(2000);
    const markCharge = useCallback(() => {
        chargeLock.run(() => {
            void lifecycle.handleManualCharge();
        });
    }, [chargeLock.run, lifecycle.handleManualCharge]);
    // This slot is return, then Charge. One lock covers the mash across that swap.
    const dismissReview = useCallback(() => {
        chargeLock.run(() => useRoastingStore.getState().dismissCompletedReview());
    }, [chargeLock.run]);

    useEffect(() => {
        resetAutoDetectionRef.current = resetAutoDetection;
        disableAutoChargeRef.current = disableAutoCharge;
        disableAutoDropRef.current = disableAutoDrop;
        rearmAutoChargeRef.current = rearmAutoCharge;
        triggerChargeRef.current = triggerCharge;
    }, [resetAutoDetection, disableAutoCharge, disableAutoDrop, rearmAutoCharge, triggerCharge]);

    const [preheatMountEpoch] = useState(takePreheatMountEpoch);
    const reloadRestartedRef = useRef(false);
    const isActiveRef = useRef(isActive);
    useLayoutEffect(() => {
        isActiveRef.current = isActive;
    }, [isActive]);

    const recoverLiveBbp = lifecycle.recoverLiveBbp;
    useEffect(() => {
        recoverLiveBbp();
    }, [recoverLiveBbp]);
    useEffect(() => {
        const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
        const decision = chartOnlyPreheatDecision({
            visible: isActive,
            bbp: useBbpStore.getState(),
            bootMs: chartOnlyPreheatBootMs,
            mountEpoch: preheatMountEpoch,
            phase,
            awaitingNextCharge,
            bbpEnabled,
            navigationType: nav?.type,
            reloadConsumed: reloadRestartedRef.current,
        });
        if (decision === 'begin') {
            if (nav?.type === 'reload') reloadRestartedRef.current = true;
            useBbpStore.getState().begin(Date.now(), [], false);
            noteChartOnlyPreheatMount(preheatMountEpoch);
        }
    }, [isActive, bbpEnabled, awaitingNextCharge, phase, preheatMountEpoch]);
    useEffect(() => {
        const onPageShow = (event: PageTransitionEvent) => {
            const roast = useRoastingStore.getState();
            const bbp = useBbpStore.getState();
            const nav = performance.getEntriesByType('navigation')[0] as PerformanceNavigationTiming | undefined;
            if (
                !shouldResetChartOnlyPreheatOnPageRestore(
                    event.persisted,
                    bbp,
                    roast.phase,
                    roast.awaitingNextCharge,
                    nav?.type,
                )
            )
                return;
            // Hidden shell: drop the restored curve. Showing the view begins a new one.
            if (!isActiveRef.current) {
                useBbpStore.getState().abort();
                return;
            }
            reloadRestartedRef.current = true;
            useBbpStore.getState().begin(Date.now(), [], false);
            noteChartOnlyPreheatMount(preheatMountEpoch);
        };
        window.addEventListener('pageshow', onPageShow);
        return () => window.removeEventListener('pageshow', onPageShow);
    }, [preheatMountEpoch]);

    const timeAlerts = useMemo(
        () => ({
            afterChargeMin: roastSettings.alertAfterChargeEnabled ? roastSettings.alertAfterChargeMin : null,
            beforeFcMin: roastSettings.alertBeforeFcEnabled ? roastSettings.alertBeforeFcMin : null,
            beforeDropMin: roastSettings.alertBeforeDropEnabled ? roastSettings.alertBeforeDropMin : null,
            afterDropMin: roastSettings.alertAfterDropEnabled ? roastSettings.alertAfterDropMin : null,
        }),
        [
            roastSettings.alertAfterChargeEnabled,
            roastSettings.alertAfterChargeMin,
            roastSettings.alertBeforeFcEnabled,
            roastSettings.alertBeforeFcMin,
            roastSettings.alertBeforeDropEnabled,
            roastSettings.alertBeforeDropMin,
            roastSettings.alertAfterDropEnabled,
            roastSettings.alertAfterDropMin,
        ],
    );

    // ── Effect: 온도 처리 설정을 연결/변경 시 사이드카에 전달 ────
    useEffect(() => {
        if (!sidecarConnected) return;
        sidecar
            .updateSettings({
                ror_window_sec: roastSettings.rorSpanSec,
                bt_display_ema_alpha: btSmoothingToAlpha(roastSettings.btSmoothing),
                et_display_ema_alpha: btSmoothingToAlpha(roastSettings.etSmoothing),
                ror_ema_alpha: btSmoothingToAlpha(roastSettings.rorSmoothing),
                et_ror_ema_alpha: btSmoothingToAlpha(roastSettings.etRorSmoothing),
            })
            .catch(() => {});
    }, [
        sidecarConnected,
        roastSettings.rorSpanSec,
        roastSettings.btSmoothing,
        roastSettings.etSmoothing,
        roastSettings.rorSmoothing,
        roastSettings.etRorSmoothing,
    ]);

    // ── Effect: 링크가 끊기면 예열·대기만 초기화 ──────────────────
    // 로스팅 중 장애는 세션을 보존한다. 재연결되면 끊긴 구간만 비고 커브가 이어진다.
    // Machines에서 연결 해제 버튼을 누른 경우는 아래 구독이 곡선을 지운다.
    useEffect(() => {
        if (sidecarConnected) return;
        if (phase !== 'preheating' && phase !== 'standby') return;
        if (awaitingNextCharge || bbpActive) return;
        lifecycle.resetActiveRoast();
    }, [sidecarConnected, phase, awaitingNextCharge, bbpActive, lifecycle.resetActiveRoast]);

    useEffect(
        () =>
            subscribeExplicitMachineDisconnect(() => {
                resetAutoDetectionRef.current?.();
                applyExplicitDisconnectReset(useRoastingStore.getState().setLivePoints, setLogEntries);
                chart.setZoomRange(null);
                chart.setHoveredChartIndex(null);
            }),
        [setLogEntries, chart.setZoomRange, chart.setHoveredChartIndex],
    );

    // ── Effect: 타이틀바에 실시간 온도 표시 ─────────────────────
    useEffect(() => {
        if (!('__TAURI_INTERNALS__' in window)) return;
        void getCurrentWindow().setTitle(
            liveWindowTitle({
                bbpElapsed: bbpTimer,
                btLabel: formatTemp(rawBT, unit),
                etLabel: formatTemp(rawET, unit),
                roastElapsed: timeStr,
                activePhase: phase === 'roasting' || phase === 'preheating' || phase === 'standby',
            }),
        );
    }, [phase, rawBT, rawET, timeStr, unit, bbpTimer]);

    // ── 단계 표시 및 파생값 ──────────────────────────────────────
    const roastPhaseName = getRoastPhaseName(charged, phase, elapsed, logEntries, bbpChargeWait);
    const roastPhaseColor = getRoastPhaseColor(charged, roastPhaseName);
    const resolvedTheme = useThemeStore((s) => s.resolvedTheme);
    // Recorded Drop, else the end of the drawn reference curve (a profile without its source roast).
    const referenceDropSec = replayDropTime ?? backgroundCurvePoints[backgroundCurvePoints.length - 1]?.t ?? null;
    // biome-ignore lint/correctness/useExhaustiveDependencies: intentional dependency array
    const eventMarkers = useMemo(
        () => [
            ...buildEventMarkers(bbpChartEntries).map((marker) => ({
                ...marker,
                readOnly: !bbpActive && marker.timeSec < 0,
            })),
            ...((!bbpActive || reviewing) && roastSettings.showTargetCurve && roastSettings.showProfileHeat
                ? (referenceLog?.entries ?? []).flatMap((entry) =>
                      entry.event === 'Heater' && entry.timeSec != null
                          ? [
                                {
                                    reference: true,
                                    timeSec: entry.timeSec,
                                    event: entry.event,
                                    color: '',
                                    timeStr: entry.time,
                                    temp: entry.temp,
                                    tempC: entry.tempC,
                                    note: entry.note,
                                },
                            ]
                          : [],
                  )
                : []),
            // Reference Drop BT at the end of the reference curve: the value the discharge door uses.
            ...((!bbpActive || reviewing) &&
            roastSettings.showTargetCurve &&
            roastSettings.showProfileBt &&
            referenceDropBtC != null &&
            referenceDropSec != null
                ? [
                      {
                          reference: true,
                          timeSec: referenceDropSec,
                          event: 'Drop',
                          color: '',
                          timeStr: formatElapsed(referenceDropSec),
                          temp: formatTemp(referenceDropBtC, unit),
                          tempC: referenceDropBtC,
                      },
                  ]
                : []),
        ],
        [
            bbpChartEntries,
            bbpActive,
            reviewing,
            referenceLog,
            roastSettings.showTargetCurve,
            roastSettings.showProfileHeat,
            roastSettings.showProfileBt,
            referenceDropBtC,
            referenceDropSec,
            unit,
            resolvedTheme,
        ],
    );
    // biome-ignore lint/correctness/useExhaustiveDependencies: intentional dependency array
    const phaseSegments = useMemo(
        () =>
            roastSettings.showPhaseBar
                ? computePhaseSegments(curveEntries, roastDurationSec ?? curveElapsed, reviewing || charged)
                : [],
        [roastSettings.showPhaseBar, curveEntries, roastDurationSec, curveElapsed, charged, reviewing, resolvedTheme],
    );
    const displayRoR = formatDisplayRoR(liveData?.ror, unit);
    const lastDrop = useRoastingStore((state) =>
        state.completed?.snapshot.logEntries.find((entry) => entry.event === 'Drop'),
    );
    const monitorBbpTime = phase === 'roasting' ? null : bbpTimer;
    useRoastMonitorBridge({
        snapshot: {
            sessionId,
            bt: formatTemp(rawBT, unit),
            et: formatTemp(rawET, unit),
            ror: displayRoR,
            rorUnit: rorUnitLabel(unit),
            time: monitorBbpTime ?? (charged ? timeStr : (lastDrop?.time ?? '—')),
            phase: roastPhaseName,
            phaseColor: roastPhaseColor,
            development: charged ? devTimeOnly : '—',
            dtr: charged && dtrPct != null ? `${dtrPct.toFixed(1)}%` : '',
            bbpTime: monitorBbpTime,
            connected: sidecarConnected && !reconnecting,
            stale: liveData == null || liveData.stale === true,
            canDrop:
                phase === 'roasting' &&
                sessionId != null &&
                sidecarConnected &&
                !reconnecting &&
                !saveFlow.flow.endRoastModal &&
                !saveFlow.flow.summaryModal &&
                !saveFlow.flow.continueModal,
            dropTime: !charged && monitorBbpTime == null ? (lastDrop?.time ?? null) : null,
            language: i18n.language,
        },
        onDrop: markDrop,
        onShowMain: () => onShowMain?.(),
    });
    useMenuBarMetrics(
        isActive ? { et: formatTemp(rawET, unit), bt: formatTemp(rawBT, unit), ror: displayRoR, time: timeStr } : null,
    );

    // ── 키보드 단축키 ─────────────────────────────────────────────
    useRoastKeyboardShortcuts({
        isActive,
        isFullscreen,
        showEndRoastModal: saveFlow.flow.endRoastModal,
        showSummaryModal: saveFlow.flow.summaryModal,
        showContinueModal: saveFlow.flow.continueModal,
        phase,
        awaitingNextCharge,
        onToggleFullscreen: toggleFullscreen,
        onExitFullscreen: exitFullscreen,
        onEnterStandby: lifecycle.handleEnterStandby,
        onManualCharge: markCharge,
        onMarkEvent: markEvent,
        onCycleFc: cycleFcWhenEnabled(fcDualMarkEnabled, cycleFc),
        onMarkDrop: markDrop,
        onSaveRoastSummary: saveRoastSummary,
        onCloseRoastSummary: saveFlow.flow.closeSummary,
        onCancelRoastSummary: () => handleCancelDropRef.current(),
        canCancelRoastSummary: dropCancelable,
        reviewing,
        chargeLocked: chargeLock.locked,
        onDismissReview: dismissReview,
        roastSummarySaving: saveFlow.isSaving,
    });

    useChartKeyboard({
        isActive,
        showEndRoastModal: saveFlow.flow.endRoastModal,
        showSummaryModal: saveFlow.flow.summaryModal,
        minTime: chart.minTime,
        maxTime: chart.maxTime,
        zoomRange: chart.effectiveZoomRange,
        setZoomRange: chart.setZoomRange,
        visibleChartData: chart.visibleChartData,
        hoveredChartIndexRef: chart.hoveredChartIndexRef,
    });

    useHotkeys(
        'escape',
        (e) => {
            e.preventDefault();
            saveFlow.flow.closeEndRoast();
        },
        { enabled: saveFlow.flow.endRoastModal },
        [saveFlow.flow.endRoastModal, saveFlow.flow.closeEndRoast],
    );

    const handleChartCursorIdx = useCallback(
        (idx: number | null) => {
            chart.setHoveredChartIndex(idx);
        },
        [chart.setHoveredChartIndex],
    );

    // ── 이벤트 핸들러 ─────────────────────────────────────────────
    const handleEndRoastClick = useCallback(() => {
        if (selectReviewSnapshot(useRoastingStore.getState())) return;
        if (saveFlow.flow.summaryData) {
            saveFlow.flow.reopenSummary();
            return;
        }
        if (!charged) return;
        saveFlow.flow.openEndRoast();
    }, [charged, saveFlow.flow.summaryData, saveFlow.flow.reopenSummary, saveFlow.flow.openEndRoast]);

    const confirmEndRoast = useCallback(() => {
        lifecycle.confirmEndRoast(saveFlow.confirmEndRoast);
        // End mid-roast empties the drum like a Drop: the BT fall must not read as the next Charge.
        holdAutoChargeUntilRecovery();
    }, [lifecycle, saveFlow, holdAutoChargeUntilRecovery]);

    const recordDropWaitEvent = useCallback(
        (
            event: string,
            note: string,
            controls?: RoastNoteControls & { appliedControl?: AppliedRoastControl },
            historical?: { timeSec: number; tempC: number | null },
        ) => {
            const state = useRoastingStore.getState();
            const restore = state.completed?.restore;
            if (!restore || !selectDropCancelable(state)) return false;
            const origin = historical ? state.livePoints.find((point) => point.observedAtMs != null) : null;
            const originMs =
                origin?.observedAtMs != null
                    ? origin.observedAtMs - origin.time * 1000
                    : historical
                      ? restore.roastStartMs + restore.elapsed * 1000
                      : Date.now();
            if (event === 'Control' && Object.keys(controls?.appliedControl ?? {}).length === 0) return true;
            const entry = makeBbpLogEntry(
                event,
                note,
                historical?.timeSec ?? 0,
                historical ? historical.tempC : rawBT,
                unit,
                controls,
            );
            if (entry) state.retainDropWaitEvents([entry], originMs);
            return true;
        },
        [rawBT, unit],
    );

    const editing = useRoastCurveEditing({
        unit,
        timeline: timeline.editing,
        log: roastLog,
        review: reviewEditor,
        turningPoint: { confirmedTP, turningPoints, moveTurningPoint },
        recordDropWaitEvent,
    });

    const handleHeaterCommitted = useCallback(
        (value: number, heaterUnit: string) => {
            if (!Number.isFinite(value) || roastEnded) return;
            // PID가 화력을 잡는 동안은 Heater 라벨을 남기지 않는다. FAULT는 사람이 다시 잡으므로 남긴다.
            const pidState = useRoastingStore.getState().pid?.state;
            if (pidState === 'running' || pidState === 'holding') return;
            if (bbpActive) {
                const events = useBbpStore.getState().events;
                if (isRepeatHeaterCommit(events, value)) return;
                const observation = timeline.bbpObservationNow();
                const entry = makeBbpLogEntry(
                    'Heater',
                    `${value}${heaterUnit}`,
                    observation.timeSec,
                    observation.tempC,
                    unit,
                );
                if (entry) useBbpStore.getState().setEvents((prev) => [...prev, entry]);
                return;
            }
            if (!charged) {
                if (!isRepeatHeaterCommit(useRoastingStore.getState().logState.entries, value))
                    recordDropWaitEvent('Heater', `${value}${heaterUnit}`);
                return;
            }
            const entries = useRoastingStore.getState().logState.entries;
            if (isRepeatHeaterCommit(entries, value)) return;
            markEvent('Heater', `${value}${heaterUnit}`);
        },
        [bbpActive, charged, recordDropWaitEvent, timeline.bbpObservationNow, markEvent, roastEnded, unit],
    );

    const handleControlApplied = useCallback(
        (applied: AppliedRoastControl) => {
            const commanded: AppliedRoastControl = {};
            for (const role of ['heater', 'fan', 'drum'] as const) {
                const value = applied[role];
                if (value !== undefined && Number.isFinite(value)) commanded[role] = value;
            }
            if (Object.keys(commanded).length === 0) return;
            if (bbpActive) {
                const events = useBbpStore.getState().events;
                const values = controlValuesWithoutRepeatHeater(events, commanded);
                if (Object.keys(values).length === 0) return;
                const entry = makeBbpLogEntry('Control', '', timeline.bbpObservationNow().timeSec, null, unit, {
                    appliedControl: values,
                });
                if (entry) useBbpStore.getState().setEvents((prev) => [...prev, entry]);
                return;
            }
            const state = useRoastingStore.getState();
            const waitValues = controlValuesWithoutRepeatHeater(state.logState.entries, commanded);
            if (recordDropWaitEvent('Control', '', { appliedControl: waitValues })) return;
            if (state.sessionId !== sessionId || state.phase !== 'roasting') return;
            const timeSec =
                state.roastStartMs > 0 ? Math.max(0, (Date.now() - state.roastStartMs) / 1000) : state.elapsed;
            setLogEntries((entries) => {
                const values = controlValuesWithoutRepeatHeater(entries, commanded);
                if (Object.keys(values).length === 0) return entries;
                return [
                    ...entries,
                    {
                        id: crypto.randomUUID(),
                        event: 'Control',
                        time: formatElapsed(timeSec),
                        timeSec,
                        temp: '',
                        tempC: null,
                        note: '',
                        appliedControl: values,
                    },
                ];
            });
        },
        [bbpActive, timeline.bbpObservationNow, sessionId, setLogEntries, unit, recordDropWaitEvent],
    );

    const holdAutoDropRef = useRef(holdAutoDrop);
    const releaseAutoDropHoldRef = useRef(releaseAutoDropHold);
    useLayoutEffect(() => {
        holdAutoDropRef.current = holdAutoDrop;
        releaseAutoDropHoldRef.current = releaseAutoDropHold;
    }, [holdAutoDrop, releaseAutoDropHold]);
    const onDischargeDelivery = useCallback((event: DischargeDelivery) => {
        if (event.phase === 'started') {
            holdAutoDropRef.current();
            return;
        }
        releaseAutoDropHoldRef.current();
        if (event.accepted) applyDropRef.current({ timeSec: event.timeSec, bt: event.bt });
    }, []);

    const setDoorAuto = useCallback((door: 'fill' | 'discharge', enabled: boolean) => {
        updateRoastSettings(door === 'fill' ? { autoFillOpen: enabled } : { autoDischargeOpen: enabled });
    }, []);
    const setReheat = useCallback((patch: { enabled?: boolean; heater?: number | null; targetBt?: number | null }) => {
        updateRoastSettings({
            ...(patch.enabled !== undefined ? { reheatEnabled: patch.enabled } : {}),
            ...(patch.heater !== undefined ? { reheatHeater: patch.heater } : {}),
            ...(patch.targetBt !== undefined ? { reheatTargetBtC: patch.targetBt } : {}),
        });
    }, []);
    const hopperWaitSessionId = useRoastingStore((state) => state.completed?.snapshot.sessionId ?? 'first');
    const machineControl = useMachineControlComposition({
        // After a cut-off roast the drum may still hold beans: no automatic hopper wait until the next Charge.
        hopperWaitId:
            workspaceOwnerId && !interruptedRoast ? `${workspaceOwnerId}:${user?.id}:${hopperWaitSessionId}` : null,
        hopperOpenAllowed: hopperOpenAllowed && chargeAdmission.ready && !reviewing,
        prepareFillCharge,
        fillClose,
        auditOwnerId:
            isWorkspaceReady && (hopperOpenAllowed || storeActions.sessionOwnerId === workspaceOwnerId)
                ? workspaceOwnerId
                : undefined,
        auditActorId: user?.id,
        sidecarConnected,
        reconnecting,
        liveData,
        pidRuntime,
        roastFinished: batchRoastFinished(
            heatHoldAfterDrop,
            roastEnded,
            logEntries.some((e) => e.event === 'Drop'),
        ),
        pidDropBehavior: roastSettings.pidDropBehavior,
        chargeOriginMs: roastStartMs > 0 ? roastStartMs : null,
        replayPoints,
        replayMachineMismatch,
        replayDropTime,
        referenceTpTime,
        replayHeaterEvents: heatEvents,
        referenceChargeBtC,
        referenceDropBtC,
        referenceKey: referenceId ?? null,
        doorAuto: { fill: roastSettings.autoFillOpen, discharge: roastSettings.autoDischargeOpen },
        onDoorAutoChange: setDoorAuto,
        reheat: {
            enabled: roastSettings.reheatEnabled,
            heater: roastSettings.reheatHeater,
            targetBt: roastSettings.reheatTargetBtC,
        },
        onReheatChange: setReheat,
        liveBt: replayBt,
        elapsed,
        roasting: phase === 'roasting',
        preheating: phase === 'preheating',
        replayOnCharge: roastSettings.replayOnCharge,
        dischargeAssist: {
            enabled: roastSettings.dischargeAssistEnabled,
            closeEnabled: roastSettings.dischargeCloseEnabled,
            closeSec: roastSettings.dischargeAssistCloseSec,
            leadC: roastSettings.dischargeAssistLeadC,
        },
        confirmedTurningPoint: confirmedTP,
        observationQuality,
        lastValidReceivedAtMs,
        lastValidDeviceTimestamp,
        pollIntervalMs,
        // eslint-disable-next-line react-hooks/purity -- fresh wall-clock must stop stale Replay before this commit's write effects
        nowMs: Date.now(),
        onHeaterCommitted: handleHeaterCommitted,
        onApplied: handleControlApplied,
        onDischargeDelivery,
        diagnostics: { sessionId: charged ? sessionId : null, receivedAtMs: feedbackReceivedAtMs, sample: liveData },
    });
    const activeAlerts = useRoastAlerts({
        enabled: roastSettings.alertsEnabled,
        soundEnabled: roastSettings.alertSoundEnabled,
        soundKind: roastSettings.alertSoundKind,
        tpEnabled: roastSettings.alertTpEnabled,
        rorCrashCPerMin: roastSettings.alertRorCrashCPerMin,
        btMaxC: roastSettings.alertBtMaxC,
        afterTurningPoint: turningPoints.length > 0,
        logEntries,
        timeAlerts,
        referenceFcStartSec,
        referenceDropSec: replayDropTime,
        chargeTempEnabled: roastSettings.alertChargeTempEnabled,
        // The hopper card's target, so the alarm and the automatic hopper agree.
        referenceChargeBtC: machineControl.doors.fill.bt,
    });
    useEffect(() => {
        if (reviewing) machineControl.replay.stop();
    }, [reviewing, machineControl.replay.stop]);
    useLayoutEffect(() => {
        replayActiveRef.current = machineControl.replay.active;
        replayStopRef.current = machineControl.replay.stop;
    }, [machineControl.replay.active, machineControl.replay.stop]);

    const handleCancelDrop = useCallback(() => {
        const sessionId = saveFlow.flow.summaryData?.sessionId;
        const restore = useRoastingStore.getState().completed?.restore;
        if (!sessionId || restore?.sessionId !== sessionId) return;
        if (!lifecycle.cancelDrop(sessionId)) {
            logger.capture(new Error('Roast summary Drop cancellation failed'));
            return;
        }
        machineControl.replay.restore(restore?.replayActive ?? false);
        saveFlow.flow.closeSummary();
    }, [lifecycle, machineControl.replay, saveFlow.flow]);
    useLayoutEffect(() => {
        handleCancelDropRef.current = handleCancelDrop;
    }, [handleCancelDrop]);
    const [noteInput, setNoteInput] = useState('');
    const handleNoteSubmit = useCallback(() => {
        const body = noteInput.trim();
        if (!body) return;
        editing.addNoteNow(body);
        setNoteInput('');
    }, [editing.addNoteNow, noteInput]);

    // ── 표시용 파생값 ─────────────────────────────────────────────
    // const { deltaBT, deltaET } = useMemo(() => calcDelta(livePoints, unit), [livePoints, unit]);
    const targetDelta = useMemo(
        () =>
            roastSettings.showTargetCurve && charged && !roastEnded
                ? calcTargetDelta(rawBT, backgroundCurvePoints, elapsed, unit)
                : null,
        [roastSettings.showTargetCurve, charged, roastEnded, rawBT, backgroundCurvePoints, elapsed, unit],
    );
    const roastLogDisplayEntries = useMemo(
        () => buildRoastLogDisplayEntries(bbpChartEntries, roastEnded, charged, timeStr, rawBT, roastPhaseName, unit),
        [bbpChartEntries, roastEnded, charged, timeStr, rawBT, roastPhaseName, unit],
    );
    const reviewChartTurningPoints = useMemo(() => {
        if (!reviewSnapshot) return [];
        const logged = curveEntries.find((entry) => entry.event === 'TP' && entry.tempC != null);
        const loggedTime = logged ? logEntryTimeSec(logged) : null;
        if (logged?.tempC != null && loggedTime != null) return [{ timeSec: loggedTime, temp: logged.tempC }];
        const drop = curveEntries.find((entry) => entry.event === 'Drop');
        const limit = (drop ? logEntryTimeSec(drop) : null) ?? reviewSnapshot.elapsed;
        const xs: number[] = [];
        const bt: number[] = [];
        for (const point of reviewSnapshot.livePoints) {
            if (point.time < 0 || point.time > limit || !Number.isFinite(point.bt)) continue;
            xs.push(point.time);
            bt.push(point.bt);
        }
        return detectTurningPoints(xs, bt)
            .slice(0, 1)
            .map(({ timeSec, temp }) => ({ timeSec, temp }));
    }, [reviewSnapshot, curveEntries]);
    const reviewHeatSet = useMemo(() => {
        if (!reviewing || reviewHeaterEvents == null) return chart.visibleHeatSet;
        const drop = curveEntries.find((entry) => entry.event === 'Drop');
        const dropTime = (drop ? logEntryTimeSec(drop) : null) ?? curveElapsed;
        const points = chart.visibleControlXs.map((t, index) => ({
            t,
            heaterSet: chart.visibleHeatSet[index] ?? null,
        }));
        return editedHeatSet(points, dropTime, reviewHeaterEvents) ?? chart.visibleHeatSet;
    }, [reviewing, reviewHeaterEvents, curveEntries, curveElapsed, chart.visibleControlXs, chart.visibleHeatSet]);
    const controlChanges = useMemo(
        () => [
            ...bbpChartEntries.flatMap((entry) =>
                entry.event === 'Control' && entry.appliedControl
                    ? [{ timeSec: entry.timeSec ?? 0, values: entry.appliedControl }]
                    : [],
            ),
            ...(roastSettings.recordVirtualControls && virtualControlLinesAllowed(machineSnapshot?.machine_roaster_key)
                ? manualNotesToControlChanges(bbpChartEntries)
                : []),
        ],
        [bbpChartEntries, roastSettings.recordVirtualControls, machineSnapshot?.machine_roaster_key],
    );
    const chartFrame = useMemo(
        () =>
            buildChartFrame({
                isFullscreen,
                bbpActive: reviewing ? false : bbpActive,
                bbpNowSec: timeline.frame.bbpNowSec,
                bbpRange: timeline.frame.bbpRange,
                displayedElapsed: timeline.frame.displayedElapsed,
                bbpRecording,
                bbpRecorded: timeline.frame.bbpRecorded,
                awaitingNextCharge,
                showTargetCurve: roastSettings.showTargetCurve,
                targetProfileId: referenceId,
                targetPointCount: timeline.frame.targetPointCount,
                showTargetDeltaLabel: roastSettings.showTargetDeltaLabel,
                targetCurvePointCount: backgroundCurvePoints.length,
                showControlChart: roastSettings.showControlChart,
                showControlDrum: roastSettings.showControlDrum,
                showControlHeat: roastSettings.showControlHeat,
                showControlFan: roastSettings.showControlFan,
                showProfileDrum: roastSettings.showProfileDrum,
                showProfileHeat: roastSettings.showProfileHeat,
                showProfileFan: roastSettings.showProfileFan,
                readUnits: chart.visibleReadUnits,
                referenceReadUnits: chart.visibleTargetReadUnits,
                controlXs: chart.visibleControlXs,
                drumTemp: chart.visibleDrumTemp,
                heatPower: chart.visibleHeatPower,
                fanSpeed: chart.visibleFanSpeed,
                heatSet: reviewHeatSet,
                heatTarget,
                controlChanges,
                referenceXs: chart.visibleTargetXs,
                referenceDrum: chart.visibleTargetDrum,
                referenceHeater: chart.visibleTargetHeater,
                referenceFan: chart.visibleTargetFan,
                charged,
                eventMarkers,
                turningPoints: reviewing ? reviewChartTurningPoints : turningPoints,
                phaseSegments,
                showFcBand: roastSettings.showFcBand,
            }),
        [
            isFullscreen,
            reviewing,
            bbpActive,
            timeline.frame.bbpNowSec,
            timeline.frame.bbpRange,
            timeline.frame.displayedElapsed,
            bbpRecording,
            timeline.frame.bbpRecorded,
            awaitingNextCharge,
            roastSettings,
            referenceId,
            timeline.frame.targetPointCount,
            backgroundCurvePoints.length,
            chart.visibleReadUnits,
            chart.visibleTargetReadUnits,
            chart.visibleControlXs,
            chart.visibleDrumTemp,
            chart.visibleHeatPower,
            chart.visibleFanSpeed,
            reviewHeatSet,
            heatTarget,
            controlChanges,
            chart.visibleTargetXs,
            chart.visibleTargetDrum,
            chart.visibleTargetHeater,
            chart.visibleTargetFan,
            charged,
            eventMarkers,
            reviewChartTurningPoints,
            turningPoints,
            phaseSegments,
        ],
    );

    // ── 렌더 ──────────────────────────────────────────────────────
    // Stable identities: the memoized header skips the per-poll render of this view.
    const changeTargetProfile = useCallback(
        (id: string | null) => {
            void setUserSelectedTarget(id).then((applied) => {
                if (applied) setHistoryReference(null);
            });
        },
        [setUserSelectedTarget],
    );
    const openReferencePicker = useCallback(() => setReferencePickerOpen(true), []);
    const clearHistoryReference = useCallback(() => setHistoryReference(null), []);

    return (
        <div
            className={`flex h-full min-h-0 flex-col gap-0 overflow-hidden pt-4.5 pb-3 ${
                isFullscreen ? 'px-6' : 'pl-6 pr-0'
            }`}
        >
            <RoastHeader
                showInventorySource={!isStarter}
                targetProfileId={targetProfileId}
                selectedBeanId={selectedBeanId}
                selectedBlendId={selectedBlendId}
                onBlendChange={setSelectedBlendId}
                sourceCandidates={sourceOptions.candidates}
                fallbackBeanName={handoffBeanName}
                onTargetProfileChange={changeTargetProfile}
                onBeanChange={setSelectedBeanId}
                historyReferenceName={reference?.name ?? null}
                historyReferenceFailed={historyReferenceFailed}
                onChooseHistoryReference={openReferencePicker}
                onClearHistoryReference={clearHistoryReference}
            />
            {referencePickerOpen && (
                <HistoryReferencePicker
                    key={workspaceOwnerId}
                    ownerId={workspaceOwnerId}
                    onSelect={setHistoryReference}
                    onClose={() => setReferencePickerOpen(false)}
                />
            )}

            {isStarter && (phase === 'preheating' || phase === 'standby') && (
                <div className="flex items-center gap-3 border-y border-border px-3 py-2 text-xs">
                    <label htmlFor={starterDoseId} className="font-medium text-primary">
                        {t('planGate.starter_dose')}
                    </label>
                    <input
                        id={starterDoseId}
                        type="number"
                        min="0.001"
                        max={STARTER_MAX_DOSE_GRAMS / 1000}
                        step="0.001"
                        value={starterDoseValue}
                        onChange={(event) => {
                            setConfirmedStarterDose(null);
                            setStarterDose({ owner: workspaceOwnerId, value: event.target.value });
                        }}
                        className="w-24 rounded border border-border bg-surface px-2 py-1 text-right text-primary"
                    />
                    <Button
                        size="sm"
                        variant="outline"
                        disabled={!starterMachineId || !validStarterDose || starterWeightGrams === draftWeightGrams}
                        onClick={() => {
                            if (!starterMachineId || !validStarterDose) return;
                            setConfirmedStarterDose({
                                owner: workspaceOwnerId,
                                machineId: starterMachineId,
                                weightGrams: draftWeightGrams,
                            });
                        }}
                    >
                        {t('planGate.starter_confirm_dose')}
                    </Button>
                    <p aria-live="polite" className="m-0 text-muted">
                        {t(
                            !hasStarterMachine
                                ? 'planGate.starter_connect_machine'
                                : chargeAdmission.ready
                                  ? 'planGate.starter_ready'
                                  : starterWeightGrams != null
                                    ? `planGate.${chargeAdmission.refusalCode ?? 'charge_preparing'}`
                                    : validStarterDose
                                      ? 'planGate.starter_confirm_before_charge'
                                      : starterDoseOverLimit
                                        ? 'planGate.starter_dose_limit'
                                        : 'planGate.starter_weight_required',
                        )}
                    </p>
                </div>
            )}

            <ActiveRoastSensorNotices
                showAutoChargeUnavailable={autoChargeUnavailable(
                    phase,
                    roastSettings.autoChargeEnabled,
                    hasRawTemperature,
                )}
                showAutoDropUnavailable={autoDropUnavailable(phase, roastSettings.autoDropEnabled, hasRawTemperature)}
                autoChargeMessage={t('settings.tabs.roast.autoChargeUnavailable')}
                autoDropMessage={t('settings.tabs.roast.autoDropUnavailable')}
            />

            <div
                className={chartFrame.className}
                data-testid={chartFrame.testId}
                data-bbp-elapsed={chartFrame.bbpElapsed}
                data-bbp-span={chartFrame.bbpSpan}
            >
                <div className="flex gap-0 flex-1 min-h-0 flex-row">
                    <RoastChartContainer
                        bbpRange={chartFrame.bbpRange}
                        chartAreaRef={chart.chartAreaRef}
                        mainChartHeight={chart.mainChartHeight}
                        minTime={chart.minTime}
                        maxTime={chart.maxTime}
                        effectiveZoomRange={chart.effectiveZoomRange}
                        isChartDragging={chart.isChartDragging}
                        handleChartPointerDown={chart.handleChartPointerDown}
                        handleChartPointerMove={chart.handleChartPointerMove}
                        endChartDrag={chart.endChartDrag}
                        xs={chart.visibleXs}
                        btActual={chart.visibleBtActual}
                        etActual={chart.visibleEtActual}
                        rorActual={chart.visibleRorActual}
                        rorEtActual={chart.visibleRorEtActual}
                        targetXs={chart.visibleTargetXs}
                        targetBt={chart.visibleTargetBt}
                        targetEt={chart.visibleTargetEt}
                        targetRor={chart.visibleTargetRor}
                        targetEtRor={chart.visibleTargetEtRor}
                        showTargetCurve={chartFrame.showTargetCurve}
                        showProfileBt={roastSettings.showProfileBt}
                        showProfileEt={roastSettings.showProfileEt}
                        showProfileRor={roastSettings.showProfileRor}
                        showProfileEtRor={roastSettings.showProfileEtRor}
                        showProfileDrum={roastSettings.showProfileDrum}
                        showProfileHeat={roastSettings.showProfileHeat}
                        showProfileFan={roastSettings.showProfileFan}
                        showTargetDeltaLabel={chartFrame.showTargetDeltaLabel}
                        showET={roastSettings.showET}
                        showRoR={roastSettings.showRoRChart}
                        showRoRET={roastSettings.showRoRET}
                        controlData={chartFrame.controlData}
                        showControlDrum={roastSettings.showControlDrum}
                        showControlHeat={roastSettings.showControlHeat}
                        showControlFan={roastSettings.showControlFan}
                        mergeControlChart={roastSettings.mergeControlChart}
                        controlChartHeightPct={roastSettings.controlChartHeightPct}
                        controlYMin={roastSettings.controlYMin}
                        controlYMax={roastSettings.controlYMax}
                        tempMinC={bbpTempMinC}
                        tempMaxC={bbpTempMaxC}
                        rorYMin={roastSettings.rorYMin}
                        rorYMax={roastSettings.rorYMax}
                        elapsed={chartFrame.elapsed}
                        charged={chartFrame.charged}
                        eventMarkerStyle={roastSettings.eventMarkerStyle}
                        eventMarkers={chartFrame.eventMarkers}
                        turningPoints={chartFrame.turningPoints}
                        phaseSegments={chartFrame.phaseSegments}
                        showFcBand={chartFrame.showFcBand}
                        unit={unit}
                        onCursorIdx={handleChartCursorIdx}
                        savedReview={reviewing}
                        recordManualControls={phase === 'roasting' || bbpActive}
                        noteControlIds={
                            phase === 'roasting'
                                ? undefined
                                : registeredNoteControlIds(machineSnapshot?.machine_roaster_key)
                        }
                        machineId={machineSnapshot?.machine_id}
                        {...editing.chartHandlers}
                    />

                    {/* 그래프 | Machine Control | 온도 패널 — MC는 쓰기 가능 머신에서만 렌더 */}
                    <MachineControlPanel
                        model={machineControl}
                        liveData={liveData}
                        replayPoints={replayPoints}
                        temperatureUnit={unit}
                        commandsLocked={reviewing}
                        hopperOpenAllowed={hopperOpenAllowed && chargeAdmission.ready}
                        prepareFillCharge={prepareFillCharge}
                        fillClose={fillClose}
                        hotkeysEnabled={isRoastShortcutBaseEnabled({
                            isActive,
                            showEndRoastModal: saveFlow.flow.endRoastModal,
                            showSummaryModal: saveFlow.flow.summaryModal,
                            showContinueModal: saveFlow.flow.continueModal,
                        })}
                    />

                    <RoastSidePanel
                        key={reviewSnapshot?.sessionId ?? 'live'}
                        rawBT={rawBT}
                        rawET={rawET}
                        displayRoR={displayRoR}
                        timeStr={timeStr}
                        unit={unit}
                        phase={phase}
                        readFeedback={<ReadFeedback />}
                        charged={charged}
                        roastEnded={roastEnded}
                        // deltaBT={deltaBT}
                        // deltaET={deltaET}
                        targetDelta={targetDelta}
                        activeAlerts={activeAlerts}
                        dtrPct={dtrPct}
                        devTimeStr={devTimeOnly}
                        rollingDtrPct={rollingDtrPct}
                        rollingDevTimeStr={rollingDevTimeOnly}
                        fcDualMarkEnabled={fcDualMarkEnabled}
                        fcDualUnwind={fcDualUnwind}
                        logEntries={bbpChartEntries}
                        pressedButtons={pressedButtons}
                        roastLogDisplayEntries={roastLogDisplayEntries}
                        referenceLog={referenceLog}
                        machineId={machineSnapshot?.machine_id}
                        noteInput={noteInput}
                        onNoteChange={setNoteInput}
                        onNoteSubmit={handleNoteSubmit}
                        onMarkEvent={markEvent}
                        onAddEvent={editing.addEvent}
                        onCycleFc={cycleFc}
                        onHandleDrop={markDrop}
                        onRemoveLogEntry={editing.removeEntry}
                        logEditOptions={editing.logEditOptions}
                        onEnterStandby={lifecycle.handleEnterStandby}
                        onManualCharge={markCharge}
                        chargeLocked={chargeLock.locked}
                        reviewing={reviewing}
                        onDismissReview={dismissReview}
                        reviewSaveError={reviewSaveError}
                        onEndRoast={handleEndRoastClick}
                        bbpTimer={bbpTimer}
                        bbpChargeWait={bbpChargeWait}
                    />
                </div>
            </div>

            <ReplayProfileChangeModal
                open={profileChangeOpen}
                onCancel={cancelReplayProfileChange}
                onConfirm={confirmReplayProfileChange}
            />
            <EndRoastModal
                open={saveFlow.flow.endRoastModal}
                timeStr={timeStr}
                onClose={saveFlow.flow.closeEndRoast}
                onConfirm={confirmEndRoast}
            />
            <RoastSummaryModal
                ref={summaryModalRef}
                bbpEnabled={bbpEnabled}
                starter={isStarter}
                open={saveFlow.flow.summaryModal}
                summaryData={saveFlow.flow.summaryData}
                isSaving={saveFlow.isSaving}
                ambientTemp={weatherData?.temperature}
                ambientHumidity={weatherData?.humidity}
                selectedBeanId={orNull(saveFlow.flow.summaryData?.selectedBeanId)}
                selectedBlendId={orNull(saveFlow.flow.summaryData?.selectedBlendId)}
                planBatchHandoff={orNull(saveFlow.flow.summaryData?.planBatchHandoff)}
                fallbackBeanName={orNull(saveFlow.flow.summaryData?.handoffBeanName)}
                onClose={saveFlow.flow.closeSummary}
                canCancelDrop={dropCancelable}
                onCancelDrop={handleCancelDrop}
                onDiscard={() => {
                    void saveFlow.discardSummary();
                }}
                onSave={saveFlow.handleSave}
            />

            <PlanBatchContinueModal
                show={saveFlow.flow.continueModal}
                candidates={saveFlow.flow.continueCandidates}
                onStartNext={saveFlow.handleStartNext}
                onDismiss={() => {
                    completeBatch();
                    saveFlow.flow.dismissContinue();
                }}
                onGoToSchedule={() => {
                    saveFlow.flow.dismissContinue();
                    onPlanBatchComplete?.();
                }}
            />

            <ActiveRoastOnboarding isActive={isActive} />
        </div>
    );
};
