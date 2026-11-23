import {
    newTurnaround,
    noteTurnaround,
    TURNAROUND_RISE_C,
    type Turnaround,
    turnaroundFloorPassed,
} from '@shared/lib/batchTurnaround';
import { isSidecarHttpError } from '@shared/lib/sidecar';
import type { DoorProbeResult } from '@shared/types/sidecar';
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { ControlOrigin } from '../lib/controlSender';
import { carryReplayEventIds, remapReplayIndex, resolveReplayPlan } from '../lib/heater-events';
import { deliverHeaterCommand } from '../lib/heaterDelivery';
import {
    type DischargeAssist,
    eventTrigger,
    extractReplayEvents,
    judgeReplay,
    PRE_DROP_CONFIRM_SAMPLES,
    preDropLeadDue,
    type ReplayEvent,
    type ReplayPoint,
} from '../lib/replay';
import {
    appendReplayDischargeAudit,
    type DischargeDwellEvidence,
    type DischargeObservation,
    type ReplayDischargeAudit,
    reportReplayDischargeAuditFailure,
} from '../lib/replayDischargeAudit';
import { consumeHopperAttempt, hopperAttempted } from './useHopperControl';
import { useReplayStopDiagnostics } from './useReplayStopDiagnostics';

/** Matches R04 `ObservationQuality`. Duplicated so this slice does not import another feature. */
export type ObservationQuality = 'valid' | 'stale' | 'retransmit' | 'null' | 'spike' | 'poll_error' | 'reconnecting';

export type DischargeDelivery =
    | { phase: 'started'; timeSec: number; bt: number }
    | { phase: 'settled'; accepted: boolean; timeSec: number; bt: number };

export interface ReplayControlInputs {
    hopperWaitId?: string | null;
    hopperOpenAllowed?: boolean;
    /** Door card: hopper target BT while its automatic switch is on. null = off. Independent of Replay. */
    fillTargetBt?: number | null;
    /** Door card: discharge target BT while its automatic switch is on. null = off. Independent of Replay. */
    dischargeTargetBt?: number | null;
    writeFillOpen?: (signal: AbortSignal, canDispatch: () => boolean) => Promise<DoorProbeResult | null>;
    /** Stable live Charge UUID, preserved by Drop undo. Required for physical actions. */
    sessionId?: string | null;
    /** Frozen into intent/result. Missing workspace identity blocks automatic discharge. */
    auditOwnerId?: string;
    auditActorId?: string;
    /** 타겟 프로파일 커브 (charge 기준 상대 시간) — 없으면 Replay 비활성 */
    referencePoints: ReplayPoint[] | null;
    /**
     * 레퍼런스가 다른 기종에서 기록됐다 — Replay는 같은 기기만 재생한다. 히터 스케일이
     * 다르면(WxA coarse 0~10 스텝 vs % 기종) 전 이벤트가 clamp로 최대/최소 화력에 붙는다.
     * 양쪽 키가 모두 있고 다를 때만 true — 마이그레이션 이전 프로파일(null)은 막지 않는다.
     */
    referenceMachineMismatch: boolean;
    /** 레퍼런스의 charge→drop 초 — 배출 후 기록(쿨다운 조작)을 재생에서 제외한다 */
    referenceDropTime: number | null;
    /** 저장된 기준 TP. 이번 배치의 실제 TP 게이트와 별개다. */
    referenceTpTime?: number | null;
    /** 자체 화력 계획. null = 프로파일 계획 없음; undefined = 직접 선택한 기록의 TSV. */
    profileHeaterEvents?: unknown;
    /** Raw BT, gated by collection-boundary `observationQuality`; never display EMA. */
    liveBt: number | null;
    elapsed: number;
    /** phase === 'roasting' — 이 밖에서는 판정도 쓰기도 하지 않는다 */
    roasting: boolean;
    /** 설정이 켜져 있으면 Charge 상승에서 Replay를 켠다. 화면에서 끈 배치는 다음 Charge까지 꺼져 있다. */
    armOnCharge?: boolean;
    /** 이번 Charge가 대기 PID를 풀었다 — 설정과 무관하게 Charge 상승에서만 켠다. 호퍼 대기는 켜지 않는다. */
    armAfterWaitPid?: boolean;
    /**
     * 실기 TP 사실 — 게이트와 대기 UI를 여기서 파생한다. fallback은 BT를 열지 않는다 (#314).
     * 뷰에 tpWaiting boolean을 두지 않는다.
     */
    confirmedTurningPoint: { fallback?: boolean } | null;
    heaterWritable: boolean;
    /** PID가 off가 아니면 Replay 불가 — 히터 소유권은 하나 */
    pidEngaged: boolean;
    roastFinished: boolean;
    sidecarConnected: boolean;
    /** Drop-zero retry signal only; never blocks or stops ordinary Replay. */
    safeOffUnacknowledged: boolean;
    /**
     * 배출 시 화력 정책 — pidDropBehavior 공용 (#316). PID든 Replay든 "DROP 후
     * 화력을 어떻게 둘지"는 한 정책이다. zero면 배출 즉시 heater 0을 쓴다(PID
     * off와 같은 타이밍 — 유예를 두면 Drop 취소·End 확정과 얽혀 오발/누락이 생긴다).
     * hold면 마지막 재생 값을 남긴다 — 설정으로 선택된, 문서화된 잔류다.
     */
    dropBehavior: 'hold' | 'zero';
    /** Hold ordinary writes while the sidecar reconnects. */
    reconnecting: boolean;
    /**
     * R04 collection-boundary quality. Ordinary TIME/BT writes run only on `'valid'`.
     * Required: `null` means this generation has no observation yet (hold).
     * Do not omit the field for test convenience — pass `'valid'` when a write is expected.
     */
    observationQuality: ObservationQuality | null;
    /**
     * Last-valid observation wall-clock. Explicit `null` = this generation has no last-valid (hold).
     * Omit with `nowMs` to skip last-valid age hold in tests.
     */
    lastValidReceivedAtMs?: number | null;
    /** Sidecar monotonic read-clock seconds. Required for physical discharge continuity. */
    lastValidDeviceTimestamp?: number | null;
    /** Expected collection interval. Physical discharge fails closed without it. */
    pollIntervalMs?: number;
    /** Wall-clock for last-valid age. Omit with lastValid to skip age hold in tests. */
    nowMs?: number | null;
    /**
     * Issued sample for one Replay discharge-open attempt.
     * `started` is synchronous with the send. `settled` follows an acknowledged write,
     * or a failed, timed-out, or aborted attempt. An abort can settle during render.
     */
    onDischargeDelivery?: (event: DischargeDelivery) => void;
    /** 논리 명령 응답(지원 맵은 설정값 읽기 검증 포함). 요청값 불일치·null은 실패, 실측 확인은 별도. */
    writeHeater: (value: number, origin?: ControlOrigin) => Promise<number | null>;
    /** Guarded retry: confirm the command first where supported, then resend only if needed. */
    retryHeater?: (value: number) => Promise<number | null>;
    connectionEpoch?: number;
    dischargeOpenSupported?: boolean;
    roaster?: string | null;
    /** One physical command attempt; no automatic retry or movement confirmation. */
    writeDischargeOpen?: (signal: AbortSignal) => Promise<DoorProbeResult | null>;
    /** Stirrer and cooler just under the discharge BT. Runs only while assist is on. */
    writePreDropOutputs?: (signal: AbortSignal) => Promise<void>;
    /** One discharge-close after an acknowledged open. No connection epoch. No retry. */
    writeDischargeClose?: (signal: AbortSignal) => Promise<void>;
    /** `enabled` gates the lead, `closeEnabled` the close. */
    dischargeAssist: DischargeAssist;
    /**
     * 미전송 Replay heater만 선택 취소. fan/drum·수동 commit·DROP zero(safety)는 남긴다.
     */
    cancelUnsentHeater: () => void;
    /**
     * heater write_map.max — `/status.control.limits.heater.max`. Bounds the Replay plan.
     */
    heaterMax?: number | null;
    heaterMin?: number | null;
    /** Device write_map step when the sidecar actually has one. Never a UI percent snap. */
    heaterStep?: number | null;
}

/** 재생 중지 사유 — 'finished'는 배치 종료라 UI에 표시하지 않는다 */
/** Door card status line while that door's automatic switch is on. null = nothing to say. */
export type FillAutoStatus = 'notReady' | 'fall' | 'floor' | 'ready' | 'sent' | 'failed' | 'cancelled' | 'reconnected';
export type DischargeAutoStatus = 'tp' | 'floor' | 'pid' | 'ready' | 'sent' | 'failed' | 'reconnected' | 'unavailable';

