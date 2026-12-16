/**
 * Replay Assist (#300) — 레퍼런스 배치의 **Heat set 지시**를 이번 배치에서 재생한다.
 *
 * Replay = 앱에 기록된 화력 지시 재현. 실측 Heat(`heater`)로 대체하지 않는다 (#529).
 *
 * Cropster Replay와 같은 원리: 시간축 재생이 아니라 **레퍼런스 BT 도달 트리거**의
 * 오픈루프다. 이번 배치가 레퍼런스보다 느리면 가스 변경도 그만큼 늦게 들어간다.
 *
 * 단 차지 직후에는 BT가 하강했다가 TP(turning point)를 찍고 올라오므로, 같은 BT를
 * 배치당 두 번 지난다. 레벨 비교(≥)만 쓰면 하강 중에 후반 이벤트가 오발된다 —
 * 그래서 레퍼런스 TP 이전 이벤트는 시간축으로, 이후 이벤트는 "실기 TP 확정 후 +
 * BT 도달"로 판정한다 (Artisan의 TP 이전 시간 폴백과 동일).
 */

import { TP_MIN_ELAPSED_S } from '@shared/lib/turning-point';

export interface ReplayPoint {
    /** charge 기준 상대 시간(초). 음수 = pre-charge */
    t: number;
    bt: number;
    /** 기기 실측. Replay 추출에 쓰지 않는다. TsvPoint 호환용 */
    heater?: number | null;
    /** 앱이 쓴 화력 지시(TSV 8열). Replay 원본 */
    heaterSet?: number | null;
}

/** 행별 발화 기준. 없으면 TSV 추출과 같이 TP 이전·동일 시각=time, 이후=bt (#435). */
export type ReplayTrigger = 'time' | 'bt';

export interface HeaterReplayEvent {
    t: number;
    bt: number;
    heater: number;
    kind?: 'heater';
    trigger?: ReplayTrigger;
    /** Session-only row id. Not persisted in jsonb. */
    id?: string;
}

/** Heat steps only. Door actions live on the door card, not in the plan. */
export type ReplayEvent = HeaterReplayEvent;

/** Mirrors DOOR_COMMAND_ROASTERS in the sidecar control_guard.py. Change both together. */
/** Mirrors door_action_support in machine_capability.py. The W45A/W60A stand-in takes the same commands. */
export const supportsDischargeOpen = (roaster: string | null | undefined): boolean =>
    roaster === 'giesen_w45a_w60a' ||
    roaster === 'giesen_w30a_pro' ||
    roaster === 'virtual' ||
    roaster === 'virtual_giesen_w45a_w60a';

/** Classic Giesen with a cooling fan and stirrer but no doors. Mirrors COOLING_BIT_ROASTERS in control_guard.py. */
const COOLING_BIT_ROASTERS = new Set(['giesen_w1', 'giesen_standard', 'giesen_w15a', 'giesen_w15e', 'giesen_w30a']);

/** Cooling fan and stirrer buttons. A classic Giesen's virtual stand-in (virtual_giesen_standard) shows them too. */
export const supportsCoolingControls = (roaster: string | null | undefined): boolean =>
    supportsDischargeOpen(roaster) || (roaster != null && COOLING_BIT_ROASTERS.has(roaster.replace(/^virtual_/, '')));

/** Lead (stirrer + cooler) and door close switch separately. */
export type DischargeAssist = {
    enabled: boolean;
    closeEnabled: boolean;
    closeSec: number;
    /** The stirrer and cooler start this far (°C) under the discharge BT. */
    leadC: number;
};

/** Consecutive valid observations at or above the lead BT. One passing glitch does not start them. */
export const PRE_DROP_CONFIRM_SAMPLES = 2;

/**
 * Discharge fires on BT, so the lead is a BT margin too. The discharge row's `t` is not
 * a clock here: the editor copies it from the previous row (#1158).
 */
export const preDropLeadDue = (dropBt: number, bt: number, leadC: number): boolean =>
    Number.isFinite(dropBt) && Number.isFinite(bt) && bt >= dropBt - leadC;

export interface ReplayPlan<Event extends ReplayEvent = ReplayEvent> {
    events: Event[];
    /** 기준 기록의 TP 시각 — 이전·동일 시각 이벤트는 시간축으로 재생한다 */
    tpTime: number;
}

/** 추출에 쓰는 지시값. 실측 `heater`는 보지 않는다. 0은 결측이 아니다. */
export const replayCommand = (p: ReplayPoint): number | null => {
    const v = p.heaterSet;
    if (v == null || !Number.isFinite(v) || v < 0) return null;
    return v;
};

