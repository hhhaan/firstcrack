import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

// Public cupping functions read with the service role. Rows that point at another owner's
// event/sample/invite (planted before 20261214160000 guarded them) must never reach the response.

type Row = Record<string, unknown>;

const state = vi.hoisted(() => {
    const handlers = new Map<number, (req: Request) => Promise<Response>>();
    let next = 0;
    (globalThis as { Deno?: unknown }).Deno = {
        env: { get: (name: string) => (name === 'SENTRY_DSN' ? undefined : 'test-only') },
        serve: (handler: (req: Request) => Promise<Response>) => handlers.set(next++, handler),
    };
    return { handlers, db: {} as Record<string, Row[]>, rpc: vi.fn() };
});

/** Minimal PostgREST stand-in: applies eq/in/is filters to in-memory rows. */
function from(table: string) {
    const filters: Array<(row: Row) => boolean> = [];
    const rows = () => (state.db[table] ?? []).filter((row) => filters.every((f) => f(row)));
    const where = (filter: (row: Row) => boolean) => {
        filters.push(filter);
        return builder;
    };
    const builder = {
        select: () => builder,
        order: () => builder,
        limit: () => builder,
        lt: () => builder,
        // Writes are not asserted here; they resolve to the filtered rows like a returning select.
        update: () => builder,
        insert: () => builder,
        eq: (col: string, value: unknown) => where((row) => row[col] === value),
        in: (col: string, values: unknown[]) => where((row) => values.includes(row[col])),
        is: (col: string, value: unknown) => where((row) => (row[col] ?? null) === value),
        maybeSingle: async () => ({ data: rows()[0] ?? null, error: null }),
        single: async () => ({ data: rows()[0] ?? null, error: null }),
        // biome-ignore lint/suspicious/noThenProperty: awaitable query builder, as in supabase-js
        then: (resolve: (v: { data: Row[]; error: null }) => unknown) => resolve({ data: rows(), error: null }),
    };
    return builder;
}

vi.mock('npm:@supabase/supabase-js@2', () => ({ createClient: () => ({ from, rpc: state.rpc }) }));

const OWNER = 'owner';
const ATTACKER = 'attacker';
const SCA_SCORES = Object.fromEntries(
    ['fragrance', 'aroma', 'flavor', 'aftertaste', 'acidity', 'body', 'balance', 'overall'].map((k) => [k, 8]),
);
const BEAN = { name: 'Owner bean', origin: 'Kenya', region: null, variety: null, process: null, farm: null };

let session: (req: Request) => Promise<Response>;
let results: (req: Request) => Promise<Response>;
let submit: (req: Request) => Promise<Response>;

beforeAll(async () => {
    await import('../get-cupping-session/index.ts');
    await import('../get-cupping-results/index.ts');
    await import('../submit-cupping/index.ts');
    [session, results, submit] = [0, 1, 2].map((i) => state.handlers.get(i)) as (typeof session)[];
});

