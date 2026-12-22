import { beforeEach, describe, expect, it, vi } from 'vitest';
import { type DeleteAccountDependencies, handleDeleteAccount, isSubscriptionRunning } from './handler.ts';
import { deleteObjectsUnderUserPrefix, userObjectPrefix } from './objects.ts';

const USER = { id: '11111111-1111-4111-8111-111111111111', email: 'Roaster@Example.com' };
const NOW = Date.parse('2026-12-19T00:00:00Z');

const request = (body: unknown, method = 'POST') =>
    new Request('https://project.example/functions/v1/delete-account', {
        method,
        body: method === 'POST' ? JSON.stringify(body) : undefined,
    });

const calls: string[] = [];
const deps = {
    authenticate: vi.fn<DeleteAccountDependencies['authenticate']>(),
    findBlocker: vi.fn<DeleteAccountDependencies['findBlocker']>(),
    deleteR2Objects: vi.fn<DeleteAccountDependencies['deleteR2Objects']>(),
    deleteStorageObjects: vi.fn<DeleteAccountDependencies['deleteStorageObjects']>(),
    clearBlockingRows: vi.fn<DeleteAccountDependencies['clearBlockingRows']>(),
    deleteAuthUser: vi.fn<DeleteAccountDependencies['deleteAuthUser']>(),
    reportError: vi.fn<DeleteAccountDependencies['reportError']>(),
};

beforeEach(() => {
    calls.length = 0;
    vi.clearAllMocks();
    deps.authenticate.mockResolvedValue(USER);
    deps.findBlocker.mockResolvedValue(null);
    deps.deleteR2Objects.mockImplementation(async () => (calls.push('r2'), 3));
    deps.deleteStorageObjects.mockImplementation(async () => (calls.push('storage'), 0));
    deps.clearBlockingRows.mockImplementation(async () => void calls.push('rows'));
    deps.deleteAuthUser.mockImplementation(async () => void calls.push('auth'));
    deps.reportError.mockResolvedValue();
});

describe('delete-account handler', () => {
    it('removes files before the account, then the account', async () => {
        const res = await handleDeleteAccount(request({ confirmEmail: ' roaster@example.com ' }), deps);
        expect(res.status).toBe(200);
        expect(await res.json()).toEqual({ ok: true });
        expect(calls).toEqual(['r2', 'storage', 'rows', 'auth']);
        for (const fn of [deps.deleteR2Objects, deps.deleteStorageObjects, deps.clearBlockingRows, deps.deleteAuthUser])
            expect(fn).toHaveBeenCalledWith(USER.id);
    });

    it('rejects a request without a signed-in user', async () => {
        deps.authenticate.mockResolvedValue(null);
        const res = await handleDeleteAccount(request({ confirmEmail: USER.email }), deps);
        expect(res.status).toBe(401);
        expect(calls).toEqual([]);
    });

    it.each([{}, { confirmEmail: 'someone@example.com' }, { confirmEmail: 42 }])(
        'deletes nothing when the typed address does not match (%j)',
        async (body) => {
            const res = await handleDeleteAccount(request(body), deps);
            expect(res.status).toBe(400);
            expect(await res.json()).toEqual({ error: 'confirmation_mismatch' });
            expect(deps.findBlocker).not.toHaveBeenCalled();
            expect(calls).toEqual([]);
        },
    );

    it('deletes nothing for an account without an email address', async () => {
        deps.authenticate.mockResolvedValue({ id: USER.id, email: null });
        const res = await handleDeleteAccount(request({ confirmEmail: '' }), deps);
        expect(res.status).toBe(400);
        expect(calls).toEqual([]);
    });

    it.each(['active_subscription', 'team_has_members'] as const)(
        'stops at %s before removing anything',
        async (blocker) => {
            deps.findBlocker.mockResolvedValue(blocker);
            const res = await handleDeleteAccount(request({ confirmEmail: USER.email }), deps);
            expect(res.status).toBe(409);
            expect(await res.json()).toEqual({ error: blocker });
            expect(calls).toEqual([]);
        },
    );

    it('checks again after the files and keeps the account when a blocker appeared', async () => {
        deps.findBlocker.mockResolvedValueOnce(null).mockResolvedValueOnce('team_has_members');
        const res = await handleDeleteAccount(request({ confirmEmail: USER.email }), deps);
        expect(res.status).toBe(409);
        expect(await res.json()).toEqual({ error: 'team_has_members' });
        expect(calls).toEqual(['r2', 'storage']);
        expect(deps.deleteAuthUser).not.toHaveBeenCalled();
    });

    it('keeps the account when R2 deletion fails', async () => {
        const failure = new Error('AccessDenied');
        deps.deleteR2Objects.mockRejectedValue(failure);
        const res = await handleDeleteAccount(request({ confirmEmail: USER.email }), deps);
        expect(res.status).toBe(500);
        expect(await res.json()).toEqual({ error: 'delete_failed' });
        expect(deps.deleteAuthUser).not.toHaveBeenCalled();
        expect(deps.reportError).toHaveBeenCalledWith(failure, 'r2');
    });

    it('reports a failed check once and deletes nothing', async () => {
        deps.findBlocker.mockRejectedValue(new Error('db down'));
        const res = await handleDeleteAccount(request({ confirmEmail: USER.email }), deps);
        expect(res.status).toBe(500);
        expect(deps.reportError).toHaveBeenCalledTimes(1);
        expect(deps.reportError.mock.calls[0][1]).toBe('checks');
        expect(calls).toEqual([]);
    });

    it('reports an auth delete failure under its own stage', async () => {
        deps.deleteAuthUser.mockRejectedValue(new Error('auth'));
        const res = await handleDeleteAccount(request({ confirmEmail: USER.email }), deps);
        expect(res.status).toBe(500);
        expect(deps.reportError.mock.calls[0][1]).toBe('auth');
    });

    it('answers only POST', async () => {
        expect((await handleDeleteAccount(request(undefined, 'GET'), deps)).status).toBe(405);
        expect((await handleDeleteAccount(request(undefined, 'OPTIONS'), deps)).status).toBe(200);
        expect(deps.authenticate).not.toHaveBeenCalled();
    });
});