export type ReplayStopReason =
    | 'disconnected'
    | 'pid'
    | 'unwritable'
    | 'finished'
    | 'manual'
    | 'profileChanged'
    | 'timingGap'
    | 'dischargeAttempted'
    | 'writeFailed';

const replayStopCause = ({
    sidecarConnected,
    pidEngaged,
    heaterWritable,
    roastFinished,
}: {
    sidecarConnected: boolean;
    pidEngaged: boolean;
    heaterWritable: boolean;
    roastFinished: boolean;
}): ReplayStopReason | null => {
    if (!sidecarConnected) return 'disconnected';
    if (pidEngaged) return 'pid';
    if (!heaterWritable) return 'unwritable';
    if (roastFinished) return 'finished';
    return null;
};

/**
 * 연속 렌더 사이 elapsed가 이만큼 **초과** 뛰면 JS가 멈췄던 것으로 본다 (#313).
 * elapsed는 호스트 시계에서 유도되지만 갱신은 webview 타이머·폴링이 하므로, 창
 * 최소화·App Nap·슬립으로 webview가 스로틀되면 멈췄다가 복귀 때 한 번에 점프한다.
 * 그동안 실기는 마지막 화력으로 계속 돌았고 UI만 Replay On이었다 — fail-closed로
 * 멈추고 사람이 확인 후 다시 켠다. 정상 틱은 1초(지터 2초), 최대 폴링 주기 1초.
 * ponytail: sidecar heartbeat로 판정을 옮기면(#308) 이 감지는 그쪽 책임이 된다.
 */
const SAMPLE_GAP_LIMIT_S = 5;
/** Last-valid age above this holds ordinary writes. Replay stays on. */
export const PROPOSED_OBSERVATION_STALE_LIMIT_MS = 5_000;

/** NaN !== NaN, so a bad elapsed or timestamp must not schedule another render. */
const sameNumber = (left: number, right: number) => left === right || (Number.isNaN(left) && Number.isNaN(right));

// Session lifetime, including view remount and Drop undo. An ambiguous delivery is still an attempt.
const dischargeAttemptedSessions = new Set<string>();
/**
 * Earliest roast time an automatic discharge may open. A floor, not a tuned value: no real roast
 * drops within three minutes of Charge, and a manual Drop is never gated.
 */
const DISCHARGE_FLOOR_SEC = 180;
/**
 * Per live Charge session, the sidecar read clock of its first reading taken after Charge. Every
 * floor must also pass on this clock: the host clock behind `elapsed` and `nowMs` can be set
 * forward. `before` is the reading already held when the session appeared; it predates Charge, so
 * only a newer one starts the clock.
 */
const dischargeDeviceStarts = new Map<string, { before: number | null; start: number | null }>();
const cancelledHopperWaits = new Set<string>();
// A failed or unconfirmed hopper send, per wait. Module-wide like the attempt itself, so a remount keeps it.
const failedHopperWaits = new Set<string>();
// Per Charge wait: when it was first seen and the lowest valid BT since. Survives a view remount.
type HopperWait = {
    sinceMs: number;
    /** Sidecar read clock of the first current reading in this wait. null = none yet, floor not passed. */
    sinceDevice: number | null;
    /** Bottom search over post-floor readings. The hopper reads only its bottom. */
    seen: Turnaround;
    lastReceivedAtMs: number;
    epoch: number | undefined;
};
const hopperWaits = new Map<string, HopperWait>();
/**
 * Earliest the automatic hopper may open after a Charge wait starts. A floor, not a tuned value:
 * no drum is ready for the next Charge within a minute of Drop.
 */
const hopperFloorPassed = (wait: HopperWait, hostMs: number, deviceTimestamp: number | null | undefined) =>
    turnaroundFloorPassed(wait.sinceMs, hostMs, wait.sinceDevice, deviceTimestamp);

/**
 * How a new valid reading continues a door action's one-second hold. Both clocks must move forward
 * and neither may skip more than `gapMs`; anything else starts the hold over. Shared by the hopper
 * and discharge doors. `device` is the sidecar read clock in seconds, `receipt` the host clock in ms.
 */
const dwellStep = (
    last: { device: number; receipt: number } | null,
    device: number,
    receipt: number,
    gapMs: number,
): 'same' | 'reset' | 'start' | 'extend' => {
    if (!last) return 'start';
    if (last.device === device && last.receipt === receipt) return 'same';
    if (device <= last.device || receipt <= last.receipt) return 'reset';
    return (device - last.device) * 1000 > gapMs || receipt - last.receipt > gapMs ? 'start' : 'extend';
};
/** The hold has lasted a second on both clocks. */
const dwellHeld = (firstDevice: number, firstReceipt: number, device: number, receipt: number) =>
    device - firstDevice >= 1 && receipt - firstReceipt >= 1000;

/**
 * Render-phase plan updates compare these keys, not array identity.
 * A new array with the same samples would otherwise setState on every pass and
 * throw "Too many re-renders" over a live roast.
 */
const replayReferenceKey = (points: ReplayPoint[] | null): string => {
    if (points == null) return 'loading';
    let key = `${points.length}`;
    for (const point of points) key += `|${point.t},${point.bt},${point.heaterSet ?? ''}`;
    return key;
};

const replayProfileEventsKey = (events: unknown): string => JSON.stringify(events) ?? 'recorded';

/**
 * Replay Assist 수명 관리 (#300). 판정은 lib/replay의 순수 함수가 하고,
 * 이 훅은 켜기/끄기와 안전 중지만 담당한다.
 *
 * 기본 OFF, 명시적 토글 또는 Drop 취소로 복원. 시작·재개 시 현재 시간·BT로 처음부터 판정해
 * 마지막으로 충족한 화력 하나를 적용하고, 이후 이벤트부터 이어간다.
 */