/**
 * Charge 이후·Drop 이전에 지시 샘플이 하나라도 있는가.
 * 재생 계획 유효성(양수 이벤트·이벤트 폭증)과 별개 — 기록 없음 UI에 쓴다.
 */
export const hasHeatSetRecord = (points: ReplayPoint[] | null | undefined, dropTime?: number | null): boolean => {
    if (points == null || points.length === 0) return false;
    const cutoff = dropTime ?? Number.POSITIVE_INFINITY;
    return points.some((p) => p.t >= 0 && p.t < cutoff && replayCommand(p) != null);
};

/**
 * 이벤트가 이보다 많으면 폐루프 자동 제어가 기록한 배치로 판정하고 재생을 거부한다.
 * 그런 제어는 duty를 매 tick 미세 조정하므로 델타 필터로는 못 거른다 — 그런 기록을
 * 수백 번 따라 쓰는 것은 재생이 아니다.
 *
 * 실기록 기준: 20분+ 배치에서 1%씩 내리는 조작이 35회까지 관측됨(초기값 포함 36이벤트).
 * 폐루프 기록은 폴링마다 흔들려 수백 이벤트라 60으로도 충분히 갈린다.
 */
export const MAX_EVENTS = 60;

/**
 * running min 대비 이만큼 BT가 회복해야 TP로 확정한다 — 센서 흔들림이
 * 하강 중의 가짜 전환점을 TP로 잡는 것을 막는 히스테리시스.
 */
const TP_RISE_MARGIN = 2;

/** 저장 TP(폴백 포함)를 우선하고, 없는 구기록은 기존 곡선 판정을 사용한다. */
export const resolveReferenceTpTime = (
    points: ReplayPoint[],
    dropTime?: number | null,
    referenceTpTime?: number | null,
): number => {
    if (dropTime != null && !Number.isFinite(dropTime)) return Number.POSITIVE_INFINITY;
    const cutoff = dropTime ?? Number.POSITIVE_INFINITY;
    if (referenceTpTime != null && Number.isFinite(referenceTpTime) && referenceTpTime >= 0 && referenceTpTime < cutoff)
        return referenceTpTime;
    if (points.some((p) => !Number.isFinite(p.t) || !Number.isFinite(p.bt))) return Number.POSITIVE_INFINITY;
    const post = points.filter((p) => p.t >= 0 && p.t < cutoff);

    // 첫 골짜기에서 2°C 회복을 확인한다. 배출 뒤 꼬리와 투입 직후 범프는 제외한다.
    let min = -1;
    for (let i = 0; i < post.length; i++) {
        if (post[i].t < TP_MIN_ELAPSED_S) continue;
        if (min < 0 || post[i].bt < post[min].bt) min = i;
        else if (post[i].bt >= post[min].bt + TP_RISE_MARGIN) return post[min].t;
    }
    // 상승이 없는 구기록은 기존처럼 시간으로 재현한다.
    return Number.POSITIVE_INFINITY;
};

/**
 * 레퍼런스 커브에서 재생 계획을 뽑는다. Heat set 지시가 없거나(구 TSV·합성 프로파일),
 * 이벤트가 비정상적으로 많으면(폐루프 기록) null — Replay 부적합.
 *
 * 이벤트는 heaterSet이 직전 이벤트와 달라진 지점만.
 * 첫 유효 지시는 초기 화력으로 항상 포함한다 (t=0이면 charge 직후 발화).
 * 첫 지시 전 null은 허용하지만 이후 null은 기록 손실이므로 계획 전체를 거부한다.
 * 실측으로 채우거나 보간하지 않는다.
 *
 * 음수 heaterSet은 결측으로 본다. 0은 유효 지시(가스 컷). 양수가 한 번도 없는
 * 기록은 null — 그대로 재생하면 charge에서 버너를 꺼 버린다. 로스팅 중 0으로
 * 내리는 조작은 양수 이벤트가 앞에 있으므로 살아남는다.
 *
 * dropTime(레퍼런스의 charge→drop 초) 이후 포인트는 버린다 — 레코더는 배출 후에도
 * 기록을 계속하므로 쿨다운 중 슬라이더 조작이 TSV에 남고, 그 BT 구간(하강 꼬리)은
 * 이번 배치의 발전 구간과 겹쳐 배출 후 조작이 로스팅 한복판에 발화한다
 * (Artisan도 DROP 이후 이벤트는 재생하지 않는다).
 */
