import { afterEach, describe, expect, it, vi } from 'vitest';
import {
    DB_READ_TIMEOUT_MS,
    DB_WRITE_TIMEOUT_MS,
    dbFetchWithDeadline,
    PLATFORM_API_TIMEOUT_MS,
    withDeadline,
} from './http.ts';
import { DEFAULT_RETRY_LIMITS } from './channels/rate-limit.ts';

const hangingFetch = vi.fn(
    (_input: RequestInfo | URL, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
            init?.signal?.addEventListener('abort', () => reject(init.signal?.reason));
        }),
);

afterEach(() => {
    vi.restoreAllMocks();
    hangingFetch.mockClear();
});

describe('dbFetchWithDeadline', () => {
    it('uses the read deadline for GET and the write deadline for RPC/POST', async () => {
        const realTimeout = AbortSignal.timeout.bind(AbortSignal);
        const timeout = vi.spyOn(AbortSignal, 'timeout').mockImplementation(() => realTimeout(5));

        await expect(dbFetchWithDeadline('https://x/rest/v1/orders', undefined, hangingFetch)).rejects.toMatchObject({
            name: 'TimeoutError',
        });
        expect(timeout).toHaveBeenLastCalledWith(DB_READ_TIMEOUT_MS);

        await expect(
            dbFetchWithDeadline('https://x/rest/v1/rpc/sync_channel_orders_batch', { method: 'POST' }, hangingFetch),
        ).rejects.toMatchObject({ name: 'TimeoutError' });
        expect(timeout).toHaveBeenLastCalledWith(DB_WRITE_TIMEOUT_MS);
    });
});

describe('withDeadline', () => {
    it('keeps an earlier caller cancel', () => {
        const caller = new AbortController();
        const signal = withDeadline(60_000, caller.signal);
        caller.abort(new Error('cancelled'));
        expect((signal.reason as Error).message).toBe('cancelled');
    });
});

describe('platform deadline budget', () => {
    it('fits every withRetry attempt inside the 90 s order-sync budget', () => {
        const worst = DEFAULT_RETRY_LIMITS.maxAttempts * PLATFORM_API_TIMEOUT_MS + DEFAULT_RETRY_LIMITS.maxTotalWaitMs;
        expect(worst).toBeLessThan(90_000);
    });
});
