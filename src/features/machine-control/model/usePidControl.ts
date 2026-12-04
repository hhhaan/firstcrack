import type { PidCapability, PidRuntime, PidState, PidUntil } from '@entities/machine';
import { i18n } from '@shared/i18n';
import { TURNAROUND_RISE_C } from '@shared/lib/batchTurnaround';
import { logger } from '@shared/lib/logger';
import { sidecar } from '@shared/lib/sidecar';
import { sidecarErrorText } from '@shared/lib/sidecarErrorText';
import { useToastStore } from '@shared/store/toast';
import { useCallback, useEffect, useRef, useState } from 'react';

/** 서버가 SV 범위를 알려주기 전 슬라이더 초기값 */
const FALLBACK_SV_C = 200;

/**
 * 자동 해제 실패 후 재시도 간격.
 * 매 시도가 busy를 세우고, 수동 OFF 버튼은 busy에 걸려 있다 — 더 짧게 잡으면
 * 정작 사람이 개입해야 하는 순간에 버튼을 못 누른다.
 */
const PID_OFF_RETRY_MS = 5000;

/**
 * 반복 중 Drop 뒤 대기 PID를 다시 켜는 조건. 배출문이 열린 동안 BT가 크게 출렁이므로
 * (실측 201→146→197) 바닥에서 이만큼 다시 오르거나, 이 시간이 지나면 켠다.
 * 시간 조건은 Drop 화력 0으로 BT가 계속 떨어지기만 하는 경우를 위한 것이다.
 * ponytail: 실측 한 건 기준. 실기 배치에서 조정할 값이다.
 */
export const LOOP_RESUME_RISE_C = TURNAROUND_RISE_C;
export const LOOP_RESUME_MAX_WAIT_MS = 180_000;

type PidOffMode = 'hold' | 'zero' | 'charge';

/**
 * 지금 PID를 놓아야 하면 그 방식, 아니면 null.
 * 로스트 PID(drop)는 배출·종료에서, 대기 PID(charge)는 다음 Charge에서 놓는다.
 */
export const pidRelease = ({
    until,
    state,
    roasting,
    roastFinished,
    dropBehavior,
}: {
    until: PidUntil;
    state: PidState;
    roasting: boolean;
    roastFinished: boolean;
    dropBehavior: 'hold' | 'zero';
}): PidOffMode | null => {
    if (state === 'off') return null;
    // 대기 중 FAULT는 안전 정지 쓰기가 실패했을 수 있다. Charge를 기다리지 않고 0을 다시 쓴다.
    if (until === 'charge' && state === 'fault' && !roasting) return 'zero';
    if (until === 'charge') return roasting ? 'charge' : null;
    return roastFinished ? dropBehavior : null;
};

const secondsSince = (epochMs: number | null) => (epochMs == null ? 0 : Math.max(0, (Date.now() - epochMs) / 1000));

const reportError = (err: unknown, fallback: string) => {
    // PID 요청 실패는 화력 안전과 직결 — production에서도 관측한다 (#269)
    logger.capture(err, { feature: 'machine-control', action: 'pid', fallback });
    useToastStore.getState().show(sidecarErrorText(err, fallback), 'error');
};

/**
 * 소프트웨어 PID 조작.
 *
 * 런타임 상태(state/duty/pv)는 /temperatures 폴링이 실어 오므로 여기서 따로
 * 폴링하지 않는다. 이 훅은 켜기/끄기/SV 변경과 자동 해제만 담당한다.
 *
 * **자동 해제**는 이 훅의 존재 이유다. 배출·연결 끊김·로스팅 종료 뒤에도 PID가
 * 살아 있으면 사람이 보고 있지 않은 로스터에 계속 불을 넣는다.
 */
