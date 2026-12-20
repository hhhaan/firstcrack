/** Extract a human-readable message from unknown throw values. */
export const errorMessage = (err: unknown): string => {
    if (typeof err === 'string') return err;
    if (err instanceof Error) return err.message;
    if (err && typeof err === 'object' && 'message' in err && typeof err.message === 'string') {
        return err.message;
    }
    return '';
};

/** Transport-level strings that tell the user nothing actionable. */
const OPAQUE_NETWORK_SNIPPETS = [
    'failed to fetch',
    'fetch failed',
    'load failed',
    'network error',
    'network request failed',
    'networkerror',
    'econnrefused',
    'enotfound',
    'offline',
];

/** Message-only transport check — TypeError bugs are not opaque just because they are TypeErrors. */
export const isOpaqueNetworkMessage = (msg: string): boolean => {
    const n = msg.trim().toLowerCase();
    if (!n) return false;
    return OPAQUE_NETWORK_SNIPPETS.some((snippet) => n.includes(snippet));
};

/** Fetch/transport failures whose raw text should not leak into UI copy. */
export const isOpaqueNetworkError = (err: unknown): boolean => {
    if (err instanceof TypeError) return true;
    return isOpaqueNetworkMessage(errorMessage(err));
};

/** Sidecar not listening yet, or 401 from a just-bound process racing the token header. */
export const isSidecarStartingError = (err: unknown): boolean => {
    if (err && typeof err === 'object' && (err as { name?: unknown }).name === 'SidecarHttpError') {
        const status = (err as { status?: unknown }).status;
        // Timeout is a real stall — unlike connection-refused during spawn, do not spin for 30s.
        if (status === 'network') return true;
    }
    return isOpaqueNetworkError(err) || errorMessage(err).toLowerCase() === 'unauthorized';
};

/** Fixed text thrown by `fetchWithDeadline` (network-deadlines.ts); kept here to avoid an import cycle. */
const DEADLINE_EXCEEDED_MESSAGE = 'Request deadline exceeded';

/**
 * A request our own deadline aborted (network-deadlines.ts). The shapes differ by client, measured
 * against supabase-js 2.105: PostgREST/RPC return `{ message: 'TimeoutError: …', code: '' }`,
 * `functions.invoke` returns a FunctionsFetchError whose `context` is the TimeoutError, and Auth
 * wraps it in AuthRetryableFetchError (the session is kept). For a write this means "outcome
 * unknown", not "failed".
 */
export const isRequestTimeoutError = (err: unknown, depth = 0): boolean => {
    if (!err || typeof err !== 'object' || depth > 4) return false;
    const e = err as { name?: unknown; message?: unknown; context?: unknown; cause?: unknown };
    if (e.name === 'TimeoutError') return true;
    const message = typeof e.message === 'string' ? e.message : '';
    if (message.startsWith('TimeoutError') || message.includes(DEADLINE_EXCEEDED_MESSAGE)) return true;
    if (e.name === 'FunctionsFetchError') {
        return (e.context as { name?: unknown } | null | undefined)?.name === 'TimeoutError';
    }
    // A caller that rewraps a Supabase error keeps the original as `cause`.
    return isRequestTimeoutError(e.cause, depth + 1);
};
