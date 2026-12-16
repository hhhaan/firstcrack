import type { ControlCapability, SidecarStatus } from '@entities/machine';
import { i18n } from '@shared/i18n';
import { logger } from '@shared/lib/logger';
import { sidecar, subscribeSidecarSettings } from '@shared/lib/sidecar';
import { sidecarErrorText } from '@shared/lib/sidecarErrorText';
import { useToastStore } from '@shared/store/toast';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { controlFeedback } from '../lib/controlFeedback';
import { convergeTolerance } from '../lib/controlScale';
import {
    type ControlCommand,
    type ControlOrigin,
    type ControlRetry,
    type ControlRole,
    type ControlSendObserver,
    createControlSender,
    settledRoles,
} from '../lib/controlSender';
import { devRoasterControl } from '../lib/devRoasterPreview';

export type { ControlOrigin, ControlRole } from '../lib/controlSender';

const EMPTY_LIMITS: ControlCapability['limits'] = {};

const ROLES: ControlRole[] = ['heater', 'fan', 'drum'];

/** Drop-zero retries only; feedback lag never fails an ordinary command. */
const SAFE_OFF_RETRY_POLLS = 10;

/** /status 실패 시 capability 재조회 간격 */
const CAPABILITY_RETRY_MS = 3000;

/** `uptime` changes on every poll. A status that differs in nothing else keeps the previous object, so nothing re-renders. */
const sameStatusExceptUptime = (previous: SidecarStatus | null, next: SidecarStatus): boolean =>
    previous != null && JSON.stringify({ ...previous, uptime: 0 }) === JSON.stringify({ ...next, uptime: 0 });

/** null means the machine cannot report that feedback channel. */
export type MachineFeedback = Record<ControlRole, number | null> | null;

/**
 * 머신 수동 제어(setpoint 쓰기) 상태.
 *
 * 쓰기 가능 여부와 범위는 사이드카 `/status.control`에서 받는다. 레지스트리 TS
 * 미러에는 주소 맵이 없고(파이썬 전용), 범위도 머신마다 다르므로 런타임 값이 유일한 출처다.
 *
 * **지시값은 기기가 따라오면 버린다.** 그래야 슬라이더가 기기를 따라간다 —
 * 로스터 본체 조작반에서 화력을 돌렸을 때도 화면이 같이 움직여야 한다.
 */