export const usePidControl = ({
    sidecarConnected,
    capability,
    runtime,
    /** 배출/종료 등 "이 로스트는 끝났다" 신호 */
    roastFinished,
    roasting,
    /** Charge 원점(epoch ms) */
    chargeOriginMs,
    /** DROP 시 화력 처리 — 설정에서 온다 */
    dropBehavior,
    /** 화면 BT. 반복 중 Drop 뒤 재시작 시점을 정한다 */
    liveBt,
    /** 권한·쓰기 가능. false면 반복이 PID를 켜지 않는다 */
    startAllowed,
    /** 레퍼런스 프로파일의 Charge 온도(°C). 사용자가 건드리기 전까지의 기본 목표 */
    defaultSvC,
}: {
    sidecarConnected: boolean;
    capability: PidCapability | undefined;
    runtime: PidRuntime | null;
    roastFinished: boolean;
    roasting: boolean;
    chargeOriginMs: number | null;
    dropBehavior: 'hold' | 'zero';
    liveBt: number | null;
    startAllowed: boolean;
    defaultSvC: number | null;
}) => {
    const svMin = capability?.sv_min ?? 50;
    const svMax = capability?.sv_max ?? 250;
    /** 사용자·사이드카가 정한 목표. null이면 기본값(레퍼런스 Charge 온도)을 따른다 */
    const [pinnedSv, setPinnedSv] = useState<number | null>(null);
    const sv = pinnedSv ?? Math.round(Math.min(svMax, Math.max(svMin, defaultSvC ?? FALLBACK_SV_C)));
    const [busy, setBusy] = useState(false);
    /**
     * 체크하면 취소할 때까지 배치마다 대기 PID를 다시 켠다.
     * 지금은 진입이 숨겨져 쓰이지 않는다(배치 사이 재가열이 대신함). 다시 쓸 수 있으니 지우지 말 것.
     * 배치 사이 바닥 판정(floor·연속 두 reading·연결 교체 리셋)은 reheat·hopper와 다르다 — 다시 켤 때 맞춘다.
     */
    const [loop, setLoop] = useState(false);
    /** 마지막 Drop 뒤 BT가 회복됐는가. Drop 전(첫 예열)은 true */
    const [settled, setSettled] = useState(true);
    const troughRef = useRef<number | null>(null);
    const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
    // Drop과 roasting 해제가 같은 렌더에 오면, effect가 회복 대기를 걸기 전에 반복이 켜 버린다.
    // 렌더 중에 먼저 내린다.
    const [prevRoastFinished, setPrevRoastFinished] = useState(roastFinished);
    if (roastFinished !== prevRoastFinished) {
        setPrevRoastFinished(roastFinished);
        if (roastFinished) setSettled(false);
    }
    // 다른 프로파일을 고르면 그 Charge 온도가 새 목표다. 돌고 있는 PID는 사이드카 SV가 진실이라 건드리지 않는다.
    const [prevDefaultSvC, setPrevDefaultSvC] = useState(defaultSvC);
    if (defaultSvC !== prevDefaultSvC) {
        setPrevDefaultSvC(defaultSvC);
        if (!(runtime?.state === 'running' || runtime?.state === 'holding')) setPinnedSv(null);
    }
    /** 자동 해제 실패 횟수 — deps에 들어가 재시도 effect를 다시 발사시킨다 */
    const [offAttempt, setOffAttempt] = useState(0);
    const svAdoptedRef = useRef(false);
    const chargeOriginRef = useRef(chargeOriginMs);
    useEffect(() => {
        chargeOriginRef.current = chargeOriginMs;
    }, [chargeOriginMs]);

    const state = runtime?.state ?? 'off';
    // 사이드카가 보고하는 상태가 유일한 진실 — 로컬 토글 상태를 따로 들면
    // 실패한 켜기가 UI에서는 켜진 것처럼 보인다.
    const engaged = state === 'running' || state === 'holding';

    const turnOn = useCallback(async () => {
        if (roasting) return;
        setBusy(true);
        try {
            await sidecar.pidOn(sv, 'charge');
        } catch (err) {
            // 반복이 실패한 켜기를 매 렌더 다시 시도하지 않게 한다. 사람이 다시 체크한다.
            setLoop(false);
            reportError(err, i18n.t('machines.pid.onFailed'));
        } finally {
            setBusy(false);
        }
    }, [sv, roasting]);

    /** 성공 여부를 돌려준다 — 자동 해제가 실패를 알아야 재시도할 수 있다.
     * notify=false는 재시도. 쓰기는 계속하되 토스트/Sentry는 첫 실패만. */
    const turnOff = useCallback(async (mode: PidOffMode, notify = true) => {
        setBusy(true);
        try {
            if (mode === 'charge') {
                await sidecar.pidOff(mode, secondsSince(chargeOriginRef.current));
            } else {
                await sidecar.pidOff(mode);
            }
            return true;
        } catch (err) {
            if (notify) reportError(err, i18n.t('machines.pid.offFailed'));
            return false;
        } finally {
            setBusy(false);
        }
    }, []);

    /** 슬라이더를 끄는 동안의 화면 갱신만 — 머신에는 보내지 않는다 */
    const previewSv = useCallback((next: number) => setPinnedSv(next), []);

    /**
     * 실제 목표 온도 변경. 슬라이더에서 손을 뗀 시점에만 부른다.
     * 드래그 중 매 스텝을 보내면 켜져 있는 버너의 목표가 픽셀마다 흔들린다.
     */
    const commitSv = useCallback(
        async (next: number) => {
            setPinnedSv(next);
            if (!engaged) return; // OFF면 다음 시작 때 반영된다
            try {
                await sidecar.pidSetSv(next);
            } catch (err) {
                reportError(err, i18n.t('machines.pid.svFailed'));
            }
        },
        [engaged],
    );

    // 이미 돌고 있는 PID에 뒤늦게 붙은 경우(리마운트, 앱 재시작) 사이드카 SV가 진실이다.
    // 맞추지 않으면 슬라이더는 200을 보여주고, 다음 조작이 엉뚱한 값으로 점프시킨다.
    useEffect(() => {
        if (svAdoptedRef.current || !engaged || runtime?.sv == null) return;
        svAdoptedRef.current = true;
        setPinnedSv(runtime.sv);
    }, [engaged, runtime?.sv]);

    useEffect(() => {
        if (!engaged) svAdoptedRef.current = false;
    }, [engaged]);

    // 연결이 없으면 보낼 경로도 없다 — 사이드카가 스스로 FAULT 처리한다.
    //
    // 실패하면 재시도한다. HTTP 한 번 실패하고 포기하면 아무도 보고 있지 않은
    // 로스터에 불이 계속 들어가 있다 — 사이드카에는 배출을 인지하는 안전망이 없다.
    // 시도 횟수 상한을 두지 않는 이유도 같다. 사이드카가 off를 반영하면
    // 루프가 끝난다.
    //
    // 판정을 engaged가 아니라 state !== 'off'로 두는 이유: safe-off 쓰기 실패 시
    // 사이드카는 FAULT로 남는다(#269). engaged(running/holding) 기준이면 그 순간
    // 재시도가 죽어, 화력이 남았는데 아무도 다시 끄려 하지 않는다.
    const release = pidRelease({ until: runtime?.until ?? 'drop', state, roasting, roastFinished, dropBehavior });
    useEffect(() => {
        if (release == null || !sidecarConnected) return;
        let cancelled = false;
        const timer = setTimeout(
            () => {
                void turnOff(release, offAttempt === 0).then((ok) => {
                    if (!ok && !cancelled) setOffAttempt((n) => n + 1);
                });
            },
            offAttempt === 0 ? 0 : PID_OFF_RETRY_MS,
        );
        return () => {
            cancelled = true;
            clearTimeout(timer);
        };
    }, [release, sidecarConnected, turnOff, offAttempt]);

    useEffect(() => {
        if (release == null) setOffAttempt(0);
    }, [release]);

    // Drop마다 회복을 다시 기다린다. 저장이 roastFinished를 내려도 마감은 유지한다.
    useEffect(() => {
        if (!roastFinished) return;
        if (settleTimerRef.current != null) clearTimeout(settleTimerRef.current);
        troughRef.current = null;
        setSettled(false);
        settleTimerRef.current = setTimeout(() => setSettled(true), LOOP_RESUME_MAX_WAIT_MS);
    }, [roastFinished]);

    useEffect(
        () => () => {
            if (settleTimerRef.current != null) clearTimeout(settleTimerRef.current);
        },
        [],
    );

    useEffect(() => {
        if (settled || liveBt == null) return;
        const trough = troughRef.current;
        if (trough == null || liveBt < trough) troughRef.current = liveBt;
        else if (liveBt >= trough + LOOP_RESUME_RISE_C) setSettled(true);
    }, [settled, liveBt]);

    // 안전 정지(과열·PV 끊김)를 반복이 되살리지 않는다.
    useEffect(() => {
        if (state === 'fault') setLoop(false);
    }, [state]);

    const supported = Boolean(capability?.supported) && sidecarConnected;
    // 켜기 응답과 폴링 상태 사이에는 시차가 있다. 상태가 off를 벗어날 때까지 다시 보내지 않는다.
    const startSentRef = useRef(false);
    useEffect(() => {
        if (state !== 'off') startSentRef.current = false;
    }, [state]);
    useEffect(() => {
        if (!loop || !settled || roasting || state !== 'off' || busy || !supported || !startAllowed) return;
        if (startSentRef.current) return;
        startSentRef.current = true;
        void turnOn();
    }, [loop, settled, roasting, state, busy, supported, startAllowed, turnOn]);

    const toggleLoop = useCallback(
        (next: boolean) => {
            startSentRef.current = false;
            setLoop(next);
            if (!next && engaged) void turnOff(dropBehavior);
        },
        [engaged, turnOff, dropBehavior],
    );

    return {
        supported,
        loop,
        toggleLoop,
        /** 반복 중 Drop 뒤 BT 회복을 기다리는 중 */
        loopWaiting: loop && !settled && state === 'off',
        svMin,
        svMax,
        sv,
        state,
        engaged,
        startable: !roasting,
        busy,
        duty: runtime?.duty ?? null,
        pv: runtime?.pv ?? null,
        error: runtime?.error ?? null,
        turnOn,
        turnOff,
        previewSv,
        commitSv,
    };
};
