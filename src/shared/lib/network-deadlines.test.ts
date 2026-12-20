import { afterEach, describe, expect, it, vi } from 'vitest';
import { isRequestTimeoutError } from './errorMessage';
import { resolveMutationErrorText } from './mutationErrorMessage';
import {
    DEADLINE_EXCEEDED_MESSAGE,
    EDGE_FUNCTION_LONG_TIMEOUT_MS,
    EDGE_FUNCTION_TIMEOUT_MS,
    fetchWithDeadline,
    SUPABASE_READ_TIMEOUT_MS,
    SUPABASE_WRITE_TIMEOUT_MS,
    supabaseTimeoutMs,
    withDeadline,
} from './network-deadlines';
import { retryUnlessClientRefusal } from './sentry';
import { supabase } from './supabase';

const BASE = 'https://example.supabase.co';

/** A fetch that never answers, like a black-holed connection, but honours abort like the real one. */
const hangingFetch = vi.fn(
    (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
);

/** Make every deadline fire almost at once, keeping the real AbortSignal semantics. */
const shortenDeadlines = () => {
    const realTimeout = AbortSignal.timeout.bind(AbortSignal);
    return vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(5));
};

afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    hangingFetch.mockClear();
});

describe('supabaseTimeoutMs', () => {
    it('gives reads the shorter and writes and RPCs the longer deadline', () => {
        expect(supabaseTimeoutMs(`${BASE}/rest/v1/beans?select=*`)).toBe(SUPABASE_READ_TIMEOUT_MS);
        expect(supabaseTimeoutMs(`${BASE}/rest/v1/beans`, { method: 'HEAD' })).toBe(SUPABASE_READ_TIMEOUT_MS);
        expect(supabaseTimeoutMs(`${BASE}/rest/v1/rpc/save_roast_op`, { method: 'POST' })).toBe(
            SUPABASE_WRITE_TIMEOUT_MS,
        );
        expect(supabaseTimeoutMs(`${BASE}/auth/v1/token?grant_type=refresh_token`, { method: 'post' })).toBe(
            SUPABASE_WRITE_TIMEOUT_MS,
        );
    });

    it('keeps long-running Edge Functions above their server budget', () => {
        expect(supabaseTimeoutMs(`${BASE}/functions/v1/order-sync`, { method: 'POST' })).toBe(
            EDGE_FUNCTION_LONG_TIMEOUT_MS,
        );
        expect(supabaseTimeoutMs(`${BASE}/functions/v1/get-upload-url`, { method: 'POST' })).toBe(
            EDGE_FUNCTION_TIMEOUT_MS,
        );
        expect(EDGE_FUNCTION_LONG_TIMEOUT_MS).toBeGreaterThan(150_000);
    });

    it('reads the method from a Request', () => {
        expect(supabaseTimeoutMs(new Request(`${BASE}/rest/v1/beans`, { method: 'PATCH' }))).toBe(
            SUPABASE_WRITE_TIMEOUT_MS,
        );
    });
});

describe('withDeadline', () => {
    it('keeps the caller signal: an earlier cancel still aborts', () => {
        const caller = new AbortController();
        const signal = withDeadline(60_000, caller.signal);
        caller.abort(new Error('cancelled'));
        expect(signal.aborted).toBe(true);
        expect((signal.reason as Error).message).toBe('cancelled');
    });

    it('falls back when AbortSignal.any is missing', () => {
        vi.stubGlobal(
            'AbortSignal',
            Object.assign(Object.create(AbortSignal), { timeout: AbortSignal.timeout, any: undefined }),
        );
        const caller = new AbortController();
        const signal = withDeadline(60_000, caller.signal);
        caller.abort(new Error('cancelled'));
        expect(signal.aborted).toBe(true);
    });

    it('throws one fixed timeout shape whatever the runtime wording', async () => {
        shortenDeadlines();
        const wordedFetch = vi.fn(
            (_input: RequestInfo | URL, init?: RequestInit) =>
                new Promise<Response>((_resolve, reject) => {
                    init?.signal?.addEventListener('abort', () => reject(new TypeError('Load failed')));
                }),
        );
        await expect(fetchWithDeadline(`${BASE}/rest/v1/beans`, undefined, wordedFetch)).rejects.toMatchObject({
            name: 'TimeoutError',
            message: DEADLINE_EXCEEDED_MESSAGE,
        });
    });

    it('passes a caller cancel through unchanged', async () => {
        const caller = new AbortController();
        const pending = fetchWithDeadline(`${BASE}/rest/v1/beans`, { signal: caller.signal }, hangingFetch);
        caller.abort(new DOMException('cancelled', 'AbortError'));
        await expect(pending).rejects.toMatchObject({ name: 'AbortError' });
    });

    it('aborts a request that never settles', async () => {
        const timeout = shortenDeadlines();
        await expect(fetchWithDeadline(`${BASE}/rest/v1/beans`, undefined, hangingFetch)).rejects.toMatchObject({
            name: 'TimeoutError',
        });
        expect(timeout).toHaveBeenCalledWith(SUPABASE_READ_TIMEOUT_MS);
    });
});

describe('Supabase client deadline', () => {
    // The app singleton: a second GoTrueClient on the same storage key would wait on its lock.
    const client = () => supabase;

    // Real time: postgrest-js waits 1 s + 2 s + 4 s between its own GET retries.
    it('turns a stalled PostgREST read into a timeout after the client retries', { timeout: 15_000 }, async () => {
        vi.stubGlobal('fetch', hangingFetch);
        shortenDeadlines();
        const { error } = await client().from('beans').select('id');
        expect(hangingFetch).toHaveBeenCalledTimes(4);
        expect(retryUnlessClientRefusal(0, error)).toBe(false);
        expect(isRequestTimeoutError(error)).toBe(true);
        expect(resolveMutationErrorText(error)).toEqual({ key: 'errors.requestTimedOut' });
    });

    it('turns a stalled RPC and Edge Function call into a timeout', async () => {
        vi.stubGlobal('fetch', hangingFetch);
        shortenDeadlines();
        const c = client();
        const rpc = await c.rpc('get_roast_batch_counters' as never);
        expect(isRequestTimeoutError(rpc.error)).toBe(true);
        // A POST is never replayed by the client: a timed-out write is sent once.
        expect(hangingFetch).toHaveBeenCalledTimes(1);
        const invoked = await c.functions.invoke('get-upload-url', { body: {} });
        expect(isRequestTimeoutError(invoked.error)).toBe(true);
    });
});

describe('isRequestTimeoutError', () => {
    it('does not treat ordinary transport or server failures as timeouts', () => {
        expect(isRequestTimeoutError(new TypeError('Failed to fetch'))).toBe(false);
        expect(isRequestTimeoutError({ message: 'permission denied', code: '42501' })).toBe(false);
        expect(isRequestTimeoutError({ name: 'FunctionsFetchError', context: new TypeError('x') })).toBe(false);
        expect(isRequestTimeoutError({ name: 'AuthRetryableFetchError', message: 'Failed to fetch' })).toBe(false);
    });

    it('recognises the Auth wrapper around a timed-out refresh', () => {
        expect(isRequestTimeoutError({ name: 'AuthRetryableFetchError', message: DEADLINE_EXCEEDED_MESSAGE })).toBe(
            true,
        );
    });

    it('follows `cause` through a rewrapped error', () => {
        const supabaseError = { name: 'FunctionsFetchError', context: { name: 'TimeoutError' } };
        expect(
            isRequestTimeoutError(Object.assign(new Error('Failed to get upload URL'), { cause: supabaseError })),
        ).toBe(true);
    });
});
