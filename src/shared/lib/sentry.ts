/**
 * 프론트엔드 Sentry 단일 통합 지점.
 *
 * - 초기화는 이 모듈 import 시점의 side effect다. main.tsx가 App보다 먼저 이 모듈을
 *   import하므로 App 트리 평가 전에 SDK가 준비된다.
 * - PROD는 자동 활성, DEV는 `VITE_SENTRY_SMOKE=true|1`일 때만 활성 (실수로 개발 이벤트가
 *   프로덕션 프로젝트로 나가는 것을 막는다 — 사이드카/Rust와 같은 정책).
 * - window.onerror / unhandledrejection은 SDK 기본 global handler가 이미 잡는다. 수동 등록 금지.
 * - 앱 내 ErrorBoundary는 캡처하지 않는다. React 19 root 핸들러(reactRootOptions)가 유일한 경로다.
 */
import * as Sentry from '@sentry/react';
import {
    AUTO_DETECTION_ATTACHMENT,
    autoDetectionRecording,
    clearAutoDetectionCapture,
    probableAutoDetectionMiss,
} from './autoDetectionCapture';
import { reportEnvironmentDaily } from './environmentReport';
import { isOpaqueNetworkMessage } from './errorMessage';
import { mapServerBatchGateError } from './features/plan-matrix';
import { httpStatusOf, isClientSqlStateWarning, isDeterministicClientError, isExpectedRefusal } from './httpStatus';
import { machineEnvironmentContext } from './machineEnvironmentDiagnostics';
import { OPTIMISTIC_ID_REFUSED_CODE } from './optimistic-id';

// DSN은 클라이언트 공개값 (Rust/사이드카도 동일하게 하드코딩) — 빌드 시크릿 의존 제거
// 기존 DSN (나중에 되돌릴 예정): const SENTRY_DSN = 'https://a7ad70395dfd0d01e1a94e04fdf4e0e1@o4511400846884864.ingest.us.sentry.io/4511400857042944';
const SENTRY_DSN = 'https://6f481b2630095f691ca8bc2464ef5a46@o4512570121191424.ingest.us.sentry.io/4512570137182208';

const smoke = import.meta.env.VITE_SENTRY_SMOKE;
/** PROD는 자동, DEV는 스모크 opt-in. 커스텀 React 핸들러 설치 여부도 이 값에 따른다. */
export const isSentryEnabled = import.meta.env.PROD || smoke === 'true' || smoke === '1';

const REDACTED = '[redacted]';
const SENSITIVE_KEY = /password|token|secret|authorization|cookie/i;
/** 값 자체가 식별정보인 키 — 로스터 연결 대상과 원본 쿼리 문자열. */
const REDACTED_KEYS = new Set(['host', 'comport', 'serial', 'path', 'query_string']);
// ponytail: 순환 참조 방어를 WeakSet 대신 깊이 제한으로 처리한다. 천장은 5단계 이하만
// 보존된다는 점 — 더 깊은 컨텍스트가 필요해지면 방문 집합으로 교체.
const MAX_DEPTH = 5;

// URL 쿼리는 통째로 지운다. 문자열/JSON 구분자에서 멈춰야 뒤따르는 본문이 함께 잘리지 않는다.
const URL_QUERY = /(https?:\/\/[^\s?]+)\?[^\s"'<>)\]},;]*/gi;
// `key=value` / `"key":"value"` 형태의 비밀·연결정보. Bearer/Basic 접두는 값에 포함해 함께 지운다.
// 키 앞을 고정하지 않아 `access_token=…`처럼 접두사가 붙은 형태도 잡힌다.
const SENSITIVE_ASSIGNMENT =
    /(password|token|secret|authorization|cookie|host|comport|serial|path)(["']?\s*[=:]\s*["']?)(?:(?:bearer|basic|token)\s+)?[^\s"',;)}\]&]+/gi;
