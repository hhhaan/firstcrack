import { i18n } from '@shared/i18n';
import type {
    DoorProbeAction,
    DoorProbeResult,
    DoorShadowContext,
    NetworkHost,
    SerialPort,
    SidecarStatus,
    TemperatureReading,
} from '@shared/types/sidecar';
import { invoke } from '@tauri-apps/api/core';
import { isOpaqueNetworkError, isSidecarStartingError } from './errorMessage';
import { canOpenHopper } from './hopperOpenGuard';
import { beginMachineRequest } from './machineEnvironmentDiagnostics';
import {
    captureActionable,
    captureSidecarReadinessFailure,
    captureSidecarRequestFailure,
    isSentryEnabled,
    sidecarSentryIdentity,
} from './sentry';

const settingsListeners = new Set<() => void>();
export const subscribeSidecarSettings = (listener: () => void) => {
    settingsListeners.add(listener);
    return () => {
        settingsListeners.delete(listener);
    };
};

export const SIDECAR_BASE = 'http://127.0.0.1:9999';

/** 폴링·상태 조회 등 즉답 요청 기준 */
const DEFAULT_TIMEOUT_MS = 5000;
/** connect는 사이드카 내부 핸드셰이크가 더 길다 (Kaleido 15s, Phidget 1046 두 장치 cold start 최대 21s) */
const CONNECT_TIMEOUT_MS = 25_000;
/** /scan-network: /24 TCP probe, ~2–3s typical, headroom for slow LANs */
const SCAN_NETWORK_TIMEOUT_MS = 10_000;

const TOKEN_HEADER = 'X-Sidecar-Token';

export class SidecarHttpError extends Error {
    readonly route: string;
    readonly status: number | 'network' | 'timeout';
    sentryReported: boolean;

    constructor(route: string, status: number | 'network' | 'timeout', message: string, sentryReported = false) {
        super(message);
        this.name = 'SidecarHttpError';
        this.route = route;
        this.status = status;
        this.sentryReported = sentryReported;
    }
}

export const isSidecarHttpError = (error: unknown): error is SidecarHttpError => error instanceof SidecarHttpError;

export { shouldSkipSidecarLoggerCapture } from './sentry';

const routeWithoutQuery = (path: string) => path.split('?')[0] || path;

const shouldReportSidecarFailure = (status: number | 'network' | 'timeout'): boolean => {
    if (status === 502) return false;
    if (typeof status === 'number' && status >= 400 && status < 500 && status !== 429) return false;
    return true;
};

const networkStatus = (err: unknown): 'network' | 'timeout' => {
    if (err instanceof DOMException && err.name === 'TimeoutError') return 'timeout';
    return 'network';
};

const reportSidecarFailure = (
    route: string,
    method: string,
    status: number | 'network' | 'timeout',
    action?: DoorProbeAction,
): boolean => {
    if (!isSentryEnabled || !shouldReportSidecarFailure(status)) return false;
    try {
        captureSidecarRequestFailure({ route, method, status, ...(action ? { action } : {}) });
        return true;
    } catch {
        return false;
    }
};

const devSidecarLog = (...args: unknown[]) => {
    if (import.meta.env.DEV) console.error(...args);
};

/**
 * 사이드카 HTTP 토큰. Tauri가 spawn 시 env로 주입한 값을 Rust 커맨드로 받아온다.
 * 브라우저(web-only dev)에서는 invoke가 실패하므로 null → 헤더 없이 호출하고,
 * 이때 사이드카도 SIDECAR_TOKEN 없이 떠 있어 인증을 건너뛴다.
 */
let tokenPromise: Promise<string | null> | null = null;
const getSidecarToken = (): Promise<string | null> => {
    // 실패는 캐시하지 않는다 — 일시 실패를 물고 있으면 이후 모든 요청이 401이 된다
    tokenPromise ??= invoke<string>('sidecar_token').catch(() => {
        tokenPromise = null;
        return null;
    });
    return tokenPromise;
};

const STARTUP_RETRY_GAP_MS = 400;
const CONNECT_RETRY_BUDGET_MS = 8_000;
const READY_RETRY_BUDGET_MS = 30_000;
const wait = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

async function retryWhileSidecarStarts<T>(operation: () => Promise<T>, budgetMs: number): Promise<T> {
    const deadline = Date.now() + budgetMs;
    for (;;) {
        try {
            return await operation();
        } catch (error) {
            if (!isSidecarStartingError(error)) throw error;
            if (Date.now() >= deadline) {
                devSidecarLog('[sidecar] startup retry exhausted:', error);
                throw error;
            }
            await wait(STARTUP_RETRY_GAP_MS);
        }
    }
}

