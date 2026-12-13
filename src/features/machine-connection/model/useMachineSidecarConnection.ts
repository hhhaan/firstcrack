import type { Machine, SidecarStatus, TemperatureReading } from '@entities/machine';
import { isSameSidecarStatus, roasterLock, roasterLockMessageKey } from '@entities/machine';
import * as Sentry from '@sentry/react';
import { isOpaqueNetworkError } from '@shared/lib/errorMessage';
import { emitExplicitMachineDisconnect } from '@shared/lib/explicitMachineDisconnect';
import { useAccountPlan } from '@shared/lib/features/useAccountPlan';
import { logger } from '@shared/lib/logger';
import { sendOsNotification } from '@shared/lib/osNotification';
import { isSidecarHttpError, sidecar } from '@shared/lib/sidecar';
import { sidecarErrorText } from '@shared/lib/sidecarErrorText';
import { useToastStore } from '@shared/store/toast';
import { listen } from '@tauri-apps/api/event';
import { useCallback, useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
    beginMachineConnectAttempt,
    captureLinkEpoch,
    endMachineConnectAttempt,
    machineTemperatureQuality,
    noteUserMachineDisconnect,
    observeMachineLink,
    settleUserMachineDisconnect,
} from '../lib/machineLinkNotice';

export const disconnectMachine = async () => {
    noteUserMachineDisconnect();
    const status = await sidecar.disconnect().catch(() => null);
    const released = status?.connected === false;
    settleUserMachineDisconnect(released);
    return { status, released };
};

const POLL_INTERVAL_MS = 3000;

type Params = {
    getRoastPhase?: () => string;
    isActive: boolean;
    modalOpen: boolean;
    machines: Machine[];
    /** Called when sidecar reports a connected roaster so the page can auto-select it. */
    onConnectedMachineId?: (id: string) => void;
};

/**
 * Machines page sidecar connection: status fetch, temp poll, connect/disconnect.
 * Roasting-store phase handoff stays in the view (avoids features→features).
 */