// Windows 사용자 이름은 공백을 가질 수 있어, 다음 `\`가 뒤따를 때만 공백을 넘어 지운다.
// `\\` 이스케이프(JSON·Debug 문자열)와 모든 드라이브 문자를 받는다.
const HOME_PATH =
    /(?:\/(?:Users|home)\/[^\s/]+(?:\/[^\s"'<>)\]},;]*)*|[a-z]:\\\\?Users\\\\?(?:[^\\\s"']+(?: [^\\\s"']+)*(?=\\)|[^\\\s]+)(?:\\[^\\\s"'<>)\]},;]*)*)/gi;
const IPV4_PORT = /\b(?:\d{1,3}\.){3}\d{1,3}(?::\d{1,5})?\b/g;

export const scrubText = (value: string) =>
    value
        .replace(URL_QUERY, `$1?${REDACTED}`)
        // 경로가 먼저 — `path:` 값은 공백에서 멈춰 홈 접두만 지우고 이름 뒷부분을 남긴다.
        .replace(HOME_PATH, REDACTED)
        .replace(SENSITIVE_ASSIGNMENT, (_match, key: string, separator: string) => `${key}${separator}${REDACTED}`)
        .replace(IPV4_PORT, REDACTED);

export const scrubSensitive = (value: unknown, depth = 0): unknown => {
    if (typeof value === 'string') return scrubText(value);
    if (!value || typeof value !== 'object') return value;
    if (depth >= MAX_DEPTH) return REDACTED;
    if (Array.isArray(value)) return value.map((item) => scrubSensitive(item, depth + 1));

    const scrubbed: Record<string, unknown> = {};
    for (const [key, item] of Object.entries(value)) {
        scrubbed[key] =
            SENSITIVE_KEY.test(key) || REDACTED_KEYS.has(key.toLowerCase())
                ? REDACTED
                : scrubSensitive(item, depth + 1);
    }
    return scrubbed;
};

/**
 * 클라이언트가 기대한 거절. HTTP 4xx와 같은 자리의 PostgREST 플랜 게이트
 * (`read_only_plan` 등) — supabase-js 오류에는 status가 없어서 httpStatusOf만으로는 안 잡힌다.
 * React Query 재시도와 Sentry 필터가 같은 판정을 쓴다.
 */
export const isClientRefusal = (error: unknown): boolean => {
    if ((error as { name?: unknown } | null | undefined)?.name === 'BatchLimitError') return true;
    if (mapServerBatchGateError(error)) return true;
    // PostgREST often omits `status` and only sets SQLSTATE `code` (measured 42703).
    if (isDeterministicClientError(error)) return true;
    const status = httpStatusOf(error);
    if (status === undefined || status < 400 || status >= 500) return false;
    // SidecarHttpError.status is for UI only — pre-#771 plain Error had no status and queries retried 4xx.
    if ((error as { name?: unknown }).name === 'SidecarHttpError') return false;
    return true;
};

/** Query retry: skip deterministic client/PostgREST failures; still retry transport and 5xx. */
export const retryUnlessClientRefusal = (failureCount: number, error: unknown): boolean =>
    !isClientRefusal(error) && failureCount < 2;

const errorText = (error: unknown): string => {
    if (typeof error === 'string') return error;
    if (error instanceof Error) return `${error.name}: ${error.message}`;
    if (error && typeof error === 'object') {
        const o = error as { name?: unknown; message?: unknown; details?: unknown };
        return [o.name, o.message, o.details].filter((v): v is string => typeof v === 'string').join(' ');
    }
    return '';
};

/** Updater/reqwest 전송 실패. UI 스니펫 목록과 별개 — 토스트 문구를 바꾸지 않는다. */
const UPDATER_NETWORK = /error sending request for url/i;
/** 제거된 plugin:dialog|confirm 호출. ACL 수정이 아니라 클라이언트 노이즈다. */
const TAURI_ACL_NOISE = /not allowed by acl/i;

const isExpectedNoise = (error: unknown): boolean => {
    const text = errorText(error);
    if (!text.trim()) return false;
    return isOpaqueNetworkMessage(text) || UPDATER_NETWORK.test(text) || TAURI_ACL_NOISE.test(text);
};

/**
 * 조치 가능한 오류만 이슈로 남긴다. 기본은 capture이고, 사용자가 취소한 요청(AbortError),
 * 클라이언트 4xx(인증/권한/검증 — 서버 로그로 다룬다), 일시적 전송 실패, 예상된 Tauri ACL
 * 거절은 제외한다. 429는 예외: 레이트 리밋은 우리가 손봐야 하는 운영 문제다.
 */
/** network, 502, and 4xx except 401/429 are not actionable (matches connect/startRoast reporting). */
export const isActionableSidecarHttpStatus = (status: number | string | undefined): boolean => {
    if (status === undefined) return true;
    if (status === 'network' || status === 502) return false;
    if (typeof status === 'number' && status >= 400 && status < 500 && status !== 401 && status !== 429) {
        return false;
    }
    return true;
};

const sidecarHttpStatusOf = (error: unknown): number | string | undefined => {
    if ((error as { name?: unknown } | null | undefined)?.name !== 'SidecarHttpError') return undefined;
    const sidecar = error as { status?: number | string };
    return sidecar.status ?? httpStatusOf(error);
};

const isOptimisticIdRefusal = (error: unknown): boolean => {
    if (error instanceof Error && error.name === 'OptimisticIdRefusedError') return true;
    if (error && typeof error === 'object') {
        const code = (error as { code?: unknown }).code;
        return code === OPTIMISTIC_ID_REFUSED_CODE;
    }
    return false;
};

export const isActionableError = (error: unknown): boolean => {
    if (isOptimisticIdRefusal(error)) return false;
    if ((error as { name?: unknown } | null | undefined)?.name === 'AbortError') return false;
    const sidecarStatus = sidecarHttpStatusOf(error);
    if (sidecarStatus !== undefined) return isActionableSidecarHttpStatus(sidecarStatus);
    if (isExpectedRefusal(error)) return httpStatusOf(error) === 429;
    if (isExpectedNoise(error)) return false;
    return true;
};

export { isExpectedRefusal } from './httpStatus';

const isSupabasePlainObject = (error: unknown): error is { code: string; message: string } => {
    if (!error || typeof error !== 'object' || error instanceof Error) return false;
    const o = error as { code?: unknown; message?: unknown; details?: unknown; hint?: unknown };
    return typeof o.code === 'string' && typeof o.message === 'string' && ('details' in o || 'hint' in o);
};

export class SupabaseError extends Error {
    readonly code: string;

    constructor(message: string, code: string) {
        super(message);
        this.name = 'SupabaseError';
        this.code = code;
    }
}

export const normalizeSupabaseError = (error: unknown): unknown => {
    if (!isSupabasePlainObject(error)) return error;
    return new SupabaseError(error.message, error.code);
};

const dbCodeOf = (error: unknown): string | undefined => {
    if (error instanceof SupabaseError) return error.code;
    if (error && typeof error === 'object') {
        const code = (error as { code?: unknown }).code;
        if (typeof code === 'string' && code.length > 0) return code;
    }
    return undefined;
};

export type CaptureActionableOptions = {
    tags?: Record<string, string>;
    level?: Sentry.SeverityLevel;
    fingerprint?: string[];
    extra?: Record<string, unknown>;
};

const isStructuredCaptureOptions = (value: Record<string, unknown>): boolean =>
    'tags' in value || 'level' in value || 'fingerprint' in value || 'extra' in value;

const promoteContextTags = (ctx: Record<string, unknown>, tags: Record<string, string>) => {
    for (const key of ['feature', 'rpc', 'table'] as const) {
        if (typeof ctx[key] === 'string') tags[key] = ctx[key];
    }
};

const contextExtra = (ctx: Record<string, unknown>): Record<string, unknown> | undefined => {
    const extra: Record<string, unknown> = {};
    for (const [key, value] of Object.entries(ctx)) {
        if (key === 'feature' || key === 'rpc' || key === 'table') continue;
        extra[key] = value;
    }
    return Object.keys(extra).length > 0 ? extra : undefined;
};

export const tagsFromQueryMeta = (meta: Record<string, unknown> | undefined): Record<string, string> => {
    const tags: Record<string, string> = {};
    if (typeof meta?.feature === 'string') tags.feature = meta.feature;
    if (typeof meta?.rpc === 'string') tags.rpc = meta.rpc;
    if (typeof meta?.table === 'string') tags.table = meta.table;
    return tags;
};

const QUERY_KEY_ROOT_TAGS: Record<string, { rpc?: string; table?: string }> = {
    'bean-stock-events': { table: 'bean_stock_events' },
    'bean-stock-summary': { rpc: 'get_bean_stock_summary' },
    'bean-stock-summaries': { rpc: 'get_user_stock_summaries' },
    'bean-purchase-costs': { table: 'bean_stock_events' },
};

/** Fallback when a query has no meta — infer rpc/table from the first queryKey segment. */
export const tagsFromQueryKey = (queryKey: readonly unknown[]): Record<string, string> => {
    const root = typeof queryKey[0] === 'string' ? queryKey[0] : undefined;
    const mapping = root ? QUERY_KEY_ROOT_TAGS[root] : undefined;
    if (!mapping) return {};
    const tags: Record<string, string> = {};
    if (mapping.rpc) tags.rpc = mapping.rpc;
    if (mapping.table) tags.table = mapping.table;
    return tags;
};

export const mergeQueryErrorTags = (
    meta: Record<string, unknown> | undefined,
    queryKey: readonly unknown[],
): Record<string, string> => ({ ...tagsFromQueryKey(queryKey), ...tagsFromQueryMeta(meta) });

const supabaseFingerprint = (code: string, tags: Record<string, string>): string[] => [
    'supabase',
    code,
    tags.rpc ?? tags.table ?? tags.feature ?? 'unknown',
];

/** Same fingerprint at most once per window; Sentry bills per event (#1314). Matches the sidecar window. */
export const DUPLICATE_WINDOW_MS = 10 * 60_000;
const DUPLICATE_MAX_KEYS = 512;
const duplicateWindow = new Map<string, { sentAt: number; suppressed: number }>();

/** @internal vitest — module-level window must not leak across cases */
export const resetDuplicateWindowForTests = () => duplicateWindow.clear();

const withoutDigits = (value: string | undefined) => (value ?? '').replace(/\d+/g, '#').slice(0, 200);

const duplicateKey = (event: Sentry.ErrorEvent): string => {
    if (event.fingerprint?.length && !(event.fingerprint.length === 1 && event.fingerprint[0] === '{{ default }}')) {
        return ['fingerprint', ...event.fingerprint].join('\u001f');
    }
    const values = event.exception?.values ?? [];
    const exception = values[values.length - 1];
    if (exception) return ['exception', exception.type ?? '', withoutDigits(exception.value)].join('\u001f');
    return ['message', withoutDigits(event.message)].join('\u001f');
};

/** Returns the count suppressed since the last send, or null to drop this event. */
const admitDuplicate = (key: string): number | null => {
    // Monotonic: a wall clock moved backward must not stretch the window.
    const now = performance.now();
    const entry = duplicateWindow.get(key);
    if (entry && now - entry.sentAt < DUPLICATE_WINDOW_MS) {
        entry.suppressed += 1;
        return null;
    }
    duplicateWindow.delete(key);
    duplicateWindow.set(key, { sentAt: now, suppressed: 0 });
    if (duplicateWindow.size > DUPLICATE_MAX_KEYS) {
        const oldest = duplicateWindow.keys().next().value;
        if (oldest !== undefined) duplicateWindow.delete(oldest);
    }
    return entry?.suppressed ?? 0;
};

const beforeSend = (event: Sentry.ErrorEvent, hint: Sentry.EventHint): Sentry.ErrorEvent | null => {
    if (!isActionableError(hint.originalException ?? event.exception?.values?.[0]?.value ?? event.message)) {
        return null;
    }
    const suppressed = admitDuplicate(duplicateKey(event));
    if (suppressed === null) return null;
    if (suppressed > 0) {
        event.extra = {
            ...event.extra,
            duplicates_suppressed: suppressed,
            duplicate_window_s: DUPLICATE_WINDOW_MS / 1000,
        };
    }
    if (event.message) event.message = scrubText(event.message);
    for (const exception of event.exception?.values ?? []) {
        if (exception.value) exception.value = scrubText(exception.value);
    }
    if (event.extra) event.extra = scrubSensitive(event.extra) as typeof event.extra;
    if (event.contexts) event.contexts = scrubSensitive(event.contexts) as typeof event.contexts;
    if (event.request) event.request = scrubSensitive(event.request) as typeof event.request;
    if (event.breadcrumbs) event.breadcrumbs = scrubSensitive(event.breadcrumbs) as typeof event.breadcrumbs;
    return event;
};

const beforeBreadcrumb = (breadcrumb: Sentry.Breadcrumb): Sentry.Breadcrumb | null => {
    if (breadcrumb.message) breadcrumb.message = scrubText(breadcrumb.message);
    if (breadcrumb.data) breadcrumb.data = scrubSensitive(breadcrumb.data) as typeof breadcrumb.data;
    return breadcrumb;
};

export const buildSentryOptions = () =>
    ({
        dsn: SENTRY_DSN,
        environment: import.meta.env.PROD ? 'production' : 'development',
        release: `first-crack@${__APP_VERSION__}`,
        integrations: [Sentry.browserTracingIntegration()],
        tracesSampleRate: 0.1,
        initialScope: { tags: { runtime: 'webview' } },
        beforeSend,
        beforeBreadcrumb,
    }) satisfies Sentry.BrowserOptions;

/**
 * ReactDOM.createRoot에 넘길 React 19 오류 핸들러.
 *
 * Sentry가 꺼져 있으면 undefined를 반환한다 — 커스텀 핸들러를 넘기는 순간 React의 기본 콘솔
 * 리포팅이 사라져서, 비활성 개발 환경에서 렌더 오류가 조용히 묻힌다.
 * caught/recoverable은 React가 복구한 오류이므로 콜백을 넘겨 mechanism.handled=true로 보고한다
 * (SDK가 콜백 유무로 handled를 판단한다). uncaught는 콜백 없이 handled=false로 남긴다.
 */
export const reactRootOptions = (onHandled?: (error: unknown) => void) => {
    if (!isSentryEnabled) return undefined;
    const handled = Sentry.reactErrorHandler((error) => onHandled?.(error));
    return {
        onUncaughtError: Sentry.reactErrorHandler(),
        onCaughtError: handled,
        onRecoverableError: handled,
    };
};

/** Sidecar HTTP failures already reported with a fixed message — skip duplicate capture. */
export const isSidecarSentryReported = (error: unknown): boolean =>
    Boolean(error && typeof error === 'object' && (error as { sentryReported?: unknown }).sentryReported === true);

/** Sidecar already reported (or 502 hardware path) — callers must not double-capture. */
export const shouldSkipSidecarLoggerCapture = (error: unknown): boolean => {
    if (isSidecarSentryReported(error)) return true;
    if (error && typeof error === 'object' && (error as { name?: unknown }).name === 'SidecarHttpError') {
        const sidecar = error as { status?: unknown; sentryReported?: unknown };
        return sidecar.sentryReported === true || sidecar.status === 502 || sidecar.status === 400;
    }
    return false;
};

/** 조치 가능한 오류만 Sentry로 보낸다. SDK 미초기화(DEV 기본)면 no-op. */
export const captureActionable = (error: unknown, context?: CaptureActionableOptions | Record<string, unknown>) => {
    if (isSidecarSentryReported(error)) return;
    const normalized = normalizeSupabaseError(error);
    if (!isActionableError(normalized)) return;

    let tags: Record<string, string> = {};
    let level: Sentry.SeverityLevel | undefined;
    let fingerprint: string[] | undefined;
    let extra: Record<string, unknown> | undefined;

    if (context && typeof context === 'object') {
        if (isStructuredCaptureOptions(context as Record<string, unknown>)) {
            const opts = context as CaptureActionableOptions;
            tags = { ...(opts.tags ?? {}) };
            level = opts.level;
            fingerprint = opts.fingerprint;
            extra = opts.extra;
        } else {
            const ctx = context as Record<string, unknown>;
            promoteContextTags(ctx, tags);
            extra = contextExtra(ctx);
        }
    }

    const code = dbCodeOf(normalized);
    if (code) tags['db.code'] = code;
    if (!level && isClientSqlStateWarning(normalized)) level = 'warning';
    if (!fingerprint && code) fingerprint = supabaseFingerprint(code, tags);

    const toCapture =
        normalized instanceof SupabaseError && normalized.code.startsWith('22')
            ? new SupabaseError(
                  tags.rpc
                      ? `SupabaseError ${normalized.code} ${tags.rpc}`
                      : tags.table
                        ? `SupabaseError ${normalized.code} ${tags.table}`
                        : `SupabaseError ${normalized.code}`,
                  normalized.code,
              )
            : normalized;

    const hint: NonNullable<Parameters<typeof Sentry.captureException>[1]> = {};
    if (extra) hint.extra = extra;
    if (Object.keys(tags).length > 0) hint.tags = tags;
    if (level) hint.level = level;
    if (fingerprint) hint.fingerprint = fingerprint;

    // 스크러빙은 beforeSend 한 곳에서만 — 중복 정책 금지.
    Sentry.captureException(toCapture, Object.keys(hint).length > 0 ? hint : undefined);
};

export const reportReactQueryError = (error: Error, meta?: Record<string, unknown>, queryKey?: readonly unknown[]) => {
    if (shouldSkipSidecarLoggerCapture(error)) return;
    const tags = queryKey ? mergeQueryErrorTags(meta, queryKey) : tagsFromQueryMeta(meta);
    captureActionable(error, { tags });
};

const sidecarFailureReportAt = new Map<string, number>();
const SIDECAR_FAILURE_REPORT_MS = 60_000;

/** @internal vitest */
export const resetSidecarFailureRateLimitForTests = () => sidecarFailureReportAt.clear();

export const captureSidecarRequestFailure = (input: {
    route: string;
    method: string;
    status: number | 'network' | 'timeout';
    action?: string;
}) => {
    const rateKey = `${input.route}:${input.status}:${input.action ?? ''}`;
    const now = Date.now();
    const last = sidecarFailureReportAt.get(rateKey) ?? 0;
    if (now - last < SIDECAR_FAILURE_REPORT_MS) return;
    sidecarFailureReportAt.set(rateKey, now);
    Sentry.captureMessage('sidecar request failed', {
        contexts: { machine_environment: machineEnvironmentContext() },
        level: 'error',
        fingerprint: ['sidecar', input.route, String(input.status), ...(input.action ? [input.action] : [])],
        tags: {
            feature: 'sidecar',
            'sidecar.route': input.route,
            'http.status': String(input.status),
            method: input.method,
            ...(input.action ? { action: input.action } : {}),
        },
    });
};

/** One terminal readiness failure per outage; the shared readiness wait owns dedupe. */
export const captureSidecarReadinessFailure = (input: {
    episode: number;
    attempts: number;
    elapsedMs: number;
    previouslyReady: boolean;
    status: number | 'network' | 'timeout' | 'unknown';
    errorType: string;
}) => {
    // A stable fingerprint groups outages; distinct messages prevent SDK Dedupe dropping a later outage.
    Sentry.captureMessage(`sidecar readiness failed (episode ${input.episode})`, {
        contexts: { machine_environment: machineEnvironmentContext() },
        level: 'error',
        fingerprint: ['sidecar-readiness', String(input.status), String(input.previouslyReady)],
        tags: { feature: 'sidecar', 'sidecar.route': '/status', 'http.status': String(input.status) },
        extra: {
            episode: input.episode,
            attempts: input.attempts,
            elapsed_ms: input.elapsedMs,
            previously_ready: input.previouslyReady,
            error_type: input.errorType,
        },
    });
};

export type HeaterDeliveryOutcome = 'recovered' | 'exhausted' | 'cancelled' | 'retry_unavailable';

/** One outcome after a failed heater delivery, separate from the original hardware error. */
export const captureHeaterDeliveryResult = (input: {
    origin?: 'manual' | 'replay';
    outcome: HeaterDeliveryOutcome;
    target: number;
    attempts: number;
    lastApplied: number | null;
    elapsedMs: number;
    sessionId?: string | null;
    connectionEpoch?: number;
}) => {
    try {
        const origin = input.origin ?? 'replay';
        Sentry.captureMessage(`${origin} heater delivery result (${crypto.randomUUID()})`, {
            level: 'info',
            fingerprint: [
                origin === 'replay' ? 'replay-delivery-result' : 'manual-heater-delivery-result',
                input.outcome,
            ],
            tags: {
                feature: 'machine-control',
                event: origin === 'replay' ? 'replay_delivery_result' : 'manual_heater_delivery_result',
                origin,
                role: 'heater',
                outcome: input.outcome,
            },
            extra: {
                target: input.target,
                attempts: input.attempts,
                last_applied: input.lastApplied,
                elapsed_ms: input.elapsedMs,
                session_id: input.sessionId,
                connection_epoch: input.connectionEpoch,
            },
        });
    } catch {
        // Reporting must not affect delivery, cancellation, or the next command.
    }
};

export type AutoDetectionDiagnostic = {
    kind: 'charge' | 'drop';
    action: 'blocked' | 'armed' | 'reset' | 'fired';
    reason:
        | 'disabled'
        | 'phase'
        | 'disconnected'
        | 'reconnecting'
        | 'already_fired'
        | 'cooldown'
        | 'machine_signal_high'
        | 'command_pending'
        | 'start_minute'
        | 'invalid_sample'
        | 'collecting'
        | 'machine_signal'
        | 'temperature'
        | 'link_changed'
        | 'phase_changed'
        | 'configuration'
        | 'manual'
        | 'rearm'
        | 'recovery_hold'
        | 'recovery_ready'
        | 'reset'
        | 'candidate_armed'
        | 'rebound'
        | 'sample_gap'
        | 'repeated_sample'
        | 'burst_sample'
        | 'spike';
    phase: string;
    source?: 'machine_signal' | 'temperature';
    mode?: 'standard' | 'sensitive';
    poll_ms?: number;
    sample_age_ms?: number | null;
    sample_gap_ms?: number | null;
    quality?: string | null;
    elapsed_s?: number;
    start_minute?: number;
    auto_status?: 'absent' | 'unread' | 'high' | 'low';
    onset_lag_ms?: number;
};

const autoDetectionHistory: (AutoDetectionDiagnostic & { at: number })[] = [];
const blockedSignalReportAt = new Map<string, number>();
const rawCaptureReportAt = new Map<'charge' | 'drop', number>();
export const clearAutoDetectionDiagnostics = () => {
    autoDetectionHistory.length = 0;
    blockedSignalReportAt.clear();
    rawCaptureReportAt.clear();
    clearAutoDetectionCapture();
};

const withAutoDetectionRecording = (kind: 'charge' | 'drop', report: (summary: Record<string, unknown>) => void) => {
    const previous = rawCaptureReportAt.get(kind);
    const recording = previous == null || performance.now() - previous >= 60_000 ? autoDetectionRecording() : null;
    Sentry.withScope((scope) => {
        const summary: Record<string, unknown> = {};
        if (recording) {
            rawCaptureReportAt.set(kind, performance.now());
            scope.addAttachment({
                filename: AUTO_DETECTION_ATTACHMENT,
                contentType: 'application/json',
                data: JSON.stringify(recording),
            });
            summary.auto_detection_capture = {
                version: recording.version,
                rows: recording.rows.length,
                duration_ms: recording.rows[recording.rows.length - 1]?.[0] ?? 0,
                clipped: recording.clipped,
            };
        }
        report(summary);
    });
};

/** Explicit operator fallback only; automatic and door-command Drop paths never call this. */
export const captureAutoDetectionManualFallback = (kind: 'charge' | 'drop') => {
    try {
        const recent = autoDetectionHistory.filter(
            (entry) => entry.kind === kind && performance.now() - entry.at <= 30_000,
        );
        const lastDecision = [...recent]
            .reverse()
            .find((entry) => entry.action === 'blocked' || entry.action === 'armed');
        if (
            lastDecision?.action === 'blocked' &&
            [
                'disabled',
                'phase',
                'already_fired',
                'cooldown',
                'machine_signal_high',
                'command_pending',
                'start_minute',
            ].includes(lastDecision.reason)
        )
            return;
        const candidate = recent.some((entry) => entry.reason === 'candidate_armed' || entry.reason === 'rebound');
        if (recent.some((entry) => entry.action === 'fired') || !probableAutoDetectionMiss(kind, candidate)) return;
        const previous = rawCaptureReportAt.get(kind);
        if (previous != null && performance.now() - previous < 60_000) return;
        withAutoDetectionRecording(kind, (summary) => {
            if (!summary.auto_detection_capture) return;
            Sentry.captureMessage(`automatic ${kind} manual fallback (${crypto.randomUUID()})`, {
                level: 'warning',
                fingerprint: ['auto-detection-missed', kind, 'manual_fallback'],
                tags: { feature: 'auto-detection', event: 'auto_detection_missed', kind, reason: 'manual_fallback' },
                contexts: { machine_environment: machineEnvironmentContext() },
                extra: { reason: 'manual_fallback', recent_auto_detection: recentAutoDetection(), ...summary },
            });
        });
    } catch {
        /* Diagnostics cannot affect the operator's action. */
    }
};
const recentAutoDetection = () =>
    autoDetectionHistory
        .filter((entry) => performance.now() - entry.at <= 60_000)
        .map(({ at, ...entry }) => ({ ...entry, age_ms: Math.max(0, performance.now() - at) }));

/** Transitions only; polling and successful detections never create issues. */
export const recordAutoDetection = (input: AutoDetectionDiagnostic, blockedSignal = false) => {
    try {
        autoDetectionHistory.push({ ...input, at: performance.now() });
        if (autoDetectionHistory.length > 20) autoDetectionHistory.shift();
        Sentry.addBreadcrumb({
            category: 'auto-detection',
            message: `${input.kind}:${input.action}:${input.reason}`,
            data: input,
        });
        const key = `${input.kind}:${input.reason}`;
        const previousReport = blockedSignalReportAt.get(key);
        if (
            blockedSignal &&
            input.reason !== 'disabled' &&
            input.reason !== 'phase' &&
            (previousReport == null || performance.now() - previousReport >= 60_000)
        ) {
            blockedSignalReportAt.set(key, performance.now());
            withAutoDetectionRecording(input.kind, (summary) =>
                Sentry.captureMessage(`automatic ${input.kind} signal blocked (${crypto.randomUUID()})`, {
                    level: 'info',
                    fingerprint: ['auto-detection-blocked', input.kind, input.reason],
                    tags: {
                        feature: 'auto-detection',
                        event: 'auto_detection_blocked',
                        kind: input.kind,
                        reason: input.reason,
                    },
                    contexts: { machine_environment: machineEnvironmentContext() },
                    extra: { ...input, recent_auto_detection: recentAutoDetection(), ...summary },
                }),
            );
        }
    } catch {
        // Diagnostics must not interrupt detection or machine polling.
    }
};

/** The UI fault is independently observable even when no exception follows it. */
export const captureMachineLinkIncident = (input: {
    incident: string;
    sidecar_incident_id?: string;
    outcome: 'opened' | 'recovered' | 'user_disconnect' | 'connect_failed';
    source: 'active_roast' | 'machines';
    reason: string;
    phase: string;
    elapsed_ms: number;
    last_healthy_age_ms: number | null;
    consecutive: number;
    counts: Partial<
        Record<
            | 'valid'
            | 'stale'
            | 'retransmit'
            | 'null'
            | 'spike'
            | 'poll_error'
            | 'reconnecting'
            | 'disconnected'
            | 'status',
            number
        >
    >;
}) => {
    try {
        Sentry.captureMessage(`machine link ${input.outcome} (${crypto.randomUUID()})`, {
            level: input.outcome === 'opened' ? 'warning' : 'info',
            fingerprint: ['machine-link-incident', input.outcome, input.reason],
            tags: {
                feature: 'machine-connection',
                event: 'machine_link_incident',
                outcome: input.outcome,
                reason: input.reason,
                phase: input.phase,
            },
            extra: { ...input, recent_auto_detection: recentAutoDetection() },
            contexts: { machine_environment: machineEnvironmentContext() },
        });
    } catch {
        // A reporting failure must never hide the operator notice.
    }
};

const classOnlyCaptureError = (error: unknown): Error => {
    const name = error instanceof Error ? error.name : 'Error';
    const reported = new Error(name);
    reported.name = name;
    return reported;
};

export const captureRoastingImportFailure = (
    error: unknown,
    input: {
        product: string;
        stage: 'graph' | 'machines';
        counts: { selected: number; pending: number; updates: number };
    },
) => {
    captureActionable(classOnlyCaptureError(error), {
        level: 'error',
        fingerprint: ['roasting-import', input.product, input.stage],
        tags: { feature: 'roasting-import', product: input.product, stage: input.stage },
        extra: input.counts,
    });
};

const IMPORT_SCAN_REASONS = new Set([
    'platform',
    'settings-files',
    'settings-unreadable',
    'settings-changed',
    'database-files',
    'database-unreadable',
    'database-changed',
    'database-format',
    'size-limit',
    'record-limit',
    'value-limit',
    'table-compression',
    'record-type',
    'manifest-tag',
]);

const reportedImportScans = new Set<string>();

/** @internal vitest — module-level dedupe must not leak across cases */
export const resetRoastingImportScanDedupeForTests = () => reportedImportScans.clear();

const safeSourceVersion = (version: string | null | undefined): string => {
    if (!version || !/^[\w.-]{1,32}$/.test(version)) return 'other';
    return version;
};

/** Once per app session per product+reason for unreadable/unsupported import scans. */
export const observeRoastingImportScan = (snapshot: {
    status: string;
    reason?: string;
    source: { product: string; version?: string | null };
}) => {
    if (snapshot.status !== 'unreadable' && snapshot.status !== 'unsupported') return;
    if (snapshot.status === 'unsupported' && snapshot.reason === 'platform') return;
    const reasonRaw = snapshot.reason ?? '';
    const dedupeKey = `${snapshot.source.product}:${snapshot.status}:${reasonRaw}`;
    if (reportedImportScans.has(dedupeKey)) return;
    reportedImportScans.add(dedupeKey);

    const reason = IMPORT_SCAN_REASONS.has(reasonRaw) ? reasonRaw : 'other';
    const level = snapshot.status === 'unreadable' ? 'warning' : 'info';
    Sentry.captureMessage('roasting import scan', {
        level,
        fingerprint: ['roasting-import-scan', snapshot.source.product, snapshot.status, reason],
        tags: {
            feature: 'roasting-import',
            product: snapshot.source.product,
            status: snapshot.status,
            reason,
            'source.version': safeSourceVersion(snapshot.source.version ?? null),
        },
    });
};

export const reportTsvRestoreDroppedRows = (droppedRows: number) => {
    if (droppedRows <= 0) return;
    Sentry.addBreadcrumb({
        category: 'tsv-restore',
        message: 'extra readings dropped',
        data: { dropped_rows: droppedRows },
    });
    Sentry.captureMessage('tsv restore dropped extra readings', {
        level: 'warning',
        fingerprint: ['tsv-restore'],
        tags: { feature: 'tsv-restore' },
        extra: { dropped_rows: droppedRows },
    });
};

/** 사용자 식별은 id만. workspace는 태그(검색)와 컨텍스트(가독성) 양쪽에 남긴다. */
let diagnosticIdentity: { userId?: string | null; workspaceId?: string | null } = {};
export const setSentryIdentity = (userId?: string | null, workspaceId?: string | null) => {
    if (diagnosticIdentity.userId !== userId || diagnosticIdentity.workspaceId !== workspaceId) {
        clearAutoDetectionDiagnostics();
        diagnosticIdentity = { userId, workspaceId };
    }
    Sentry.setUser(userId ? { id: userId } : null);
    // After the user is known, so the daily environment event is attributable.
    if (userId && isSentryEnabled) void reportEnvironmentDaily();
    Sentry.setTag('workspace.id', workspaceId ?? undefined);
    Sentry.setContext('workspace', workspaceId ? { id: workspaceId } : null);
};

/** The sidecar reports machine failures itself; it gets the same ids on each connect. */
export const sidecarSentryIdentity = () => ({
    user_id: diagnosticIdentity.userId ?? null,
    workspace_id: diagnosticIdentity.workspaceId ?? null,
});

// 테스트에서는 개발자 로컬 env(.env의 스모크 플래그 등)로 실 SDK가 켜지지 않게 막는다.
if (isSentryEnabled && import.meta.env.MODE !== 'test') Sentry.init(buildSentryOptions());
