import { carryReplayEventIds, remapReplayIndex } from './heater-events';
import type { ObservationQuality } from './observation';
import type { ReplayEvent } from './replay';

/** 재생 중지 사유 — 'finished'는 배치 종료라 UI에 표시하지 않는다 */
export type ReplayStopReason =
    | 'disconnected'
    | 'pid'
    | 'unwritable'
    | 'finished'
    | 'manual'
    | 'profileChanged'
    | 'timingGap'
    | 'writeFailed';

export const replayStopCause = ({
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

/** NaN !== NaN, so a bad elapsed or timestamp must not schedule another render. */
const sameNumber = (left: number, right: number) => left === right || (Number.isNaN(left) && Number.isNaN(right));

/** The Heat set step whose /control response is awaited. */
export interface ReplayPendingWrite {
    heater: number | undefined;
    nextIndex: number;
    oldEvents: ReplayEvent[];
    id?: string;
}

/** Hook state and previous inputs as read at the start of one render pass. */
export interface ReplaySessionSnapshot {
    active: boolean;
    writing: boolean;
    /** Acked step count. */
    index: number;
    pendingWrite: ReplayPendingWrite | null;
    labeledEvents: ReplayEvent[] | null;
    prevRawEvents: ReplayEvent[] | null;
    prevConnectionEpoch: number | undefined;
    prevSessionId: string | null | undefined;
    prevRoasting: boolean;
    prevElapsed: number;
}

export interface ReplaySessionInputs {
    connectionEpoch: number | undefined;
    sessionId: string | null | undefined;
    roasting: boolean;
    elapsed: number;
    observationQuality: ObservationQuality | null;
    reconnecting: boolean;
    stopCause: ReplayStopReason | null;
    roastFinished: boolean;
    dropBehavior: 'hold' | 'zero';
    /** Reference curve, profile plan or stored TP changed. */
    sourceChanged: boolean;
    /** Replay plan events before row ids are carried. */
    rawEvents: ReplayEvent[] | null;
    hasPlan: boolean;
    armOnCharge: boolean;
    armAfterWaitPid: boolean;
    referenceMachineMismatch: boolean;
}

/**
 * One entry per render-phase transition, in the order the hook applies them. null = not
 * triggered. connection, session, hold, stop, source and batchEdge each invalidate the in-flight
 * write once; `edit` only when `invalidate`, `elapsedMoved` only when `timingGap`.
 * `clearWriting` false means the hook skips setWriting(false).
 * Each guard reads the snapshot, never another entry: React applies the queued
 * setters after the pass, last write wins per state.
 */
export interface ReplaySessionTransitions {
    /** New connection: old deliveries are void; reconnecting holds Replay without turning it Off. */
    connection: { clearWriting: boolean } | null;
    /** New live session (Charge UUID): restart from step 0. */
    session: { clearWriting: boolean } | null;
    /** Invalid observation or reconnecting while a write is in flight: cancel it, stay On. */
    hold: boolean;
    /** Safe stop. `safeOff` issues the Drop-zero write under the zero policy. */
    stop: { reason: ReplayStopReason; clearWriting: boolean; safeOff: boolean } | null;
    /** Plan source changed: index 0, fresh row ids, and Off with 'profileChanged' when On. */
    source: { labeledEvents: ReplayEvent[] | null; stopActive: boolean } | null;
    /** Same source, new events (batch edit, machine limits): carry row ids, remap the acked index. */
    edit: { labeledEvents: ReplayEvent[] | null; invalidate: boolean; index: number | null } | null;
    /** roasting changed: index 0, stop reason cleared, prevElapsed from this render. */
    batchEdge: { endsBatch: boolean; arm: boolean } | null;
    /** elapsed changed: remember it; a jump over the limit stops with no catch-up write. */
    elapsedMoved: { timingGap: boolean } | null;
}

const editTransition = (
    { writing, index, pendingWrite, labeledEvents }: ReplaySessionSnapshot,
    rawEvents: ReplayEvent[] | null,
): NonNullable<ReplaySessionTransitions['edit']> => {
    const nextLabeled = rawEvents ? carryReplayEventIds(rawEvents, labeledEvents) : null;
    const acked = index;
    const inFlight = nextLabeled?.[index];
    const sameInFlightRow = inFlight != null && (pendingWrite?.id == null || inFlight.id === pendingWrite.id);
    // Catch-up writes the last eligible heater; that is not events[index].heater.
    const catchup = pendingWrite != null && pendingWrite.nextIndex > acked + 1;
    const stillWriting =
        writing && pendingWrite != null && sameInFlightRow && (catchup || inFlight.heater === pendingWrite.heater);
    let nextIndex: number | null = null;
    if (labeledEvents && nextLabeled) {
        nextIndex = remapReplayIndex(labeledEvents, acked, nextLabeled);
    } else {
        const len = nextLabeled?.length ?? 0;
        if (index > len) nextIndex = len;
    }
    return { labeledEvents: nextLabeled, invalidate: writing && !stillWriting, index: nextIndex };
};

/** Which render-phase transitions fire for this pass and what each one resets. Pure. */
export const replaySessionTransitions = (
    snapshot: ReplaySessionSnapshot,
    inputs: ReplaySessionInputs,
): ReplaySessionTransitions => {
    const { active, writing, prevRawEvents, prevRoasting, prevElapsed } = snapshot;
    const { roasting, elapsed, stopCause, rawEvents } = inputs;
    const roastingChanged = roasting !== prevRoasting;
    return {
        connection: inputs.connectionEpoch !== snapshot.prevConnectionEpoch ? { clearWriting: writing } : null,
        session: inputs.sessionId !== snapshot.prevSessionId ? { clearWriting: writing } : null,
        hold: active && writing && (inputs.observationQuality !== 'valid' || inputs.reconnecting),
        stop:
            active && stopCause != null
                ? {
                      reason: stopCause,
                      clearWriting: writing,
                      safeOff: inputs.roastFinished && inputs.dropBehavior === 'zero',
                  }
                : null,
        source: inputs.sourceChanged
            ? { labeledEvents: rawEvents ? carryReplayEventIds(rawEvents, null) : null, stopActive: active }
            : null,
        edit: !inputs.sourceChanged && rawEvents !== prevRawEvents ? editTransition(snapshot, rawEvents) : null,
        batchEdge: roastingChanged
            ? {
                  endsBatch: prevRoasting && !roasting,
                  arm:
                      !prevRoasting &&
                      roasting &&
                      (inputs.armOnCharge || inputs.armAfterWaitPid) &&
                      !inputs.roastFinished &&
                      inputs.hasPlan &&
                      !inputs.referenceMachineMismatch,
              }
            : null,
        elapsedMoved: !sameNumber(elapsed, prevElapsed)
            ? { timingGap: active && roasting && stopCause == null && elapsed - prevElapsed > SAMPLE_GAP_LIMIT_S }
            : null,
    };
};