export const useMachineSidecarConnection = ({
    isActive,
    modalOpen,
    machines,
    onConnectedMachineId,
    getRoastPhase,
}: Params) => {
    const { t } = useTranslation();
    const accountPlan = useAccountPlan();
    const [sidecarStatus, setSidecarStatus] = useState<SidecarStatus | null>(null);
    const [temps, setTemps] = useState<TemperatureReading | null>(null);
    const [connecting, setConnecting] = useState(false);
    const [sidecarReady, setSidecarReady] = useState(false);

    // Rust는 인증된 200 응답 뒤에만 sidecar-ready를 쏜다. 마운트가 그 이벤트보다 늦으면
    // waitUntilReady 폴백이 첫 정상 상태를 대신 확인한다 (양쪽 모두 markReady로 수렴).
    useEffect(() => {
        if (!isActive) return;
        let cancelled = false;
        let unlisten: (() => void) | undefined;

        const markReady = (status?: SidecarStatus, epoch?: number) => {
            if (cancelled) return;
            if (status) {
                setSidecarStatus(status);
                observeMachineLink(
                    {
                        connected: status.connected,
                        reconnecting: Boolean(status.reconnecting),
                        incidentId: status.incident_id,
                        phase: getRoastPhase?.(),
                    },
                    epoch,
                );
            }
            setSidecarReady(true);
        };

        void listen<null>('sidecar-ready', () => {
            const epoch = captureLinkEpoch();
            void sidecar.waitUntilReady().then(
                (status) => markReady(status, epoch),
                () => null,
            );
        })
            .then((fn) => {
                // 이미 정리된 이펙트면 즉시 해제 — listen resolve가 cleanup보다 늦으면 리스너가 샌다
                if (cancelled) fn();
                else unlisten = fn;
            })
            .catch(() => null);

        if (!modalOpen) {
            const epoch = captureLinkEpoch();
            void sidecar.waitUntilReady().then(
                (status) => markReady(status, epoch),
                () => null,
            );
        }

        return () => {
            cancelled = true;
            unlisten?.();
        };
    }, [isActive, modalOpen, getRoastPhase]);

    useEffect(() => {
        if (!sidecarStatus?.connected) setTemps(null);
        if (!isActive || (!sidecarStatus?.connected && !sidecarStatus?.reconnecting) || modalOpen) return;

        let cancelled = false;
        const poll = async () => {
            const epoch = captureLinkEpoch();
            const [nextTemps, nextStatus] = await Promise.all([
                sidecarStatus.connected ? sidecar.getTemperatures().catch(() => null) : null,
                sidecar.getStatus().catch(() => null),
            ]);
            if (cancelled) return;
            observeMachineLink(
                {
                    connected: nextStatus ? nextStatus.connected : undefined,
                    reconnecting: Boolean(nextStatus?.reconnecting || nextTemps?.reconnecting),
                    observation: machineTemperatureQuality(nextTemps),
                    bt: nextTemps?.bt,
                    incidentId: nextTemps ? nextTemps.incident_id : nextStatus?.incident_id,
                    deviceTimestamp: nextTemps?.timestamp,
                    phase: getRoastPhase?.(),
                },
                epoch,
            );
            if (nextTemps) setTemps(nextTemps);
            if (nextStatus) {
                setSidecarStatus((prev) => (isSameSidecarStatus(prev, nextStatus) ? prev : nextStatus));
            }
        };
        void poll();
        const id = setInterval(() => {
            void poll();
        }, POLL_INTERVAL_MS);
        return () => {
            cancelled = true;
            clearInterval(id);
        };
    }, [isActive, sidecarStatus?.connected, sidecarStatus?.reconnecting, modalOpen, getRoastPhase]);

    // biome-ignore lint/correctness/useExhaustiveDependencies: only re-run on connection change (user can reselect)
    useEffect(() => {
        if (!sidecarStatus?.connected || !onConnectedMachineId) return;
        const connectedId = machines.find(
            (m) => m.id === sidecarStatus.machine_id && m.roasterKey === sidecarStatus.roaster,
        )?.id;
        if (connectedId) onConnectedMachineId(connectedId);
    }, [sidecarStatus?.connected, sidecarStatus?.roaster, sidecarStatus?.machine_id]);

    const handleConnect = useCallback(
        async (machine: Machine): Promise<SidecarStatus | null> => {
            const lock = roasterLock(machine.roasterKey, accountPlan);
            if (lock) {
                const denied: SidecarStatus = {
                    connected: false,
                    roaster: machine.roasterKey,
                    display_name: machine.displayName,
                    brand: machine.brand,
                    capabilities: [],
                    uptime: 0,
                    error: t(roasterLockMessageKey(lock)),
                };
                setSidecarStatus(denied);
                return denied;
            }
            beginMachineConnectAttempt();
            setConnecting(true);
            setSidecarStatus((prev) => (prev ? { ...prev, error: null } : prev));
            try {
                const status = await sidecar.connect(machine.roasterKey, machine.connectionParams, machine.id);
                setSidecarStatus(status);
                endMachineConnectAttempt(status.connected);
                if (status.connected) {
                    observeMachineLink({ connected: true, reconnecting: Boolean(status.reconnecting) });
                    Sentry.addBreadcrumb({
                        category: 'hardware.connection',
                        message: `로스터 연결 성공: ${machine.name}`,
                        level: 'info',
                        data: { roasterKey: machine.roasterKey, protocol: machine.protocol },
                    });
                } else if (status.error) {
                    Sentry.addBreadcrumb({
                        category: 'hardware.connection',
                        message: `로스터 연결 실패: ${machine.name}`,
                        level: 'error',
                        data: { roasterKey: machine.roasterKey, protocol: machine.protocol, error: status.error },
                    });
                    sendOsNotification(
                        t('machines.connectFailedTitle'),
                        t('machines.connectFailedBody', { name: machine.name }),
                    );
                }
                return status;
            } catch (e) {
                endMachineConnectAttempt(false);
                // 프론트 타임아웃(20s)이 먼저 끊겨도 사이드카는 핸드셰이크를 계속 쥐고 있다
                // (aiohttp는 peer abort에 핸들러를 취소하지 않는다). 대기 중 connect를 취소해
                // manager 락을 돌려받아야 재시도가 즉시 가능하다.
                void sidecar.disconnect().catch(() => null);
                // sidecar가 아직 bind 전일 때의 Load failed는 재시도로 흡수하고, 소진돼도
                // 프로세스 사망은 Rust sidecar-dead가 남긴다. 401 등만 이슈로 남긴다.
                if (!isOpaqueNetworkError(e)) logger.capture(e, { context: 'machine connect' });
                Sentry.addBreadcrumb({
                    category: 'hardware.connection',
                    message: `로스터 연결 중 예외: ${machine.name}`,
                    level: 'error',
                    data: { roasterKey: machine.roasterKey, error: String(e) },
                });
                const validationMessage =
                    isSidecarHttpError(e) && e.status === 400 && e.message
                        ? sidecarErrorText(e, t('machines.connectErrorBody'))
                        : null;
                const detail = validationMessage ?? t('machines.connectErrorBody');
                if (validationMessage) {
                    setSidecarStatus({
                        connected: false,
                        roaster: machine.roasterKey,
                        display_name: machine.displayName,
                        brand: machine.brand,
                        capabilities: [],
                        uptime: 0,
                        // The toast below is the one report; the Machines panel box stays for standing errors.
                        error: null,
                        machine_id: machine.id,
                    });
                    useToastStore.getState().show(validationMessage, 'error');
                }
                try {
                    sendOsNotification(t('machines.connectErrorTitle'), `「${machine.name}」 ${detail}`);
                } catch {
                    // OS notification is best-effort when permission is denied.
                }
                return null;
            } finally {
                setConnecting(false);
            }
        },
        [accountPlan, t],
    );

    const handleDisconnect = useCallback(async () => {
        const prevStatus = sidecarStatus;
        const { status, released } = await disconnectMachine();
        if (released) emitExplicitMachineDisconnect();
        if (status) setSidecarStatus(status);
        setTemps(null);
        if (prevStatus?.connected) {
            Sentry.addBreadcrumb({
                category: 'hardware.connection',
                message: '로스터 연결 해제',
                level: 'info',
                data: {
                    prevRoaster: prevStatus.roaster,
                    uptimeSec: prevStatus.uptime,
                },
            });
        }
        return released;
    }, [sidecarStatus]);

    return {
        sidecarStatus,
        setSidecarStatus,
        temps,
        setTemps,
        connecting,
        sidecarReady,
        handleConnect,
        handleDisconnect,
    };
};