beforeEach(() => {
    state.rpc.mockReset();
    // What write_cupping_scorecards_batch answers for a card outside the invite owner's scope.
    state.rpc.mockResolvedValue({
        data: null,
        error: { code: '22023', message: 'card does not belong to invite owner' },
    });
    const future = new Date(Date.now() + 86_400_000).toISOString();
    const invite = (id: string, token: string, user_id: string, event_id: string) => ({
        id,
        token,
        user_id,
        event_id,
        sample_id: null,
        roast_session_id: null,
        expires_at: future,
        max_uses: 10,
        used_count: 1,
        revoked_at: null,
    });
    state.db = {
        cupping_events: [
            { id: 'ev-open', user_id: OWNER, title: 'Open', ended_at: null, results_token: null, form_snapshot: null },
            {
                id: 'ev-ended',
                user_id: OWNER,
                title: 'Ended',
                held_at: 'x',
                ended_at: 'y',
                results_token: 'results-token',
                form_snapshot: null,
            },
            { id: 'ev-attacker', user_id: ATTACKER, title: 'Mine', ended_at: null, results_token: null },
        ],
        cupping_invites: [
            invite('inv-owner', 'owner-token', OWNER, 'ev-open'),
            invite('inv-planted', 'planted-token', ATTACKER, 'ev-open'),
            invite('inv-planted-ended', 'planted-ended-token', ATTACKER, 'ev-ended'),
            invite('inv-attacker', 'attacker-token', ATTACKER, 'ev-attacker'),
        ],
        cupping_samples: [
            {
                id: 's-owner',
                event_id: 'ev-open',
                user_id: OWNER,
                label: 'Real',
                sort_order: 0,
                roast_session_id: 'rs-owner',
            },
            {
                id: 's-planted',
                event_id: 'ev-open',
                user_id: ATTACKER,
                label: 'Injected',
                sort_order: 1,
                roast_session_id: null,
            },
            {
                id: 's-ended',
                event_id: 'ev-ended',
                user_id: OWNER,
                label: 'Real',
                sort_order: 0,
                roast_session_id: null,
            },
            {
                id: 's-ended-planted',
                event_id: 'ev-ended',
                user_id: ATTACKER,
                label: 'Injected',
                sort_order: 1,
                roast_session_id: null,
            },
            // Attacker's own event, pointing at the owner's roast to read its bean.
            {
                id: 's-leak',
                event_id: 'ev-attacker',
                user_id: ATTACKER,
                label: 'Leak',
                sort_order: 0,
                roast_session_id: 'rs-owner',
            },
        ],
        roast_sessions: [{ id: 'rs-owner', user_id: OWNER, beans: BEAN }],
        cuppings: [
            {
                id: 'c-real',
                user_id: OWNER,
                sample_id: 's-ended',
                invite_id: 'inv-owner',
                cupped_by: 'Honest',
                total_score: 80,
                scores: {},
                descriptors: [],
                cupped_at: 'a',
            },
            {
                id: 'c-planted',
                user_id: ATTACKER,
                sample_id: 's-ended',
                invite_id: 'inv-owner',
                cupped_by: 'Honest',
                total_score: 99.5,
                scores: {},
                descriptors: [],
                cupped_at: 'b',
            },
        ],
        cupping_participants: [
            { id: 'seat', invite_id: 'inv-owner', user_id: OWNER, cupped_by: 'Honest', published_at: null },
        ],
    };
});

const post = (body: unknown) =>
    new Request('https://project.example/fn', { method: 'POST', body: JSON.stringify(body) });

describe('get-cupping-session', () => {
    it('lists only samples and submissions owned by the event owner', async () => {
        const res = await session(post({ token: 'owner-token', cuppedBy: 'Honest' }));
        const body = await res.json();
        expect(res.status).toBe(200);
        expect(body.samples.map((s: { id: string }) => s.id)).toEqual(['s-owner']);
        expect(body.samples[0].beanName).toBe('Owner bean');
        expect(body.submissions.map((s: { id: string }) => s.id)).toEqual(['c-real']);
    });

    it("refuses an invite whose owner differs from the event's", async () => {
        const res = await session(post({ token: 'planted-token' }));
        expect(res.status).toBe(404);
        expect(JSON.stringify(await res.json())).not.toContain('s-owner');
    });

    it("does not read another owner's bean through a planted roast id", async () => {
        const body = await (await session(post({ token: 'attacker-token' }))).json();
        expect(body.samples).toEqual([expect.objectContaining({ id: 's-leak', beanName: null, beanMeta: null })]);
    });
});

describe('get-cupping-results', () => {
    it('aggregates only samples and scores owned by the event owner', async () => {
        const body = await (await results(post({ token: 'results-token' }))).json();
        expect(body.samples.map((s: { id: string }) => s.id)).toEqual(['s-ended']);
        expect(body.scoreCount).toBe(1);
        expect(body.overallAvg).toBe(80);
    });

    it("refuses an invite token whose owner differs from the event's", async () => {
        const res = await results(post({ token: 'planted-ended-token' }));
        expect(res.status).toBe(404);
    });
});

describe('submit-cupping', () => {
    it('answers 404 for a planted sample instead of a failing publish', async () => {
        const res = await submit(
            post({
                token: 'owner-token',
                action: 'publish',
                cuppedBy: 'Honest',
                participantId: 'seat',
                samples: [{ sampleId: 's-planted', scores: SCA_SCORES }],
            }),
        );
        expect(res.status).toBe(404);
        expect(await res.json()).toEqual({ error: 'sample_not_found' });
        expect(state.rpc).not.toHaveBeenCalled();
    });

    it("refuses an invite whose owner differs from the event's", async () => {
        const res = await submit(post({ token: 'planted-token', action: 'claim', cuppedBy: 'Mallory' }));
        expect(res.status).toBe(404);
        expect(state.rpc).not.toHaveBeenCalled();
    });
});