async function request<T>(
    path: string,
    init?: RequestInit,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    reportErrors = true,
    beforeDispatch?: () => void,
): Promise<T> {
    const route = routeWithoutQuery(path);
    const method = init?.method ?? 'GET';
    let recordTiming: ReturnType<typeof beginMachineRequest> | null = null;
    let timingRecorded = false;
    const finishTiming = (
        outcome: Parameters<ReturnType<typeof beginMachineRequest>>[0],
        status: number | null = null,
    ) => {
        if (timingRecorded || !recordTiming) return;
        timingRecorded = true;
        try {
            recordTiming(outcome, status);
        } catch {
            /* Diagnostics must not affect I/O. */
        }
    };
    let responseStatus: number | null = null;
    try {
        const token = await getSidecarToken();
        beforeDispatch?.();
        recordTiming = beginMachineRequest(route);
        const res = await fetch(`${SIDECAR_BASE}${path}`, {
            // Live BT/status must not be reused from the HTTP cache. A cached 200
            // while /temperatures is blocked looks like a healthy reading and
            // resets the unstable-link streak.
            cache: 'no-store',
            headers: {
                'Content-Type': 'application/json',
                ...(token ? { [TOKEN_HEADER]: token } : {}),
            },
            ...init,
            signal: init?.signal
                ? AbortSignal.any([init.signal, AbortSignal.timeout(timeoutMs)])
                : AbortSignal.timeout(timeoutMs),
        });
        responseStatus = res.status;
        if (!res.ok) {
            finishTiming('http_error', res.status);
            const body = await res.json().catch(() => ({}));
            const msg = (body as { error?: string }).error ?? `HTTP ${res.status}`;
            const reported = reportErrors ? reportSidecarFailure(route, method, res.status) : false;
            if (reportErrors) devSidecarLog(`[sidecar] ${method} ${path} 실패:`, msg);
            throw new SidecarHttpError(route, res.status, msg, reported);
        }
        const result = await (res.json() as Promise<T>);
        finishTiming('success', res.status);
        return result;
    } catch (err) {
        finishTiming(
            err instanceof DOMException && err.name === 'AbortError'
                ? 'aborted'
                : responseStatus !== null
                  ? 'decode_error'
                  : networkStatus(err) === 'timeout'
                    ? 'timeout'
                    : isOpaqueNetworkError(err)
                      ? 'network'
                      : 'unknown',
            responseStatus,
        );
        if (err instanceof SidecarHttpError) throw err;
        if (isOpaqueNetworkError(err)) {
            throw new SidecarHttpError(route, 'network', 'network error', false);
        }
        const status = networkStatus(err);
        if (status === 'timeout') {
            const reported = reportErrors ? reportSidecarFailure(route, method, status) : false;
            if (reportErrors) devSidecarLog(`[sidecar] ${path} 네트워크 오류:`, err);
            throw new SidecarHttpError(route, status, errorMessageFrom(err), reported);
        }
        throw err;
    }
}

const errorMessageFrom = (err: unknown): string => {
    if (err instanceof Error) return err.message;
    return 'network error';
};

let readinessPromise: Promise<SidecarStatus> | null = null;
let previouslyReady = false;
let readinessFailureReported = false;
let readinessEpisode = 0;

const waitUntilReady = (): Promise<SidecarStatus> => {
    if (readinessPromise !== null) return readinessPromise;
    const startedAt = performance.now();
    let attempts = 0;
    readinessPromise = retryWhileSidecarStarts(() => {
        attempts += 1;
        return request<SidecarStatus>('/status', undefined, DEFAULT_TIMEOUT_MS, false);
    }, READY_RETRY_BUDGET_MS)
        .then((status) => {
            previouslyReady = true;
            readinessFailureReported = false;
            return status;
        })
        .catch((error: unknown) => {
            if (error instanceof Error && error.name === 'AbortError') throw error;
            if (!readinessFailureReported && isSentryEnabled) {
                try {
                    captureSidecarReadinessFailure({
                        episode: ++readinessEpisode,
                        attempts,
                        elapsedMs: Math.max(0, Math.round(performance.now() - startedAt)),
                        previouslyReady,
                        status: isSidecarHttpError(error) ? error.status : 'unknown',
                        errorType: error instanceof Error ? error.name : typeof error,
                    });
                    readinessFailureReported = true;
                } catch {
                    // Telemetry must preserve the original readiness failure.
                }
            }
            if (readinessFailureReported && isSidecarHttpError(error)) error.sentryReported = true;
            throw error;
        })
        .finally(() => {
            readinessPromise = null;
        });
    return readinessPromise;
};