export const extractReplayEvents = (
    points: ReplayPoint[],
    dropTime?: number | null,
    referenceTpTime?: number | null,
): ReplayPlan<HeaterReplayEvent> | null => {
    if (dropTime != null && !Number.isFinite(dropTime)) return null;
    const cutoff = dropTime ?? Number.POSITIVE_INFINITY;
    if (points.some((p) => !Number.isFinite(p.t) || !Number.isFinite(p.bt))) return null;
    const post = points.filter((p) => p.t >= 0 && p.t < cutoff);
    if (post.length === 0) return null;

    const events: HeaterReplayEvent[] = [];
    let lastHeater: number | null = null;
    for (const p of post) {
        const cmd = replayCommand(p);
        if (cmd == null) {
            if (lastHeater != null) return null;
            continue;
        }
        if (lastHeater == null || cmd !== lastHeater) {
            events.push({ t: p.t, bt: p.bt, heater: cmd });
            lastHeater = cmd;
            if (events.length > MAX_EVENTS) return null;
        }
    }
    if (!events.some((e) => e.heater > 0)) return null;

    return { events, tpTime: resolveReferenceTpTime(post, dropTime, referenceTpTime) };
};

export interface ReplaySample {
    bt: number;
    elapsed: number;
    /** 실기 TP 확정 여부 — 미확정(하강 가능 구간)에는 BT 트리거를 열지 않는다 */
    afterTurningPoint: boolean;
}

/** The machine's own TP was seen. A fallback TP is not an observed rise and opens no BT gate (#314). */
export const actualTurningPoint = (confirmed: { fallback?: boolean } | null): boolean =>
    confirmed != null && !confirmed.fallback;

/**
 * judgeReplay와 표시가 같은 분류. 행 trigger가 있으면 그걸 쓰고, 없으면
 * TSV 추출 규칙(t <= tpTime → time).
 */
export const eventTrigger = (event: ReplayEvent, tpTime: number): ReplayTrigger =>
    event.trigger ?? (event.t <= tpTime ? 'time' : 'bt');

/** Reference-curve time where BT first reaches `bt` at or after `afterSec`. */
export const referenceTimeAtBt = (
    points: readonly Pick<ReplayPoint, 't' | 'bt'>[],
    bt: number,
    afterSec: number,
): number | null => {
    if (!Number.isFinite(bt) || !Number.isFinite(afterSec)) return null;
    let prev: { t: number; bt: number } | null = null;
    for (const point of points) {
        if (!Number.isFinite(point.t) || !Number.isFinite(point.bt) || point.t < afterSec) continue;
        if (point.bt >= bt) {
            if (!prev || prev.bt >= bt || point.bt === prev.bt) return point.t;
            const ratio = (bt - prev.bt) / (point.bt - prev.bt);
            return prev.t + ratio * (point.t - prev.t);
        }
        prev = point;
    }
    return null;
};

/**
 * 이번 샘플에서 발화할 heater 값 판정.
 *
 * 순방향 인덱스: 앞 이벤트가 미충족이면 뒤 이벤트는 시각이 돼도 발화하지 않는다.
 * #435/#437 행별 trigger도 이 순서다. 미실행 BT를 건너뛰어 TIME을 먼저 쏘지 않는다 (#529).
 * 한 샘플에 여러 이벤트가 충족되면 마지막 heater만 쓴다.
 *
 * TP 이후 BT는 레벨 비교(`bt >= threshold`). #435 「상승 교차」와 다르다.
 * 하강 중 오발은 `afterTurningPoint`가 막는다. 상승 교차로 바꾸지 않는다.
 */
export const judgeReplay = (
    plan: ReplayPlan,
    nextIndex: number,
    sample: ReplaySample,
): { nextIndex: number; heater: number | null } => {
    const result = judgeSteps(plan.events, plan.tpTime, nextIndex, sample);
    return { nextIndex: result.nextIndex, heater: result.fired?.heater ?? null };
};

/**
 * In-order firing shared by the heat plan and the fan/drum steps. Returns the last step
 * that fired on this sample, or null when the step at `nextIndex` is not due.
 */
export const judgeSteps = <Step extends { t: number; bt: number; trigger?: ReplayTrigger }>(
    steps: readonly Step[],
    tpTime: number,
    nextIndex: number,
    sample: ReplaySample,
): { nextIndex: number; fired: Step | null } => {
    let fired: Step | null = null;
    let i = nextIndex;
    while (i < steps.length) {
        const e = steps[i];
        // TP 시각과 같은 이벤트는 시간 쪽 — BT 골짜기 부근은 값이 평평해 BT 트리거가 불안정하다
        const trigger = e.trigger ?? (e.t <= tpTime ? 'time' : 'bt');
        const fires = trigger === 'time' ? sample.elapsed >= e.t : sample.afterTurningPoint && sample.bt >= e.bt;
        if (!fires) break;
        fired = e;
        i += 1;
    }
    return { nextIndex: i, fired };
};
