import { beforeEach, describe, expect, it, vi } from 'vitest';

const auth = vi.hoisted(() => ({ getSession: vi.fn(), refreshSession: vi.fn() }));
vi.mock('./supabase', () => ({ supabase: { auth } }));
vi.mock('./logger', () => ({ logger: { capture: vi.fn() } }));

import { ensureSession } from './ensureSession';

const retryable = Object.assign(new Error('Request deadline exceeded'), { name: 'AuthRetryableFetchError' });

beforeEach(() => {
    auth.getSession.mockReset();
    auth.refreshSession.mockReset();
});

describe('ensureSession', () => {
    it('returns true for a live session', async () => {
        auth.getSession.mockResolvedValue({ data: { session: {} }, error: null });
        expect(await ensureSession()).toBe(true);
    });

    it('returns false when the refresh token is rejected', async () => {
        auth.getSession.mockResolvedValue({ data: { session: null }, error: null });
        auth.refreshSession.mockResolvedValue({
            data: { session: null },
            error: Object.assign(new Error('Invalid Refresh Token'), { name: 'AuthApiError' }),
        });
        expect(await ensureSession()).toBe(false);
    });

    it('throws a refresh that only failed to reach the server, instead of calling it expired', async () => {
        auth.getSession.mockResolvedValue({ data: { session: null }, error: retryable });
        auth.refreshSession.mockResolvedValue({ data: { session: null }, error: retryable });
        await expect(ensureSession()).rejects.toBe(retryable);
    });
});