export const sidecar = {
    getStatus: () => request<SidecarStatus>('/status'),

    /** 재시작 직후 30초 예산 동안 사이드카 기동 실패를 삼키고 첫 정상 상태를 기다린다. */
    waitUntilReady,

    connect: (roasterKey: string, params: Record<string, unknown>, machineId?: string) =>
        retryWhileSidecarStarts(
            () =>
                request<SidecarStatus>(
                    '/connect',
                    {
                        method: 'POST',
                        body: JSON.stringify({
                            ...params,
                            ...sidecarSentryIdentity(),
                            roaster: roasterKey,
                            machine_id: machineId,
                        }),
                    },
                    CONNECT_TIMEOUT_MS,
                    false,
                ),
            CONNECT_RETRY_BUDGET_MS,
        ),

    // connect와 같은 예산을 준다 — 진행 중인 핸드셰이크를 취소하고 정리가 끝나기를
    // 기다려야 하므로, 5s 기본값이면 요청이 먼저 abort돼 상태가 갱신되지 않는다.
    disconnect: () => request<SidecarStatus>('/disconnect', { method: 'POST' }, CONNECT_TIMEOUT_MS),

    getTemperatures: () => request<TemperatureReading>('/temperatures'),

    updateSettings: (settings: Record<string, unknown>, options?: { reportErrors?: boolean }) =>
        request<{ ok: boolean }>(
            '/settings',
            { method: 'POST', body: JSON.stringify(settings) },
            DEFAULT_TIMEOUT_MS,
            options?.reportErrors ?? true,
        ).then((result) => {
            for (const listener of settingsListeners) listener();
            return result;
        }),

    // READY 버튼과 연동 — 가상 머신에 standby 진입 알림 (생두 투입 시뮬레이션 시작)
    enterStandby: () => request<{ ok: boolean }>('/standby', { method: 'POST' }),

    // Charge 버튼과 연동 — 시뮬레이터 타이머 리셋 + RoR 윈도우 초기화
    startRoast: () => request<{ ok: boolean }>('/start', { method: 'POST' }, DEFAULT_TIMEOUT_MS, false),

    // 로스트 종료/리셋 — 어댑터 상태를 초기화해 다음 로스트를 예열 상태에서 시작
    resetRoast: () => request<{ ok: boolean }>('/reset', { method: 'POST' }, DEFAULT_TIMEOUT_MS, false),

    /**
     * 머신 제어값 쓰기. 사이드카가 write_map 범위로 자른 뒤 `applied`로 실제 값을 돌려준다.
     * 409 = 미연결/쓰기 미지원, 400 = 형식 오류.
     */
    /** W60A Artisan commands. Successful delivery does not confirm physical movement. */
    doorProbe: async (
        action: DoorProbeAction,
        options?: {
            connectionEpoch?: number;
            /** Sent by automation, never by a button. The sidecar holds automatic opens to its door interlock. */
            automatic?: boolean;
            signal?: AbortSignal;
            beforeDispatch?: () => void;
        },
    ) => {
        const guard = () => {
            if (action === 'fill_open' && !canOpenHopper()) {
                throw new SidecarHttpError('/door-probe', 409, i18n.t('machines.doorProbe.hopperOpenUnavailable'));
            }
        };
        try {
            guard();
            // Python owns completed commands and hardware failures; report only client failures here.
            return await request<DoorProbeResult>(
                '/door-probe',
                {
                    method: 'POST',
                    body: JSON.stringify({
                        action,
                        ...(options?.connectionEpoch != null ? { connection_epoch: options.connectionEpoch } : {}),
                        ...(options?.connectionEpoch != null && options.automatic ? { automatic: true } : {}),
                    }),
                    signal: options?.signal,
                },
                DEFAULT_TIMEOUT_MS,
                false,
                () => {
                    guard();
                    options?.beforeDispatch?.();
                },
            );
        } catch (error) {
            if (isSidecarHttpError(error)) {
                error.sentryReported = reportSidecarFailure('/door-probe', 'POST', error.status, action);
            } else {
                try {
                    captureActionable(error, { tags: { feature: 'w60a-door-probe', action } });
                } catch {
                    // A reporting failure must not replace the original request error.
                }
            }
            throw error;
        }
    },

    /** Facts for the sidecar's shadow door judgment. Not a command; a failure is the caller's to drop, unreported. */
    doorShadow: (context: DoorShadowContext) =>
        request<{ ok: boolean }>(
            '/door-shadow',
            { method: 'POST', body: JSON.stringify(context) },
            DEFAULT_TIMEOUT_MS,
            false,
        ),

    setTemperatureSetpoint: (sv: number, connectionEpoch: number) =>
        request<{ ok: boolean; sv: number }>('/temperature-setpoint', {
            method: 'POST',
            body: JSON.stringify({ sv, connection_epoch: connectionEpoch }),
        }),

    setControl: (cmd: Partial<Record<'heater' | 'fan' | 'drum', number>>, retry?: { connectionEpoch: number }) =>
        request<{ ok: boolean; applied: Partial<Record<'heater' | 'fan' | 'drum', number>> }>('/control', {
            method: 'POST',
            body: JSON.stringify(retry ? { ...cmd, retry_epoch: retry.connectionEpoch } : cmd),
        }),

    getSerialPorts: () => request<SerialPort[]>('/serial-ports'),

    /** TCP port probe on LAN /24. protocol: s7 | modbus_tcp | kaleido | probat_ws */
    scanNetwork: (protocol: string) =>
        request<NetworkHost[]>(
            `/scan-network?protocol=${encodeURIComponent(protocol)}`,
            undefined,
            SCAN_NETWORK_TIMEOUT_MS,
        ),
};