export const useMachineControl = (
    sidecarConnected: boolean,
    feedback: MachineFeedback,
    onCommitted?: (committed: ControlCommand) => void,
    onApplied?: (applied: ControlCommand) => void,
    observer?: ControlSendObserver,
    manualHeaterRetryAllowed = true,
    reconnecting = false,
) => {
    const [connectionStatus, setConnectionStatus] = useState<SidecarStatus | null>(null);
    const capability = connectionStatus?.control;
    const [tracking, setTracking] = useState<{
        desired: ControlCommand;
        zeroPolls: number;
        /** Remember the zero request even when the adapter clamps the applied value. */
        zeroRequested: boolean;
    }>({ desired: {}, zeroPolls: 0, zeroRequested: false });
    const [sending, setSending] = useState(false);

    const sender = useMemo(
        () =>
            createControlSender({
                send: async (cmd, retry) =>
                    (await (retry ? sidecar.setControl(cmd, retry) : sidecar.setControl(cmd))).applied,
                onApplied: (applied) => setTracking((t) => ({ ...t, desired: { ...t.desired, ...applied } })),
                onError: (err, origins) => {
                    logger.capture(err, { feature: 'machine-control', action: 'setControl' });
                    // Replay reports its own failures by stopping; a manual role in the same request still toasts.
                    const roles = Object.values(origins ?? {});
                    if (roles.length > 0 && roles.every((origin) => origin === 'replay')) return;
                    useToastStore
                        .getState()
                        .show(sidecarErrorText(err, i18n.t('machines.control.sendFailed')), 'error');
                },
                onSendingChange: setSending,
            }),
        [],
    );

    useEffect(() => sender.setOnCommitted(onCommitted), [onCommitted, sender]);
    useEffect(() => sender.setObserver(observer), [observer, sender]);
    // 화력을 읽지 못하는 기계는 쓰기 성공이 유일한 확인이다. 피드백을 기다리면 배출 후
    // 0을 계속 다시 써서 조작반에서 올린 화력을 덮는다. 실패한 쓰기는 그대로 재시도한다.
    // 사이드카가 0을 최솟값(Caparaó 5%)으로 올려 applied에 돌려주므로 applied 값이 아니라
    // 0 요청 여부와 꺼짐 값 이하인지로 판정한다. 값 비교를 빼면 배출 직전에 나간 40% 쓰기의
    // 늦은 응답이 끄기 확인으로 잡혀, 뒤따른 0 쓰기가 실패해도 재시도하지 않는다.
    const readUnits = connectionStatus?.read_units;
    const heaterUnread = readUnits != null && !('heater' in readUnits);
    const heaterOff = Math.max(0, capability?.limits.heater?.min ?? 0);
    const handleApplied = useCallback(
        (applied: ControlCommand) => {
            setTracking((t) => ({
                ...t,
                desired: { ...t.desired, ...applied },
                ...(heaterUnread &&
                    t.zeroRequested &&
                    applied.heater != null &&
                    applied.heater <= heaterOff && { zeroPolls: 0, zeroRequested: false }),
            }));
            onApplied?.(applied);
        },
        [onApplied, heaterUnread, heaterOff],
    );
    useEffect(() => sender.setOnApplied(handleApplied), [handleApplied, sender]);

    useEffect(() => () => sender.dispose(), [sender]);

    useEffect(() => {
        const epoch =
            sidecarConnected &&
            !reconnecting &&
            connectionStatus?.connected &&
            capability?.writable &&
            !connectionStatus.reconnecting
                ? connectionStatus.connection_epoch
                : undefined;
        for (const role of ['heater', 'fan', 'drum'] as const) {
            const limit = capability?.limits[role];
            const canRetry = role !== 'drum' && limit?.verify_readback === true;
            sender.setManualRetryEpoch(
                role,
                canRetry && (role !== 'heater' || manualHeaterRetryAllowed) ? epoch : undefined,
            );
        }
    }, [sender, manualHeaterRetryAllowed, sidecarConnected, connectionStatus, capability, reconnecting]);

    // 연결될 때 제어 능력을 확인한다. 끊기면 즉시 비활성화하고 대기 중인 명령을 버린다.
    useEffect(() => {
        if (!sidecarConnected) {
            sender.dispose();
            setConnectionStatus(null);
            setTracking({ desired: {}, zeroPolls: 0, zeroRequested: false });
            return;
        }
        let cancelled = false;
        let requestSequence = 0;
        let timer: ReturnType<typeof setTimeout> | undefined;
        const fetchCapability = () => {
            const request = ++requestSequence;
            if (timer) clearTimeout(timer);
            sidecar
                .getStatus()
                .then((s) => {
                    if (!cancelled && request === requestSequence) {
                        setConnectionStatus((previous) => (sameStatusExceptUptime(previous, s) ? previous : s));
                        timer = setTimeout(fetchCapability, 1000);
                    }
                })
                .catch(() => {
                    // 일시 실패로 capability를 null로 덮으면 패널이 통째로 사라졌었다(#269). 기존 값을 유지한 채
                    // 재시도한다 — 연결 자체가 끊기면 위 분기가 정리한다.
                    if (!cancelled && request === requestSequence) {
                        setConnectionStatus((previous) =>
                            previous
                                ? {
                                      ...previous,
                                      control: {
                                          ...previous.control,
                                          writable: previous.control?.writable ?? false,
                                          limits: previous.control?.limits ?? EMPTY_LIMITS,
                                      },
                                  }
                                : null,
                        );
                        timer = setTimeout(fetchCapability, CAPABILITY_RETRY_MS);
                    }
                });
        };
        const unsubscribe = subscribeSidecarSettings(fetchCapability);
        fetchCapability();
        return () => {
            unsubscribe();
            cancelled = true;
            if (timer) clearTimeout(timer);
        };
    }, [sidecarConnected, sender]);

    // 기기가 지시값을 따라오면 그 지시를 버린다 → 이후 슬라이더는 기기 실측을 따라간다.
    // 이걸 안 하면 한 번 만진 슬라이더가 영원히 내 값에 고정돼, 본체 조작반에서
    // 화력을 바꿔도 화면이 그대로다.
    const heaterMax = capability?.limits.heater?.max;
    const fanControlUnit = capability?.limits.fan?.unit;
    const fanReadUnit = connectionStatus?.read_units?.fan;
    useEffect(() => {
        if (!feedback) return;
        setTracking((tracking) => {
            const { desired: prev, zeroPolls: prevZeroPolls } = tracking;
            const compatible = controlFeedback(feedback, fanControlUnit, fanReadUnit);
            const settled = settledRoles(prev, compatible ?? feedback, convergeTolerance(heaterMax));
            const zeroPolls =
                tracking.zeroRequested && prev.heater != null && !settled.includes('heater')
                    ? Math.min(prevZeroPolls + 1, SAFE_OFF_RETRY_POLLS)
                    : 0;
            if (settled.length === 0 && zeroPolls === prevZeroPolls) return tracking;
            const nextDesired = { ...prev };
            for (const role of settled) delete nextDesired[role];
            return { ...tracking, desired: nextDesired, zeroPolls };
        });
    }, [feedback, heaterMax, fanControlUnit, fanReadUnit]);

    const setValue = useCallback(
        (role: ControlRole, value: number) => {
            // A new heater write restarts the separate Drop-zero retry window.
            setTracking((t) => ({
                desired: { ...t.desired, [role]: value },
                zeroPolls: role === 'heater' ? 0 : t.zeroPolls,
                zeroRequested: role === 'heater' ? value === 0 : t.zeroRequested,
            }));
            sender.queue(role, value);
        },
        [sender],
    );

    /** 전송 성공 여부 — 슬라이더는 무시하고, Replay는 실패 시 이벤트를 보존한다 (#312) */
    const commitNow = useCallback(
        (origin?: ControlOrigin, retry?: ControlRetry) => sender.commitNow(origin, retry),
        [sender],
    );
    /** 미전송 Replay 명령 중 한 role만 — 다른 role·수동·DROP zero는 남긴다 (#368 R03) */
    const cancelUnsentReplay = useCallback(
        (role: ControlRole) => {
            const cancelled = sender.cancelUnsent({ origin: 'replay', role });
            if (cancelled.length === 0) return;
            setTracking((t) => {
                const nextDesired = { ...t.desired };
                let changed = false;
                for (const cmd of cancelled) {
                    for (const role of ROLES) {
                        if (cmd[role] == null || nextDesired[role] !== cmd[role]) continue;
                        delete nextDesired[role];
                        changed = true;
                    }
                }
                return changed
                    ? { ...t, desired: nextDesired, zeroPolls: nextDesired.heater != null ? t.zeroPolls : 0 }
                    : t;
            });
        },
        [sender],
    );
    const cancelUnsentReplayHeater = useCallback(() => cancelUnsentReplay('heater'), [cancelUnsentReplay]);

    // 연결이 없으면 env로 고른 기기의 제어 화면만 채운다. 쓰기는 사이드카가 그대로 거절한다.
    const preview = sidecarConnected ? null : devRoasterControl();
    return {
        writable: (Boolean(capability?.writable) && sidecarConnected) || Boolean(preview?.writable),
        connectionStatus: sidecarConnected ? connectionStatus : null,
        limits: sidecarConnected ? (capability?.limits ?? EMPTY_LIMITS) : (preview?.limits ?? EMPTY_LIMITS),
        desired: tracking.desired,
        safeOffUnacknowledged: tracking.zeroPolls >= SAFE_OFF_RETRY_POLLS,
        sending,
        setValue,
        commitNow,
        cancelUnsentReplayHeater,
        cancelUnsentReplay,
        cancelManualHeaterRetry: sender.cancelManualHeaterRetry,
    };
};
