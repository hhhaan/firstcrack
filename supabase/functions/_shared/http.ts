/**
 * Request deadlines for Edge Function network calls (docs/agent/network-resilience.md).
 *
 * A deadline is a hang detector, not a latency target: the function may run far from the platform
 * it calls and from the single-region database, so every value leaves room for a slow healthy link.
 * Keep `withRetry` attempts × deadline + waits inside the caller's budget (order-sync: 90 s, the
 * Edge runtime: 150 s). A timeout rejects the attempt; `withRetry` does not replay rejections, so a
 * write that timed out is never sent twice by this layer.
 *
 * No Deno / npm imports — vitest must be able to load this file.
 */

/** One sales-channel API attempt (Cafe24, Naver, Shopify). Up to 4 attempts + 6 s waits ≈ 66 s. */
export const PLATFORM_API_TIMEOUT_MS = 15_000;
/**
 * OAuth code exchange and refresh grants. Never retried: Cafe24 revokes the old refresh token the
 * moment it mints a new one, so a grant aborted after issuance cannot be replayed. Long, so an abort
 * means a dead connection rather than a slow one.
 */
export const OAUTH_TOKEN_TIMEOUT_MS = 30_000;
/** Billing API calls made while a user waits (Polar checkout). */
export const BILLING_API_TIMEOUT_MS = 20_000;
/** Public market data proxied for a dashboard widget (coffee futures). */
export const MARKET_DATA_TIMEOUT_MS = 8_000;
/** Best-effort notifications (Slack). Must never hold the primary operation. */
export const NOTIFY_TIMEOUT_MS = 5_000;
/** Supabase PostgREST/Auth GET and HEAD from a function to the single-region database. */
export const DB_READ_TIMEOUT_MS = 30_000;
/** Supabase PostgREST/Auth writes and RPCs from a function. */
export const DB_WRITE_TIMEOUT_MS = 60_000;

/** Combine a deadline with an existing signal so neither cancellation is lost. */
export function withDeadline(timeoutMs: number, signal?: AbortSignal | null): AbortSignal {
    const deadline = AbortSignal.timeout(timeoutMs);
    return signal ? AbortSignal.any([signal, deadline]) : deadline;
}

function methodOf(input: RequestInfo | URL, init?: RequestInit): string {
    return (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase();
}

/** `global.fetch` for supabase-js clients created in functions (`_shared/auth.ts`). */
export function dbFetchWithDeadline(
    input: RequestInfo | URL,
    init?: RequestInit,
    fetchImpl: typeof fetch = fetch,
): Promise<Response> {
    const method = methodOf(input, init);
    const timeoutMs = method === 'GET' || method === 'HEAD' ? DB_READ_TIMEOUT_MS : DB_WRITE_TIMEOUT_MS;
    return fetchImpl(input, { ...init, signal: withDeadline(timeoutMs, init?.signal) });
}