export const useReplayControl = ({
    hopperWaitId,
    hopperOpenAllowed = false,
    fillTargetBt = null,
    dischargeTargetBt = null,
    writeFillOpen,
    sessionId,
    auditOwnerId,
    auditActorId,
    referencePoints,
    referenceMachineMismatch,
    referenceDropTime,
    referenceTpTime,
    profileHeaterEvents,
    liveBt,
    elapsed,
    roasting,
    armOnCharge = false,
    armAfterWaitPid = false,
    confirmedTurningPoint,
    heaterWritable,
    pidEngaged,
    roastFinished,
    sidecarConnected,
    dropBehavior,
    safeOffUnacknowledged,
    reconnecting,
    observationQuality,
    lastValidReceivedAtMs,
    lastValidDeviceTimestamp,
    pollIntervalMs,
    nowMs,
    onDischargeDelivery,
    writeHeater,
    retryHeater,
    connectionEpoch,
    dischargeOpenSupported = false,
    roaster = null,
    writeDischargeOpen,
    writePreDropOutputs,
    writeDischargeClose,
    dischargeAssist,
    cancelUnsentHeater,
    heaterMax,
    heaterMin,
    heaterStep,
}: ReplayControlInputs) => {
    const minHeater = heaterMin ?? 0;
    const maxHeater = heaterMax ?? 100;
    const pointsKey = replayReferenceKey(referencePoints);
    const profileKey = replayProfileEventsKey(profileHeaterEvents);
    // null points = 로딩. 이전 프로파일 계획을 새 프로파일에 쓰지 않는다.
    // biome-ignore lint/correctness/useExhaustiveDependencies: pointsKey is the curve identity
    const extracted = useMemo(
        () => (referencePoints ? extractReplayEvents(referencePoints, referenceDropTime, referenceTpTime) : null),
        [pointsKey, referenceDropTime, referenceTpTime],
    );
    const [batchEvents, setBatchEvents] = useState<ReplayEvent[] | null>(null);
    const [prevExtracted, setPrevExtracted] = useState(extracted);
    const [prevProfileKey, setPrevProfileKey] = useState(profileKey);
    const [prevReferenceTpTime, setPrevReferenceTpTime] = useState(referenceTpTime);
    const sourceChanged =
        extracted !== prevExtracted ||
        profileKey !== prevProfileKey ||
        !Object.is(referenceTpTime, prevReferenceTpTime);
    if (sourceChanged) {
        setPrevExtracted(extracted);
        setPrevProfileKey(profileKey);
        setPrevReferenceTpTime(referenceTpTime);
        if (batchEvents != null) setBatchEvents(null);
    }
    const {
        plan: resolvedPlan,
        source: planSource,
        overrideInvalid,
        // biome-ignore lint/correctness/useExhaustiveDependencies: pointsKey and profileKey are the plan identity
    } = useMemo(
        () =>
            resolveReplayPlan({
                points: referencePoints,
                dropTime: referenceDropTime,
                referenceTpTime,
                profileEvents: profileHeaterEvents,
                batchEvents: sourceChanged ? null : batchEvents,
                heaterMin: minHeater,
                heaterMax: maxHeater,
                heaterStep: heaterStep ?? undefined,
            }),
        [
            pointsKey,
            referenceDropTime,
            referenceTpTime,
            profileKey,
            batchEvents,
            sourceChanged,
            minHeater,
            maxHeater,
            heaterStep,
        ],
    );
    const rawPlan = overrideInvalid ? null : resolvedPlan;
    const rawEvents = rawPlan?.events ?? null;
    const hasFill = fillTargetBt != null && Number.isFinite(fillTargetBt);
    const hasDischarge = dischargeTargetBt != null && Number.isFinite(dischargeTargetBt);
    // Door automation runs only on the connection it was armed on. Arming happens when the switch
    // turns on, on a new Charge wait (hopper), or on a new Charge (discharge). A replacement link
    // mid-wait or mid-roast needs the switch turned off and on. An unset epoch adopts the first one.
    const fillArmKey = hasFill ? (hopperWaitId ?? '') : null;
    const [fillArm, setFillArm] = useState({ key: fillArmKey, epoch: connectionEpoch });
    if (fillArm.key !== fillArmKey || (fillArm.epoch == null && connectionEpoch != null))
        setFillArm({ key: fillArmKey, epoch: connectionEpoch });
    const fillArmed =
        hasFill && fillArm.key === fillArmKey && connectionEpoch != null && fillArm.epoch === connectionEpoch;
    const dischargeArmKey = hasDischarge ? (sessionId ?? '') : null;
    const [dischargeArm, setDischargeArm] = useState({ key: dischargeArmKey, epoch: connectionEpoch });
    if (dischargeArm.key !== dischargeArmKey || (dischargeArm.epoch == null && connectionEpoch != null))
        setDischargeArm({ key: dischargeArmKey, epoch: connectionEpoch });
    const dischargeArmed =
        hasDischarge &&
        dischargeArm.key === dischargeArmKey &&
        connectionEpoch != null &&
        dischargeArm.epoch === connectionEpoch;

    const [prevRoasting, setPrevRoasting] = useState(roasting);
    // 안전 중지 — 조건이 하나라도 성립하는 동안 active로 남아 있으면 안 된다
    const stopCause = referenceMachineMismatch
        ? 'profileChanged'
        : replayStopCause({ sidecarConnected, pidEngaged, heaterWritable, roastFinished });

    const [active, setActive] = useState(false);
    const [restoreRequest, setRestoreRequest] = useState<boolean | null>(null);
    const [index, setIndex] = useState(0);
    /** 마지막 자동/수동 중지 사유 — 토글 재시작 전까지 UI에 지속 표시 */
    const [stopReason, setStopReason] = useState<ReplayStopReason | null>(null);
    useReplayStopDiagnostics({
        stopReason,
        sessionId: sessionId ?? null,
        elapsed,
        bt: liveBt,
        firedCount: index,
        observationQuality,
    });
    /** zero 정책의 safe-off write가 나갔다 — 기기가 따라올 때까지 재시도 대상 (#316) */
    const [safeOffIssued, setSafeOffIssued] = useState(false);
    const [safeOffEpoch, setSafeOffEpoch] = useState(connectionEpoch);
    if (safeOffIssued && safeOffEpoch !== connectionEpoch) setSafeOffIssued(false);
    /** 직전 렌더의 elapsed — 타이밍 갭 감지 기준 (#313) */
    const [prevElapsed, setPrevElapsed] = useState(elapsed);
    /**
     * 이벤트 write가 /control 응답 대기 중 — 그동안 판정을 멈춰 같은 이벤트를 두 번 쓰지
     * 않는다 (#312). 응답 세대: 배치·프로파일 경계뿐 아니라 사용자 OFF·수동/PID 중단·재시작
     * 뒤에 도착한 늦은 성공/실패는 무시한다. 옛 응답이 index·stop reason을
     * 덮거나 새 요청의 writing을 풀면 안 된다 (#368 R02).
     */
    const [writing, setWriting] = useState(false);
    const [deliveryAttempt, setDeliveryAttempt] = useState(0);
    const deliveryController = useRef<AbortController | null>(null);
    // Each door has its own generation: a heat stop or the other door must not cancel its delivery.
    const fillGenRef = useRef(0);
    const dischargeGenRef = useRef(0);
    const fillController = useRef<AbortController | null>(null);
    const dischargeController = useRef<AbortController | null>(null);
    const [fillWriting, setFillWriting] = useState(false);
    const [dischargeWriting, setDischargeWriting] = useState(false);
    const [dischargeOutcome, setDischargeOutcome] = useState<{ sessionId: string; sent: boolean } | null>(null);
    const [, setCancelTick] = useState(0);
    const dischargeDwell = useRef<DischargeDwellEvidence | null>(null);
    const fillDwell = useRef<{
        firstDevice: number;
        firstReceipt: number;
        device: number;
        receipt: number;
        judged: number;
        age: number;
    } | null>(null);
    const dischargeObservation = useRef<{ sample: DischargeObservation; monotonicMs: number } | null>(null);
    const writeGenRef = useRef(0);
    const onDischargeDeliveryRef = useRef(onDischargeDelivery);
    useLayoutEffect(() => {
        onDischargeDeliveryRef.current = onDischargeDelivery;
    }, [onDischargeDelivery]);
    const dischargeFlight = useRef<{ timeSec: number; bt: number } | null>(null);
    const closeTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    const closeAbortRef = useRef<AbortController | null>(null);
    const closeSessionRef = useRef<string | null>(null);
    const dischargeAssistRef = useRef(dischargeAssist);
    const writeDischargeCloseRef = useRef(writeDischargeClose);
    const sessionIdRef = useRef(sessionId);
    useLayoutEffect(() => {
        dischargeAssistRef.current = dischargeAssist;
        writeDischargeCloseRef.current = writeDischargeClose;
        sessionIdRef.current = sessionId;
    }, [dischargeAssist, writeDischargeClose, sessionId]);
    const clearDischargeClose = useCallback(() => {
        if (closeTimerRef.current != null) {
            clearTimeout(closeTimerRef.current);
            closeTimerRef.current = null;
        }
        closeAbortRef.current?.abort();
        closeAbortRef.current = null;
    }, []);
    const armDischargeClose = useCallback(
        (forSession: string) => {
            const assist = dischargeAssistRef.current;
            const writeClose = writeDischargeCloseRef.current;
            if (!assist.closeEnabled || writeClose == null || sessionIdRef.current !== forSession) return;
            clearDischargeClose();
            closeSessionRef.current = forSession;
            const controller = new AbortController();
            closeAbortRef.current = controller;
            closeTimerRef.current = setTimeout(() => {
                closeTimerRef.current = null;
                if (
                    controller.signal.aborted ||
                    !dischargeAssistRef.current.closeEnabled ||
                    (sessionIdRef.current != null && sessionIdRef.current !== forSession)
                ) {
                    return;
                }
                void writeClose(controller.signal).catch(() => undefined);
            }, assist.closeSec * 1000);
        },
        [clearDischargeClose],
    );
    useEffect(() => {
        if (!dischargeAssist.closeEnabled) clearDischargeClose();
    }, [dischargeAssist.closeEnabled, clearDischargeClose]);
    // An accepted discharge ends the roast, which clears sessionId. Only another batch cancels the pending close.
    useEffect(() => {
        if (sessionId != null && sessionId !== closeSessionRef.current) clearDischargeClose();
    }, [sessionId, clearDischargeClose]);
    useEffect(() => clearDischargeClose, [clearDischargeClose]);
    const settleDischarge = useCallback((accepted: boolean) => {
        const flight = dischargeFlight.current;
        if (!flight) return;
        dischargeFlight.current = null;
        onDischargeDeliveryRef.current?.({
            phase: 'settled',
            accepted,
            timeSec: flight.timeSec,
            bt: flight.bt,
        });
    }, []);
    const [safeOffNonce, setSafeOffNonce] = useState(0);
    const [pendingWrite, setPendingWrite] = useState<{
        heater: number | undefined;
        nextIndex: number;
        oldEvents: ReplayEvent[];
        id?: string;
    } | null>(null);
    const [labeledEvents, setLabeledEvents] = useState<ReplayEvent[] | null>(null);
    const [prevRawEvents, setPrevRawEvents] = useState<ReplayEvent[] | null>(null);
    const labeledEventsRef = useRef<ReplayEvent[] | null>(null);
    // #314: fallback TP는 곡선에서 관측된 상승이 아니라 BT 게이트를 열 수 없다
    const afterTurningPoint = confirmedTurningPoint != null && !confirmedTurningPoint.fallback;

    const invalidateInFlightWrite = useCallback(() => {
        writeGenRef.current += 1;
        deliveryController.current?.abort();
        // 세대만 올리면 늦은 응답은 무시되지만, sender에 남은 Replay heater는 그대로 나간다 (#368 R03).
        cancelUnsentHeater();
        setPendingWrite(null);
        setWriting(false);
    }, [cancelUnsentHeater]);

    /** 렌더 중 확정된 중단 — 단조 증가만, StrictMode 이중 호출은 fail-closed.
     * 큐 취소도 여기서: effect까지 미루면 in-flight 슬롯이 비며 Replay heater가 먼저 나간다. */
    const bumpWriteGenOnRenderStop = () => {
        writeGenRef.current += 1;
        deliveryController.current?.abort();
        cancelUnsentHeater();
        if (pendingWrite != null) setPendingWrite(null);
    };

    useEffect(
        () => () => {
            writeGenRef.current += 1;
            deliveryController.current?.abort();
            cancelUnsentHeater();
        },
        [cancelUnsentHeater],
    );
    // Switching a door off, a replaced connection, or a new batch abandons that door's pending delivery.
    useEffect(() => {
        if (fillArmed) return;
        fillGenRef.current += 1;
        fillController.current?.abort();
        fillDwell.current = null;
        setFillWriting(false);
    }, [fillArmed]);
    const abandonDischarge = useCallback(() => {
        dischargeGenRef.current += 1;
        dischargeController.current?.abort();
        dischargeDwell.current = null;
        setDischargeWriting(false);
        settleDischarge(false);
    }, [settleDischarge]);
    useEffect(() => {
        if (!dischargeArmed) abandonDischarge();
    }, [dischargeArmed, abandonDischarge]);
    // A new session re-arms in the same render, so the armed check alone never sees it.
    const dischargeSessionRef = useRef(sessionId);
    useEffect(() => {
        if (dischargeSessionRef.current === sessionId) return;
        dischargeSessionRef.current = sessionId;
        abandonDischarge();
    }, [sessionId, abandonDischarge]);
    useEffect(
        () => () => {
            fillGenRef.current += 1;
            dischargeGenRef.current += 1;
            fillController.current?.abort();
            dischargeController.current?.abort();
            settleDischarge(false);
        },
        [settleDischarge],
    );

    const [previousConnectionEpoch, setPreviousConnectionEpoch] = useState(connectionEpoch);
    if (connectionEpoch !== previousConnectionEpoch) {
        setPreviousConnectionEpoch(connectionEpoch);
        // A new connection invalidates old deliveries; reconnecting holds Replay without switching it off.
        // eslint-disable-next-line react-hooks/refs -- connection replacement invalidates the pending owner immediately
        bumpWriteGenOnRenderStop();
        if (writing) setWriting(false);
    }

    const [previousSessionId, setPreviousSessionId] = useState(sessionId);
    if (sessionId !== previousSessionId) {
        setPreviousSessionId(sessionId);
        // eslint-disable-next-line react-hooks/refs -- invalidate the previous live batch before effects run
        bumpWriteGenOnRenderStop();
        if (writing) setWriting(false);
        setIndex(0);
    }

    // Hold cancels queued Replay writes too; an already-sent response cannot consume the held event.
    if (active && writing && (observationQuality !== 'valid' || reconnecting)) {
        // eslint-disable-next-line react-hooks/refs -- monotonic invalidation; extra StrictMode bump is fail-closed
        bumpWriteGenOnRenderStop();
        setWriting(false);
    }

    // PID 등은 렌더에서 stopCause가 먼저 보인다. effect가 세대를 올리기 전에 도착한
    // 응답이 index·사유를 덮지 않게 이 커밋에서 무효화한다.
    const stoppingForCause = active && stopCause != null;
    if (stoppingForCause) {
        // eslint-disable-next-line react-hooks/refs -- monotonic invalidation; extra StrictMode bump is fail-closed
        bumpWriteGenOnRenderStop();
        if (writing) setWriting(false);
        setActive(false);
        setStopReason(stopCause);
        if (roastFinished && dropBehavior === 'zero') {
            setSafeOffNonce((n) => n + 1);
            setSafeOffEpoch(connectionEpoch);
        }
    }

    // 레퍼런스/프로파일 오버라이드가 바뀌면 진행 중인 재생은 무효.
    // 배치 편집은 ACK된 행만 소비로 보고, 행 id로 이어간다(가변 t/heater가 식별자가 아님).
    if (sourceChanged) {
        setIndex(0);
        setWriting(false);
        const nextLabeled = rawEvents ? carryReplayEventIds(rawEvents, null) : null;
        setLabeledEvents(nextLabeled);
        setPrevRawEvents(rawEvents);
        // eslint-disable-next-line react-hooks/refs -- monotonic invalidation; extra StrictMode bump is fail-closed
        bumpWriteGenOnRenderStop();
        if (active) {
            setActive(false);
            setStopReason('profileChanged');
        }
    } else if (rawEvents !== prevRawEvents) {
        const nextLabeled = rawEvents ? carryReplayEventIds(rawEvents, labeledEvents) : null;
        const acked = index;
        const inFlight = nextLabeled?.[index];
        const sameInFlightRow = inFlight != null && (pendingWrite?.id == null || inFlight.id === pendingWrite.id);
        // Catch-up writes the last eligible heater; that is not events[index].heater.
        const catchup = pendingWrite != null && pendingWrite.nextIndex > acked + 1;
        const stillWriting =
            writing && pendingWrite != null && sameInFlightRow && (catchup || inFlight.heater === pendingWrite.heater);
        if (writing && !stillWriting) {
            // eslint-disable-next-line react-hooks/refs -- monotonic invalidation; extra StrictMode bump is fail-closed
            bumpWriteGenOnRenderStop();
            setWriting(false);
        }
        if (labeledEvents && nextLabeled) {
            setIndex(remapReplayIndex(labeledEvents, acked, nextLabeled));
        } else {
            const len = nextLabeled?.length ?? 0;
            if (index > len) setIndex(len);
        }
        setLabeledEvents(nextLabeled);
        setPrevRawEvents(rawEvents);
    }
    const plan = useMemo(
        () => (rawPlan && labeledEvents ? { events: labeledEvents, tpTime: rawPlan.tpTime } : rawPlan),
        [rawPlan, labeledEvents],
    );
    // 배치 경계(roasting 양쪽 에지)에서 인덱스를 되돌린다 — 남은 인덱스는 이전 배치
    // 것이라, 상승 에지만 리셋하면 차지 전(standby/preheat)에 토글을 켰을 때 stale
    // 인덱스가 "모든 이벤트 재생 완료"로 새어나온다. 이전 배치의 중지 사유도 함께
    // 지운다 — 새 배치 패널에 지난 'pid'/'manual' 안내가 남으면 안 된다.
    // reconnect 중에는 phase가 유지되므로(#233) 순간 끊김으로는 오리셋되지 않는다.
    if (roasting !== prevRoasting) {
        setPrevRoasting(roasting);
        setIndex(0);
        setStopReason(null);
        // lookback 자동 차지는 origin을 과거로 잡아 elapsed가 0보다 크게 시작한다 —
        // 이전 배치 기준으로 재면 차지 직후 오중지된다.
        setPrevElapsed(elapsed);
        setWriting(false);
        // eslint-disable-next-line react-hooks/refs -- monotonic invalidation; extra StrictMode bump is fail-closed
        bumpWriteGenOnRenderStop();
        // 이번 배치 편집본은 배치가 끝나면 버린다. Charge(false→true)에서는 유지.
        if (prevRoasting && !roasting) setBatchEvents(null);
        const arm =
            !prevRoasting &&
            roasting &&
            (armOnCharge || armAfterWaitPid) &&
            !roastFinished &&
            rawPlan != null &&
            !referenceMachineMismatch;
        if (arm) setActive(true);
    }

    useEffect(() => {
        labeledEventsRef.current = labeledEvents;
    }, [labeledEvents]);

    // 타이밍 갭 판정 (#313) — 렌더 중인 이유는 profileChanged와 같다: 복귀 커밋에서
    // 아래 판정 effect가 stale active로 밀린 이벤트를 한 번 더 쓰는 것을 막는다.
    // 복귀 후 catch-up write는 하지 않는다 — 그동안의 실기 상태를 모른다.
    if (!sameNumber(elapsed, prevElapsed)) {
        setPrevElapsed(elapsed);
        if (active && roasting && stopCause == null && elapsed - prevElapsed > SAMPLE_GAP_LIMIT_S) {
            // eslint-disable-next-line react-hooks/refs -- monotonic invalidation; extra StrictMode bump is fail-closed
            bumpWriteGenOnRenderStop();
            setWriting(false);
            setActive(false);
            setStopReason('timingGap');
        }
    }

    const stop = useCallback(
        (reason: ReplayStopReason = 'manual') => {
            // A confirmation opened before Drop must not cancel the existing safe-off retry.
            if (reason === 'profileChanged' && !active) return;
            // 수동 개입은 active 여부와 무관하게 safe-off 재시도를 취소한다 —
            // 배출 후 사람이 만진 화력을 재시도가 덮으면 안 된다 (#316)
            setSafeOffIssued(false);
            invalidateInFlightWrite();
            if (!active) return;
            setActive(false);
            setStopReason(reason);
        },
        [active, invalidateInFlightWrite],
    );

    /** A manual hopper command ends automatic opening for this wait. Heat changes do not. */
    const cancelHopperWait = useCallback(() => {
        if (!hopperWaitId) return;
        cancelledHopperWaits.add(hopperWaitId);
        fillGenRef.current += 1;
        fillController.current?.abort();
        fillDwell.current = null;
        setFillWriting(false);
        setCancelTick((n) => n + 1);
    }, [hopperWaitId]);

    useEffect(() => {
        if (safeOffNonce === 0 || safeOffEpoch !== connectionEpoch) return;
        // 재생이 화력을 잡은 채 배출됐다 — zero 정책이면 즉시 끈다 (#316, PID off와
        // 동일 타이밍). stopCause 라벨이 아니라 roastFinished를 보는 이유: "끊김+배출"
        // 커밋에서는 우선순위가 'disconnected'로 밀리는데, 그때도 write는 시도해야
        // 실패가 토스트/Sentry로 관측된다. hold면 아무것도 안 쓴다 — 설정으로 선택된
        // 잔류라 PID hold와 같은 등급의 문서화된 동작이다.
        void writeHeater(0, 'safety');
        setSafeOffIssued(true);
    }, [safeOffNonce, safeOffEpoch, connectionEpoch, writeHeater]);

    // safe-off 재시도 — zero write가 나갔는데 기기가 안 따라오면 다시 쓴다 (#269의
    // PID safe-off와 같은 등급: 아무도 안 보는 로스터에 불이 남는 쪽이 최악이다).
    // 재시도 간격은 Drop-zero 전용 피드백 카운터가 만든다 —
    // 매 write가 미반영 카운트를 되돌리므로 tight loop이 될 수 없다.
    useEffect(() => {
        if (!safeOffIssued || !safeOffUnacknowledged || !sidecarConnected) return;
        void writeHeater(0, 'safety');
    }, [safeOffIssued, safeOffUnacknowledged, sidecarConnected, writeHeater]);

    // Drop 언토글 = 배출 취소. safe-off 재시도가 살아 있으면 재개된 재생을 0으로 덮는다.
    // End 확정 후에는 roastFinished가 true로 고정이라 하강 에지를 만들지 않는다 —
    // 미반영 기기의 재시도를 End가 죽이지 않는다. 새 배치(roastFinished→false)도 여기서 흡수.
    useEffect(() => {
        if (!roastFinished) setSafeOffIssued(false);
    }, [roastFinished]);

    const setEnabled = useCallback(
        (enabled: boolean) => {
            setStopReason(null);
            setActive(enabled && plan != null && !referenceMachineMismatch);
            if (!enabled) return;
            // 시작·재개 모두 현재 조건의 마지막 화력으로 동기화한다.
            setIndex(0);
        },
        [plan, referenceMachineMismatch],
    );

    const toggle = useCallback(() => {
        if (!active && (plan == null || referenceMachineMismatch || stopCause != null)) return;
        invalidateInFlightWrite();
        setEnabled(!active);
    }, [active, plan, referenceMachineMismatch, stopCause, setEnabled, invalidateInFlightWrite]);

    const restore = useCallback(
        (enabled: boolean) => {
            invalidateInFlightWrite();
            setRestoreRequest(enabled);
        },
        [invalidateInFlightWrite],
    );

    // Drop 취소의 스토어 변경이 반영된 뒤 복원해 이전 finished 입력에 다시 중지되지 않는다.
    if (restoreRequest != null && !roastFinished) {
        setEnabled(restoreRequest);
        setRestoreRequest(null);
    }

    // 현재 generation의 유효 관측이 있을 때만 일반 TIME/BT write. production의 null/unknown
    // (observation 미수신·generation 초기화)은 hold다 — 표시용 last-good BT로 발화하지 않는다.
    // last-valid 나이가 한도를 넘어도 On·index는 유지한다. DROP zero는 stopCause 경로라 이 게이트 밖이다.
    const lastValidAgeHold =
        lastValidReceivedAtMs !== undefined &&
        nowMs != null &&
        (lastValidReceivedAtMs === null || nowMs - lastValidReceivedAtMs > PROPOSED_OBSERVATION_STALE_LIMIT_MS);
    const observationHold = active && (observationQuality !== 'valid' || lastValidAgeHold);

    // Render-phase and idempotent. Only the current session is kept.
    if (roasting && sessionId) {
        let clock = dischargeDeviceStarts.get(sessionId);
        if (!clock) {
            clock = { before: lastValidDeviceTimestamp ?? null, start: null };
            dischargeDeviceStarts.clear();
            dischargeDeviceStarts.set(sessionId, clock);
        }
        if (
            clock.start == null &&
            !reconnecting &&
            observationQuality === 'valid' &&
            !lastValidAgeHold &&
            lastValidDeviceTimestamp != null &&
            Number.isFinite(lastValidDeviceTimestamp) &&
            (clock.before == null || lastValidDeviceTimestamp > clock.before)
        )
            clock.start = lastValidDeviceTimestamp;
    }
    const dischargeDeviceStart = sessionId ? dischargeDeviceStarts.get(sessionId)?.start : undefined;
    const dischargeFloorPassed =
        elapsed >= DISCHARGE_FLOOR_SEC &&
        dischargeDeviceStart != null &&
        lastValidDeviceTimestamp != null &&
        lastValidDeviceTimestamp - dischargeDeviceStart >= DISCHARGE_FLOOR_SEC;

    // The automatic hopper opens only once BT has fallen below the row and risen back, never on the
    // Drop-time BT. Tracked with Replay off too, so arming late still finds the fall. Render-phase
    // and idempotent. Any Charge ends every wait: Drop undo returns to the same wait id.
    // No wait id means no wait: Drop undo under a wait PID hides the roasting render from this hook.
    if (roasting || !hopperWaitId) hopperWaits.clear();
    else if (hopperWaitId && nowMs != null && Number.isFinite(nowMs)) {
        const known = hopperWaits.get(hopperWaitId);
        // Another connection's readings are not this wait's evidence: the wait starts over on it.
        const wait: HopperWait =
            known && (known.epoch == null || connectionEpoch == null || known.epoch === connectionEpoch)
                ? known
                : {
                      sinceMs: nowMs,
                      sinceDevice: null,
                      seen: newTurnaround(),
                      lastReceivedAtMs: Number.NEGATIVE_INFINITY,
                      epoch: connectionEpoch,
                  };
        wait.epoch ??= connectionEpoch;
        const current =
            !reconnecting &&
            observationQuality === 'valid' &&
            liveBt != null &&
            liveBt >= 0 &&
            liveBt <= 400 &&
            lastValidReceivedAtMs != null &&
            nowMs >= lastValidReceivedAtMs &&
            nowMs - lastValidReceivedAtMs <= PROPOSED_OBSERVATION_STALE_LIMIT_MS;
        // A reading cached from before the wait would start the read clock early.
        if (
            current &&
            wait.sinceDevice == null &&
            lastValidDeviceTimestamp != null &&
            Number.isFinite(lastValidDeviceTimestamp) &&
            lastValidReceivedAtMs >= wait.sinceMs
        )
            wait.sinceDevice = lastValidDeviceTimestamp;
        if (
            current &&
            // Each reading counts once, and only one received after the first minute: a probe blip
            // at Drop, or a late render of an early reading, is never the fall.
            lastValidReceivedAtMs > wait.lastReceivedAtMs &&
            hopperFloorPassed(wait, lastValidReceivedAtMs, lastValidDeviceTimestamp)
        ) {
            wait.seen = noteTurnaround(wait.seen, liveBt);
            wait.lastReceivedAtMs = lastValidReceivedAtMs;
        }
        hopperWaits.set(hopperWaitId, wait);
    }
    const hopperWait = hopperWaitId ? hopperWaits.get(hopperWaitId) : undefined;

    const fillEligible =
        fillArmed &&
        fillTargetBt != null &&
        !roasting &&
        hopperOpenAllowed &&
        !!hopperWaitId &&
        !cancelledHopperWaits.has(hopperWaitId) &&
        dischargeOpenSupported &&
        !!writeFillOpen &&
        !reconnecting &&
        observationQuality === 'valid' &&
        liveBt != null &&
        Number.isFinite(liveBt) &&
        liveBt >= fillTargetBt &&
        // Risen off the bottom, not merely wobbling across the target.
        liveBt >= (hopperWait?.seen.min ?? Number.POSITIVE_INFINITY) + TURNAROUND_RISE_C &&
        liveBt >= 0 &&
        liveBt <= 400 &&
        pollIntervalMs != null &&
        Number.isFinite(pollIntervalMs) &&
        pollIntervalMs > 0 &&
        pollIntervalMs <= 1000 &&
        lastValidDeviceTimestamp != null &&
        Number.isFinite(lastValidDeviceTimestamp) &&
        lastValidReceivedAtMs != null &&
        Number.isFinite(lastValidReceivedAtMs) &&
        nowMs != null &&
        Number.isFinite(nowMs) &&
        nowMs >= lastValidReceivedAtMs &&
        nowMs - lastValidReceivedAtMs <= pollIntervalMs * 1.5 &&
        !!hopperWait &&
        hopperWait.seen.min < fillTargetBt &&
        hopperFloorPassed(hopperWait, nowMs, lastValidDeviceTimestamp);
    const fillEligibility = useRef(false);
    useLayoutEffect(() => {
        fillEligibility.current = fillEligible;
        if (!fillEligible) fillDwell.current = null;
    }, [fillEligible]);
    useEffect(() => {
        if (!fillEligible || !hopperWaitId) {
            fillDwell.current = null;
            return;
        }
        const gap = pollIntervalMs * 1.5;
        const dwell = fillDwell.current;
        const step = dwellStep(dwell, lastValidDeviceTimestamp, lastValidReceivedAtMs, gap);
        if (step === 'same') return;
        if (step === 'reset') {
            fillDwell.current = null;
            return;
        }
        if (step === 'start' || !dwell) {
            fillDwell.current = {
                firstDevice: lastValidDeviceTimestamp,
                firstReceipt: nowMs,
                device: lastValidDeviceTimestamp,
                receipt: lastValidReceivedAtMs,
                judged: performance.now(),
                age: nowMs - lastValidReceivedAtMs,
            };
            return;
        }
        dwell.device = lastValidDeviceTimestamp;
        dwell.receipt = lastValidReceivedAtMs;
        dwell.judged = performance.now();
        dwell.age = nowMs - lastValidReceivedAtMs;
        if (
            !dwellHeld(dwell.firstDevice, dwell.firstReceipt, dwell.device, dwell.receipt) ||
            fillWriting ||
            hopperAttempted(hopperWaitId)
        )
            return;
        consumeHopperAttempt(hopperWaitId);
        const gen = ++fillGenRef.current;
        const controller = new AbortController();
        fillController.current = controller;
        setFillWriting(true);
        const waitId = hopperWaitId;
        const evidence = dwell;
        void writeFillOpen(
            controller.signal,
            () =>
                gen === fillGenRef.current &&
                !controller.signal.aborted &&
                fillEligibility.current &&
                fillDwell.current === evidence &&
                evidence.age + performance.now() - evidence.judged <= gap,
        ).then(
            (response) => {
                if (gen !== fillGenRef.current) return;
                setFillWriting(false);
                if (response?.wrote !== 1) {
                    failedHopperWaits.add(waitId);
                    setCancelTick((n) => n + 1);
                }
            },
            () => {
                if (gen !== fillGenRef.current) return;
                setFillWriting(false);
                failedHopperWaits.add(waitId);
                setCancelTick((n) => n + 1);
            },
        );
    }, [
        fillEligible,
        hopperWaitId,
        writeFillOpen,
        pollIntervalMs,
        lastValidDeviceTimestamp,
        lastValidReceivedAtMs,
        nowMs,
        fillWriting,
    ]);

    // Stirrer and cooler lead. Same gates as an ordinary BT write: before TP the BT falls
    // through the discharge threshold, and a held observation is not a reading.
    const dropBt = dischargeTargetBt;
    const preDropSession = useRef<string | null>(null);
    const preDropConfirm = useRef<{ deviceTimestamp: number; count: number } | null>(null);
    useEffect(() => {
        if (
            !dischargeAssist.enabled ||
            !dischargeArmed ||
            pidEngaged ||
            !sidecarConnected ||
            roastFinished ||
            !roasting ||
            reconnecting ||
            observationQuality !== 'valid' ||
            lastValidAgeHold ||
            !afterTurningPoint ||
            !dischargeFloorPassed ||
            !sessionId ||
            !dischargeOpenSupported ||
            !writePreDropOutputs ||
            dropBt == null ||
            liveBt == null ||
            lastValidDeviceTimestamp == null ||
            !Number.isFinite(lastValidDeviceTimestamp) ||
            !preDropLeadDue(dropBt, liveBt, dischargeAssist.leadC)
        ) {
            preDropConfirm.current = null;
            return;
        }
        // A render cannot count twice; only a newer sidecar read is another observation.
        const seen = preDropConfirm.current;
        if (seen?.deviceTimestamp === lastValidDeviceTimestamp) return;
        const count = seen && lastValidDeviceTimestamp > seen.deviceTimestamp ? seen.count + 1 : 1;
        preDropConfirm.current = { deviceTimestamp: lastValidDeviceTimestamp, count };
        if (count < PRE_DROP_CONFIRM_SAMPLES) return;
        if (preDropSession.current === sessionId || dischargeAttemptedSessions.has(sessionId)) return;
        preDropSession.current = sessionId;
        const controller = new AbortController();
        void writePreDropOutputs(controller.signal);
    }, [
        dischargeAssist.enabled,
        dischargeAssist.leadC,
        dischargeArmed,
        pidEngaged,
        sidecarConnected,
        roastFinished,
        roasting,
        reconnecting,
        observationQuality,
        lastValidAgeHold,
        afterTurningPoint,
        dischargeFloorPassed,
        sessionId,
        dischargeOpenSupported,
        writePreDropOutputs,
        dropBt,
        liveBt,
        lastValidDeviceTimestamp,
    ]);

    // biome-ignore lint/correctness/useExhaustiveDependencies: each ownership boundary must restart physical confirmation
    useEffect(() => {
        dischargeDwell.current = null;
    }, [
        dischargeTargetBt,
        dischargeArmed,
        afterTurningPoint,
        roasting,
        reconnecting,
        pidEngaged,
        roastFinished,
        sessionId,
        auditOwnerId,
        auditActorId,
        connectionEpoch,
        pollIntervalMs,
    ]);

    // 매 온도 샘플 판정. elapsed도 deps에 있어 BT가 정체해도 시간 트리거는 진행한다.
    // stopCause 가드: PID·연결 상태는 새 liveBt와 같은 커밋에 바뀔 수 있다 —
    // 위 중지 effect의 setActive(false)는 다음 렌더에나 반영되므로, 같은 커밋의 이
    // effect가 stale active로 한 번 더 쓰는 것을 여기서 막아야 한다.
    // reconnecting 가드: 링크 복구 대기 중에도 sidecarConnected는 true로 유지되고(세션 보존)
    // elapsed는 호스트 시계라 계속 흘러, 시간축 이벤트가 409로 실패하면서 인덱스만 소비된다.
    // 여기서 멈추면 복구 후 judgeReplay가 밀린 이벤트를 한 번에 따라잡는다.
    // observationHold 가드: 품질이 이벤트 threshold와 같은 커밋에 무효로 바뀌거나,
    // 무효인 채 elapsed만 흘러도 낡은 last-good으로 쓰지 않는다. 정상 복귀 후 이
    // effect가 다시 돌면 기존 Level/순서/catch-up이 최신 정상 샘플로 재평가한다.
    useEffect(() => {
        let dischargeConfirmed = false;
        const targetBt = dischargeTargetBt;
        // A render or elapsed tick cannot extend the physical hold; both clocks must advance on a new valid read.
        const maxObservationGapMs = pollIntervalMs != null ? pollIntervalMs * 1.5 : 0;
        if (
            !dischargeArmed ||
            targetBt == null ||
            pidEngaged ||
            !sidecarConnected ||
            roastFinished ||
            !roasting ||
            reconnecting ||
            !afterTurningPoint ||
            !dischargeFloorPassed ||
            !dischargeOpenSupported ||
            !writeDischargeOpen ||
            !sessionId ||
            !auditOwnerId ||
            !auditActorId ||
            connectionEpoch == null ||
            liveBt == null ||
            !Number.isFinite(liveBt) ||
            liveBt < targetBt ||
            liveBt < 0 ||
            liveBt > 400 ||
            observationQuality !== 'valid' ||
            pollIntervalMs == null ||
            !Number.isFinite(pollIntervalMs) ||
            pollIntervalMs <= 0 ||
            pollIntervalMs > 1_000 ||
            lastValidReceivedAtMs == null ||
            !Number.isFinite(lastValidReceivedAtMs) ||
            lastValidDeviceTimestamp == null ||
            !Number.isFinite(lastValidDeviceTimestamp) ||
            nowMs == null ||
            !Number.isFinite(nowMs) ||
            nowMs < lastValidReceivedAtMs ||
            nowMs - lastValidReceivedAtMs > maxObservationGapMs
        ) {
            dischargeDwell.current = null;
            dischargeObservation.current = null;
        } else {
            const observation: DischargeObservation = {
                rawBt: liveBt,
                elapsed,
                deviceTimestamp: lastValidDeviceTimestamp,
                receivedAtMs: lastValidReceivedAtMs,
                judgedAtMs: nowMs,
                ageMs: nowMs - lastValidReceivedAtMs,
                quality: 'valid',
            };
            dischargeObservation.current = { sample: observation, monotonicMs: performance.now() };
            const dwell = dischargeDwell.current;
            const step = dwellStep(
                dwell && { device: dwell.lastDeviceTimestamp, receipt: dwell.lastReceivedAtMs },
                lastValidDeviceTimestamp,
                lastValidReceivedAtMs,
                maxObservationGapMs,
            );
            if (step !== 'same') {
                if (step === 'reset') {
                    dischargeDwell.current = null;
                    dischargeObservation.current = null;
                } else if (step === 'start' || !dwell) {
                    dischargeDwell.current = {
                        firstDeviceTimestamp: lastValidDeviceTimestamp,
                        lastDeviceTimestamp: lastValidDeviceTimestamp,
                        // A cached valid read cannot backdate confirmation across rearming or a plan/TP reset.
                        firstReceivedAtMs: nowMs,
                        lastReceivedAtMs: lastValidReceivedAtMs,
                        count: 1,
                        minRawBt: liveBt,
                        maxRawBt: liveBt,
                        maxDeviceGapMs: 0,
                        maxReceiptGapMs: 0,
                        samples: [observation],
                    };
                } else {
                    dwell.maxDeviceGapMs = Math.max(
                        dwell.maxDeviceGapMs,
                        (lastValidDeviceTimestamp - dwell.lastDeviceTimestamp) * 1_000,
                    );
                    dwell.maxReceiptGapMs = Math.max(
                        dwell.maxReceiptGapMs,
                        lastValidReceivedAtMs - dwell.lastReceivedAtMs,
                    );
                    dwell.lastDeviceTimestamp = lastValidDeviceTimestamp;
                    dwell.lastReceivedAtMs = lastValidReceivedAtMs;
                    dwell.count += 1;
                    dwell.minRawBt = Math.min(dwell.minRawBt, liveBt);
                    dwell.maxRawBt = Math.max(dwell.maxRawBt, liveBt);
                    dwell.samples.push(observation);
                    if (dwell.samples.length > 64) dwell.samples.splice(1, 1);
                    dischargeConfirmed = dwellHeld(
                        dwell.firstDeviceTimestamp,
                        dwell.firstReceivedAtMs,
                        lastValidDeviceTimestamp,
                        lastValidReceivedAtMs,
                    );
                }
            }
        }
        if (
            dischargeConfirmed &&
            !dischargeWriting &&
            !dischargeAttemptedSessions.has(sessionId ?? '') &&
            targetBt != null &&
            liveBt != null &&
            sessionId &&
            auditOwnerId &&
            auditActorId &&
            connectionEpoch != null &&
            writeDischargeOpen
        ) {
            const dwell = dischargeDwell.current;
            const observation = dischargeObservation.current;
            if (!dwell || !observation || pollIntervalMs == null) return;
            const commandId = crypto.randomUUID();
            const intent: ReplayDischargeAudit = {
                kind: 'intent',
                schemaVersion: 2,
                ownerId: auditOwnerId,
                actorId: auditActorId,
                commandId,
                recordedAtMs: Date.now(),
                appVersion: __APP_VERSION__,
                sessionId,
                connectionEpoch,
                roaster,
                temperatureUnit: 'celsius',
                afterTurningPoint: true,
                // The door card has no plan row; the audit schema keeps the fields.
                stepIndex: 0,
                requested: { action: 'discharge_open', command: 5, targetBt, t: 0, trigger: 'bt' },
                plan: null,
                policy: { requiredDwellMs: 1000, pollIntervalMs, maxObservationGapMs },
                observation: observation.sample,
                dwell,
                physicalDoorState: 'unknown',
            };
            // Delivery can be ambiguous. Consume this one attempt before sending.
            dischargeAttemptedSessions.add(sessionId);
            dischargeGenRef.current += 1;
            const gen = dischargeGenRef.current;
            const controller = new AbortController();
            dischargeController.current = controller;
            const issued = { timeSec: elapsed, bt: liveBt };
            dischargeFlight.current = issued;
            onDischargeDeliveryRef.current?.({ phase: 'started', ...issued });
            setDischargeWriting(true);
            void (async () => {
                try {
                    await appendReplayDischargeAudit(intent);
                } catch (error) {
                    reportReplayDischargeAuditFailure(error);
                    if (gen === dischargeGenRef.current) {
                        setDischargeWriting(false);
                        setDischargeOutcome({ sessionId, sent: false });
                        settleDischarge(false);
                    }
                    return;
                }
                let outcome: Extract<ReplayDischargeAudit, { kind: 'result' }>['outcome'] = 'cancelled_before_dispatch';
                let dispatchedAtMs: number | null = null;
                let dispatchObservation: DischargeObservation | null = null;
                let response: DoorProbeResult | null = null;
                let error: Extract<ReplayDischargeAudit, { kind: 'result' }>['error'] = null;
                const latest = dischargeObservation.current;
                const currentDwell = dischargeDwell.current;
                // Disk IO can stall while React receives new observations, or while the entire UI is paused.
                const ageMs = latest
                    ? latest.sample.ageMs + performance.now() - latest.monotonicMs
                    : Number.POSITIVE_INFINITY;
                if (
                    gen === dischargeGenRef.current &&
                    !controller.signal.aborted &&
                    latest &&
                    currentDwell === dwell &&
                    currentDwell.lastDeviceTimestamp - currentDwell.firstDeviceTimestamp >= 1 &&
                    currentDwell.lastReceivedAtMs - currentDwell.firstReceivedAtMs >= 1_000 &&
                    ageMs <= maxObservationGapMs
                ) {
                    dispatchObservation = {
                        ...latest.sample,
                        judgedAtMs: latest.sample.receivedAtMs + ageMs,
                        ageMs,
                    };
                    dispatchedAtMs = Date.now();
                    try {
                        response = await writeDischargeOpen(controller.signal);
                        outcome =
                            response == null ? 'cancelled_before_dispatch' : response.wrote === 5 ? 'sent' : 'failed';
                        if (response == null) dispatchedAtMs = null;
                    } catch (cause) {
                        // A lost/aborted response cannot establish whether the sidecar sent the command.
                        outcome = 'unconfirmed';
                        error = isSidecarHttpError(cause)
                            ? { kind: 'sidecar', status: cause.status }
                            : {
                                  kind:
                                      (cause instanceof Error || cause instanceof DOMException) &&
                                      cause.name === 'AbortError'
                                          ? 'abort'
                                          : (cause instanceof Error || cause instanceof DOMException) &&
                                              cause.name === 'TimeoutError'
                                            ? 'timeout'
                                            : 'unknown',
                              };
                    }
                }
                if (outcome === 'sent' && sessionId) armDischargeClose(sessionId);
                try {
                    await appendReplayDischargeAudit({
                        kind: 'result',
                        schemaVersion: 2,
                        ownerId: intent.ownerId,
                        actorId: intent.actorId,
                        sessionId: intent.sessionId,
                        commandId,
                        recordedAtMs: Date.now(),
                        outcome,
                        dispatchedAtMs,
                        dispatchObservation,
                        response,
                        error,
                        aborted: controller.signal.aborted,
                        physicalDoorState: 'unknown',
                    });
                } catch (error) {
                    reportReplayDischargeAuditFailure(error);
                } finally {
                    if (gen === dischargeGenRef.current) {
                        setDischargeWriting(false);
                        setDischargeOutcome({ sessionId, sent: outcome === 'sent' });
                        // Accepted delivery ends the roast at the issuing sample. Failure, timeout, and abort do not.
                        settleDischarge(outcome === 'sent');
                    }
                }
            })();
            return;
        }
        // Heat steps wait while a discharge is on the wire.
        if (dischargeWriting) return;
        if (!active || stopCause != null || !roasting || reconnecting || pidEngaged || liveBt == null || plan == null)
            return;
        if (observationQuality !== 'valid' || lastValidAgeHold) return;
        if (writing) return;
        const result = judgeReplay(plan, index, { bt: liveBt, elapsed, afterTurningPoint });
        if (result.nextIndex === index || result.heater == null) return;
        // Keep this step pending through bounded retries; later eligible steps cannot replace it.
        const heater = result.heater;
        writeGenRef.current += 1;
        const gen = writeGenRef.current;
        const pending = {
            heater,
            nextIndex: result.nextIndex,
            oldEvents: plan.events,
            id: plan.events[index]?.id,
        };
        setPendingWrite(pending);
        setWriting(true);
        const controller = new AbortController();
        deliveryController.current = controller;
        void deliverHeaterCommand({
            target: heater,
            write: writeHeater,
            retry: retryHeater,
            signal: controller.signal,
            onAttempt: setDeliveryAttempt,
            sessionId,
            connectionEpoch,
        }).then((confirmed) => {
            if (gen !== writeGenRef.current) return;
            setPendingWrite(null);
            setWriting(false);
            if (confirmed) {
                const current = labeledEventsRef.current;
                setIndex(current ? remapReplayIndex(pending.oldEvents, pending.nextIndex, current) : result.nextIndex);
                return;
            }
            setActive(false);
            setStopReason('writeFailed');
        });
    }, [
        active,
        stopCause,
        roasting,
        reconnecting,
        pidEngaged,
        liveBt,
        elapsed,
        dischargeFloorPassed,
        afterTurningPoint,
        plan,
        index,
        writing,
        observationQuality,
        lastValidAgeHold,
        lastValidReceivedAtMs,
        lastValidDeviceTimestamp,
        pollIntervalMs,
        nowMs,
        writeHeater,
        retryHeater,
        sessionId,
        auditOwnerId,
        auditActorId,
        connectionEpoch,
        dischargeOpenSupported,
        writeDischargeOpen,
        roaster,
        settleDischarge,
        armDischargeClose,
        dischargeTargetBt,
        dischargeArmed,
        dischargeWriting,
        sidecarConnected,
        roastFinished,
    ]);

    const doorReplaced = (epoch: number | undefined) =>
        epoch != null && connectionEpoch != null && epoch !== connectionEpoch;
    const fillStatus: FillAutoStatus | null =
        !hasFill || roasting || !hopperWaitId || fillTargetBt == null
            ? null
            : cancelledHopperWaits.has(hopperWaitId)
              ? 'cancelled'
              : failedHopperWaits.has(hopperWaitId)
                ? 'failed'
                : hopperAttempted(hopperWaitId)
                  ? 'sent'
                  : doorReplaced(fillArm.epoch)
                    ? 'reconnected'
                    : !hopperOpenAllowed || !dischargeOpenSupported || !writeFillOpen
                      ? 'notReady'
                      : !hopperWait || !(hopperWait.seen.min < fillTargetBt)
                        ? 'fall'
                        : nowMs == null || !hopperFloorPassed(hopperWait, nowMs, lastValidDeviceTimestamp)
                          ? 'floor'
                          : 'ready';
    const dischargeStatus: DischargeAutoStatus | null =
        !hasDischarge || !roasting || !sessionId
            ? null
            : dischargeAttemptedSessions.has(sessionId)
              ? dischargeOutcome?.sessionId === sessionId && dischargeOutcome.sent
                  ? 'sent'
                  : dischargeWriting
                    ? 'ready'
                    : 'failed'
              : doorReplaced(dischargeArm.epoch)
                ? 'reconnected'
                : !dischargeOpenSupported || !writeDischargeOpen || !auditOwnerId || !auditActorId
                  ? 'unavailable'
                  : pidEngaged
                    ? 'pid'
                    : !afterTurningPoint
                      ? 'tp'
                      : !dischargeFloorPassed
                        ? 'floor'
                        : 'ready';

    const nextEvent: ReplayEvent | null = active && plan ? (plan.events[index] ?? null) : null;
    const nextEventTrigger = nextEvent && plan ? eventTrigger(nextEvent, plan.tpTime) : null;

    const applyBatchEvents = useCallback((events: ReplayEvent[] | null) => {
        setBatchEvents(events && events.length > 0 ? events : null);
    }, []);

    return {
        plan,
        source: planSource,
        applyBatchEvents,
        overrideInvalid,
        /** 레퍼런스에 Heat set 지시가 있고(합성/PID 기록 아님) 같은 기기이며 쓰기 가능한가 */
        available: plan != null && !referenceMachineMismatch && heaterWritable && sidecarConnected,
        /** 타겟 곡선 로딩 중 — 이전 계획/기록 없음 문구를 쓰지 않는다 */
        referenceLoading: referencePoints == null,
        /** 선택한 기준에 재생할 자체 화력 계획이 없다. */
        missingHeatSet: referencePoints != null && resolvedPlan == null && !overrideInvalid,
        /** 다른 기종 기록 — UI 힌트 분리용 */
        machineMismatch: referenceMachineMismatch,
        /** 지금 켤 수 없는 상태(PID 점유 등) — 토글이 침묵 무시되므로 UI는 disabled로 보여야 한다 */
        blocked: stopCause != null,
        active,
        deliveryAttempt: writing ? deliveryAttempt : 0,
        /** ACK된 이벤트 수. 실행 중 편집에서 이미 보낸 행을 잠글 때 쓴다 */
        firedCount: index,
        /** 마지막 중지 사유 — 재시작·직접 끄기 전까지 유지. UI 안내용 */
        stopReason,
        /** 다음에 발화할 이벤트 — UI 미리보기용. 다 소진했으면 null */
        nextEvent,
        /** 무효 관측으로 일반 이벤트만 보류 중 — 중지 아님. 패널이 정상 재생처럼 보이면 안 된다 */
        observationHold,
        /** nextEvent의 실제 발화축 — judgeReplay와 같은 eventTrigger. Off/소진이면 null */
        nextEventTrigger,
        /** 기준 TP 시각 — 명시적 기준이 없는 행의 TIME/BT 분류에 사용 */
        tpTime: plan?.tpTime ?? null,
        /** 실기 TP 사실 — 패널이 대기/폴백/실감지를 파생한다 */
        confirmedTurningPoint,
        toggle,
        restore,
        /** 수동 개입 시 부모가 부른다 — 슬라이더 onChange에서, Replay 자신의 쓰기 경로에서는 부르지 않는다 */
        stop,
        fillStatus,
        dischargeStatus,
        cancelHopperWait,
    };
};