describe('isSubscriptionRunning', () => {
    const row = (status: string | null, end: string | null = null, endsAt: string | null = null) => ({
        status,
        current_period_end: end,
        ends_at: endsAt,
    });

    it.each(['active', 'trialing', 'past_due', 'unpaid', 'incomplete'])('treats %s as running', (status) => {
        expect(isSubscriptionRunning(row(status), NOW)).toBe(true);
    });

    it.each(['revoked', 'ended', 'incomplete_expired'])('treats %s as finished', (status) => {
        expect(isSubscriptionRunning(row(status, '2027-01-01T00:00:00Z'), NOW)).toBe(false);
    });

    it('keeps a canceled subscription running until its paid period ends', () => {
        expect(isSubscriptionRunning(row('canceled', '2026-12-31T00:00:00Z'), NOW)).toBe(true);
        expect(isSubscriptionRunning(row('canceled', '2026-12-01T00:00:00Z'), NOW)).toBe(false);
        expect(isSubscriptionRunning(row('canceled', '2026-12-31T00:00:00Z', '2026-12-10T00:00:00Z'), NOW)).toBe(
            false,
        );
        expect(isSubscriptionRunning(row('canceled'), NOW)).toBe(false);
    });
});

describe('deleteObjectsUnderUserPrefix', () => {
    it('deletes every key under the user prefix and nothing else', async () => {
        const prefix = userObjectPrefix(USER.id);
        const stored = new Set([
            ...Array.from({ length: 1205 }, (_, i) => `${prefix}${String(i).padStart(4, '0')}.tsv`),
            'profiles/22222222-2222-4222-8222-222222222222/other.tsv',
        ]);
        const store = {
            list: vi.fn(async (p: string) => [...stored].filter((key) => key.startsWith(p)).slice(0, 1000)),
            remove: vi.fn(async (key: string) => void stored.delete(key)),
        };
        await expect(deleteObjectsUnderUserPrefix(store, USER.id)).resolves.toBe(1205);
        expect([...stored]).toEqual(['profiles/22222222-2222-4222-8222-222222222222/other.tsv']);
        expect(store.list).toHaveBeenCalledWith(prefix);
    });

    it('ignores listed keys outside the prefix', async () => {
        const store = {
            list: vi.fn().mockResolvedValueOnce(['profiles/other/x.tsv']).mockResolvedValue([]),
            remove: vi.fn(),
        };
        await expect(deleteObjectsUnderUserPrefix(store, USER.id)).resolves.toBe(0);
        expect(store.remove).not.toHaveBeenCalled();
    });

    it.each(['', '../profiles', 'profiles/', `${USER.id}/x`])(
        'refuses a user id that is not a UUID (%s)',
        async (id) => {
            const store = { list: vi.fn(), remove: vi.fn() };
            await expect(deleteObjectsUnderUserPrefix(store, id)).rejects.toThrow('Invalid user id');
            expect(store.list).not.toHaveBeenCalled();
        },
    );
});
