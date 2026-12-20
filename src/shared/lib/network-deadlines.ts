/**
 * Request deadlines for every network call the webview makes (docs/agent/network-resilience.md).
 *
 * A deadline is a hang detector, not a latency target. The database lives in one region and the
 * app is used worldwide, so a healthy far-region round trip can take several seconds and a large
 * read or RPC far longer. Every value here sits well above that, and above the server-side budget
 * of whatever it waits for, so a deadline fires only on a stalled connection. Tune for regions here,
 * in one place: the lint rule keeps literal timeouts out of call sites.
 *
 * Aborting a write does not mean it failed: the server may still commit it. Writes therefore get
 * the longer deadline, and the caller must treat a timeout as "outcome unknown"
 * (`isRequestTimeoutError`) rather than resubmitting a write that has no idempotency key.
 */

/**
 * PostgREST/Auth GET and HEAD, per attempt. postgrest-js retries a failed GET three times
 * (1 s, 2 s, 4 s), and React Query does not retry a timeout on top (retryUnlessClientRefusal),
 * so a stalled read gives up after about 4 × 30 s + 7 s ≈ 2 minutes.
 */
export const SUPABASE_READ_TIMEOUT_MS = 30_000;
/** PostgREST/Auth POST, PATCH, PUT and DELETE, including every RPC (PostgREST sends RPCs as POST). */
export const SUPABASE_WRITE_TIMEOUT_MS = 60_000;
/** Edge Functions that answer from one request or a single upstream call. */
export const EDGE_FUNCTION_TIMEOUT_MS = 60_000;
/**
 * Edge Functions that page through or retry a sales channel (order-sync has a 90 s budget). Above the
 * Edge runtime's own 150 s request limit, so the server ends a slow run, not the client.
 */
export const EDGE_FUNCTION_LONG_TIMEOUT_MS = 180_000;
/** R2 presigned PUT/GET of a roast curve. The object key is deterministic, so a repeat PUT is safe. */
export const R2_TRANSFER_TIMEOUT_MS = 60_000;
/**
 * Discharge audit append. Kept short on purpose: the durable audit outbox owns retry timing
 * (usePendingDischargeAudits), so a stalled append is retried later instead of holding the queue.
 */
export const ROAST_AUDIT_RPC_TIMEOUT_MS = 15_000;
/** Third-party read-only APIs shown as optional widgets (weather). */
export const EXTERNAL_READ_TIMEOUT_MS = 15_000;

const LONG_EDGE_FUNCTIONS = new Set(['order-sync', 'order-dispatch', 'channel-products', 'channel-connect']);

/** Fixed message of the error `fetchWithDeadline` throws, whatever wording the WebView uses. */
export const DEADLINE_EXCEEDED_MESSAGE = 'Request deadline exceeded';

/** `AbortSignal.any`, with a fallback for WebViews that predate it. */
const anySignal = (signals: AbortSignal[]): AbortSignal => {
    if (typeof AbortSignal.any === 'function') return AbortSignal.any(signals);
    const controller = new AbortController();
    for (const signal of signals) {
        if (signal.aborted) {
            controller.abort(signal.reason);
            break;
        }
        signal.addEventListener('abort', () => controller.abort(signal.reason), { once: true });
    }
    return controller.signal;
};

/** Combine a deadline with the caller's own signal so neither cancellation is lost. */
export const withDeadline = (timeoutMs: number, signal?: AbortSignal | null): AbortSignal => {
    const deadline = AbortSignal.timeout(timeoutMs);
    return signal ? anySignal([signal, deadline]) : deadline;
};

const urlOf = (input: RequestInfo | URL): string => {
    if (typeof input === 'string') return input;
    if (input instanceof URL) return input.href;
    return input.url;
};

const methodOf = (input: RequestInfo | URL, init?: RequestInit): string =>
    (init?.method ?? (typeof input === 'object' && 'method' in input ? input.method : 'GET')).toUpperCase();

/** Deadline for one Supabase request, chosen by route and method. */
export const supabaseTimeoutMs = (input: RequestInfo | URL, init?: RequestInit): number => {
    const url = urlOf(input);
    const edge = /\/functions\/v1\/([^/?#]+)/.exec(url);
    if (edge) return LONG_EDGE_FUNCTIONS.has(edge[1]) ? EDGE_FUNCTION_LONG_TIMEOUT_MS : EDGE_FUNCTION_TIMEOUT_MS;
    const method = methodOf(input, init);
    return method === 'GET' || method === 'HEAD' ? SUPABASE_READ_TIMEOUT_MS : SUPABASE_WRITE_TIMEOUT_MS;
};

/** `global.fetch` for the Supabase client: every PostgREST, RPC, Auth and Edge call gets a deadline. */
export const fetchWithDeadline = async (
    input: RequestInfo | URL,
    init?: RequestInit,
    fetchImpl: typeof fetch = fetch,
): Promise<Response> => {
    const deadline = AbortSignal.timeout(supabaseTimeoutMs(input, init));
    const signal = init?.signal ? anySignal([init.signal, deadline]) : deadline;
    try {
        return await fetchImpl(input, { ...init, signal });
    } catch (error) {
        // WebKit, Chromium and Node word the abort differently. When our deadline (not the
        // caller) ended the request, throw one fixed shape that isRequestTimeoutError matches.
        // Its name stays TimeoutError, not AbortError: postgrest-js still retries a GET, and
        // supabase-js still returns it as `{ error }` instead of throwing.
        if (deadline.aborted && !init?.signal?.aborted) {
            throw new DOMException(DEADLINE_EXCEEDED_MESSAGE, 'TimeoutError');
        }
        throw error;
    }
};
