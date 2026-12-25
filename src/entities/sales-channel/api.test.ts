import { FunctionsHttpError } from '@supabase/supabase-js';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const invoke = vi.hoisted(() => vi.fn());
vi.mock('@shared/lib/supabase', () => ({ supabase: { functions: { invoke } } }));

import { salesChannelApi } from './api';

const httpError = (body: BodyInit, status = 500) => new FunctionsHttpError(new Response(body, { status }));

describe('salesChannelApi.syncNow', () => {
    beforeEach(() => invoke.mockReset());

    it('returns the per-connection results carried by a non-2xx partial-failure body', async () => {
        const results = [
            { connectionId: 'a', platform: 'naver', ok: true, upserted: 3 },
            { connectionId: 'b', platform: 'cafe24', ok: false, upserted: 0, error: 'token expired' },
        ];
        invoke.mockResolvedValue({ data: null, error: httpError(JSON.stringify({ results, truncated: false })) });

        await expect(salesChannelApi.syncNow(undefined, 'owner')).resolves.toMatchObject({ results });
    });

    it('rethrows the original error when the body has no results or is not JSON', async () => {
        const noResults = httpError(JSON.stringify({ error: 'unauthorized' }), 401);
        invoke.mockResolvedValueOnce({ data: null, error: noResults });
        await expect(salesChannelApi.syncNow()).rejects.toBe(noResults);

        const notJson = httpError('<html>bad gateway</html>', 502);
        invoke.mockResolvedValueOnce({ data: null, error: notJson });
        await expect(salesChannelApi.syncNow()).rejects.toBe(notJson);
    });

    it('rethrows non-HTTP errors untouched', async () => {
        const err = new Error('offline');
        invoke.mockResolvedValue({ data: null, error: err });
        await expect(salesChannelApi.syncNow()).rejects.toBe(err);
    });

    it('keeps the response body readable for the rethrown error', async () => {
        const err = httpError(JSON.stringify({ error: 'x' }), 401);
        invoke.mockResolvedValue({ data: null, error: err });
        await expect(salesChannelApi.syncNow()).rejects.toBe(err);
        await expect((err.context as Response).json()).resolves.toEqual({ error: 'x' });
    });
});
