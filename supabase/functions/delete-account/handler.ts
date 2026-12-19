/**
 * POST /delete-account
 * Body: { confirmEmail: string }
 *
 * Deletes the caller's own account: R2 curve files, Supabase Storage objects, a second
 * check of the blockers, then the auth user. Every owned row follows the auth user by cascade
 * (`20261219120000_account_deletion_foreign_keys.sql`). Files go first so a failure
 * leaves a working account the user can retry from, never a deleted account with
 * files nobody can reach.
 */

export type DeleteAccountUser = { id: string; email: string | null };

/** Reasons the deletion stops before anything is removed. The client maps each to a message. */
export type DeleteAccountBlocker = 'active_subscription' | 'team_has_members';

export type SubscriptionRow = {
    status: string | null;
    current_period_end: string | null;
    ends_at: string | null;
};

/** Stages that can fail after the checks pass, reported to Sentry once each. */
export type DeleteAccountStage = 'checks' | 'r2' | 'storage' | 'rows' | 'auth';

export type DeleteAccountDependencies = {
    authenticate: (req: Request) => Promise<DeleteAccountUser | null>;
    findBlocker: (userId: string) => Promise<DeleteAccountBlocker | null>;
    /** Returns how many R2 objects were removed under the user's own prefix. */
    deleteR2Objects: (userId: string) => Promise<number>;
    /** Returns how many Storage objects were removed under `{userId}/` in every bucket. */
    deleteStorageObjects: (userId: string) => Promise<number>;
    /**
     * Rows whose foreign key blocked deletion before the migration. Cleared directly so the
     * function also works while the migration waits for the manual deploy.
     */
    clearBlockingRows: (userId: string) => Promise<void>;
    deleteAuthUser: (userId: string) => Promise<void>;
    reportError: (error: unknown, stage: DeleteAccountStage) => Promise<void>;
};

const headers = {
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
};

const json = (body: unknown, status = 200): Response =>
    new Response(JSON.stringify(body), { status, headers: { ...headers, 'Content-Type': 'application/json' } });

/** Polar statuses after which no further charge or subscription event is expected. */
const FINISHED_STATUSES = new Set(['revoked', 'ended', 'incomplete_expired']);

/**
 * A subscription still renews, or a canceled one still has paid time left.
 * While either holds, Polar keeps sending events for this account, and
 * `apply_polar_subscription_event` fails for an account that no longer exists.
 */
export const isSubscriptionRunning = (row: SubscriptionRow, now: number): boolean => {
    const status = row.status ?? '';
    if (FINISHED_STATUSES.has(status)) return false;
    if (status !== 'canceled') return true;
    const end = row.ends_at ?? row.current_period_end;
    if (!end) return false;
    const endMs = Date.parse(end);
    return Number.isFinite(endMs) && endMs > now;
};

const sameEmail = (typed: unknown, email: string | null): boolean =>
    typeof typed === 'string' &&
    !!email &&
    typed.trim().toLowerCase() === email.trim().toLowerCase();

export const handleDeleteAccount = async (req: Request, deps: DeleteAccountDependencies): Promise<Response> => {
    if (req.method === 'OPTIONS') return new Response('ok', { headers });
    if (req.method !== 'POST') return json({ error: 'method_not_allowed' }, 405);

    const user = await deps.authenticate(req);
    if (!user) return json({ error: 'unauthorized' }, 401);

    let body: { confirmEmail?: unknown };
    try {
        body = await req.json();
    } catch {
        return json({ error: 'invalid_json' }, 400);
    }
    // The client asks the user to type their address. Checking it here too keeps a stray
    // or replayed request from deleting the account.
    if (!sameEmail(body?.confirmEmail, user.email)) return json({ error: 'confirmation_mismatch' }, 400);

    let blocker: DeleteAccountBlocker | null;
    try {
        blocker = await deps.findBlocker(user.id);
    } catch (error) {
        await deps.reportError(error, 'checks');
        return json({ error: 'delete_failed' }, 500);
    }
    if (blocker) return json({ error: blocker }, 409);

    const run = async (stage: DeleteAccountStage, step: () => Promise<unknown>): Promise<boolean> => {
        try {
            await step();
            return true;
        } catch (error) {
            await deps.reportError(error, stage);
            return false;
        }
    };
    const failed = () => json({ error: 'delete_failed' }, 500);

    if (!(await run('r2', () => deps.deleteR2Objects(user.id)))) return failed();
    if (!(await run('storage', () => deps.deleteStorageObjects(user.id)))) return failed();

    // A subscription or a team member can appear while files are deleted. Check again right
    // before the account goes; the account then stays and the user can retry.
    let lateBlocker: DeleteAccountBlocker | null;
    try {
        lateBlocker = await deps.findBlocker(user.id);
    } catch (error) {
        await deps.reportError(error, 'checks');
        return failed();
    }
    if (lateBlocker) return json({ error: lateBlocker }, 409);

    if (!(await run('rows', () => deps.clearBlockingRows(user.id)))) return failed();
    if (!(await run('auth', () => deps.deleteAuthUser(user.id)))) return failed();
    return json({ ok: true });
};
