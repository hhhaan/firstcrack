import { beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { inviteWithdrawn } from './cupping-publish';
import { fakeSupabase, type Tables } from './fake-supabase';

const state = vi.hoisted(() => ({
    client: null as unknown,
    handlers: {} as Record<string, (req: Request) => Promise<Response>>,
}));

vi.mock('./auth.ts', () => ({
    corsHeaders: {},
    jsonResponse: (body: unknown, status = 200) => new Response(JSON.stringify(body), { status }),
    getAuthenticatedUser: async () => null,
    serviceClient: () => state.client,
}));
vi.mock('./sentry.ts', () => ({
    respondServerError: () => new Response('{"error":"server"}', { status: 500 }),
    serveWithSentry: (name: string, handler: (req: Request) => Promise<Response>) => {
        state.handlers[name] = handler;
    },
}));

const SCORES = {
    fragrance: 8,
    aroma: 8,
    flavor: 8,
    aftertaste: 8,
    acidity: 8,
    body: 8,
    balance: 8,
    overall: 8,
};
const FUTURE = '2999-01-01T00:00:00.000Z';
const ENDED = '2026-12-01T10:00:00.000Z';

let tables: Tables;
const scorecards = (_name: string, args: Record<string, unknown>) => {
    const seat = tables.cupping_participants.find((p) => p.id === args.p_participant_id);
    if (seat && args.p_publish) seat.published_at = 'now';
    return (args.p_cards as Array<{ sample_id: string }>).map((card) => ({
        id: `card-${card.sample_id}`,
        sample_id: card.sample_id,
        total_score: 80,
        cupped_at: 'now',
        created: true,
    }));
};

const call = async (name: string, body: unknown) => {
    const res = await state.handlers[name](new Request('http://x', { method: 'POST', body: JSON.stringify(body) }));
    return { status: res.status, body: await res.json() };
};

const invite = (over: Record<string, unknown> = {}) => ({
    id: 'inv',
    token: 'tok',
    user_id: 'owner',
    event_id: 'ev',
    sample_id: null,
    roast_session_id: null,
    expires_at: FUTURE,
    max_uses: 10,
    used_count: 0,
    revoked_at: null,
    ...over,
});

beforeAll(async () => {
    await import('../get-cupping-session/index.ts');
    await import('../get-cupping-results/index.ts');
    await import('../submit-cupping/index.ts');
});

beforeEach(() => {
    tables = {
        cupping_events: [{ id: 'ev', user_id: 'owner', title: 'Session', ended_at: null, results_token: 'res' }],
        cupping_samples: [
            { id: 's1', event_id: 'ev', user_id: 'owner', label: 'A', sort_order: 0, roast_session_id: 'r1' },
            { id: 'planted', event_id: 'ev', user_id: 'attacker', label: 'X', sort_order: 1, roast_session_id: null },
        ],
        roast_sessions: [{ id: 'r1', user_id: 'owner', beans: { user_id: 'owner', name: 'Kenya' } }],
        cupping_invites: [invite()],
        cupping_participants: [],
        cuppings: [],
    };
    state.client = fakeSupabase(tables, scorecards);
});

describe('cross-workspace references', () => {
    it('does not follow an invite to an event of another owner', async () => {
        tables.cupping_invites = [invite({ user_id: 'attacker' })];
        expect((await call('get-cupping-session', { token: 'tok' })).status).toBe(404);

        tables.cupping_events[0].ended_at = ENDED;
        expect((await call('get-cupping-results', { token: 'tok' })).status).toBe(404);
        expect((await call('submit-cupping', { token: 'tok', action: 'claim', cuppedBy: 'A' })).status).toBe(404);
    });

    it('leaves planted samples and scores out of the session and the results', async () => {
        const session = await call('get-cupping-session', { token: 'tok' });
        expect(session.body.samples.map((s: { id: string }) => s.id)).toEqual(['s1']);

        tables.cupping_events[0].ended_at = ENDED;
        tables.cuppings = [
            { sample_id: 's1', user_id: 'owner', total_score: 80, cupped_by: 'A', scores: {} },
            { sample_id: 's1', user_id: 'attacker', total_score: 0, cupped_by: 'Fake', scores: {} },
        ];
        const results = await call('get-cupping-results', { token: 'res' });
        expect(results.body).toMatchObject({ scoreCount: 1, overallAvg: 80 });
        expect(results.body.samples).toHaveLength(1);
        expect(results.body.samples[0].beanName).toBe('Kenya');
    });

    it('hides a bean of another owner', async () => {
        tables.roast_sessions[0].beans = { user_id: 'victim', name: 'Secret lot', origin: 'Secret origin' };
        const session = await call('get-cupping-session', { token: 'tok' });
        expect(session.body.samples[0]).toMatchObject({ id: 's1', beanName: null, beanMeta: null });

        tables.cupping_events[0].ended_at = ENDED;
        const results = await call('get-cupping-results', { token: 'res' });
        expect(results.body.samples[0]).toMatchObject({ id: 's1', beanName: null, beanMeta: null });

        // Legacy invite for one sample without an event takes a separate query.
        tables.cupping_samples = [{ id: 's1', event_id: null, user_id: 'owner', label: 'A', roast_session_id: 'r1' }];
        tables.cupping_invites = [invite({ event_id: null, sample_id: 's1' })];
        const orphan = await call('get-cupping-session', { token: 'tok' });
        expect(orphan.body.samples[0]).toMatchObject({ id: 's1', beanName: null, beanMeta: null });
    });
});

describe('withdrawn invites', () => {
    it('separates a revocation from the one written at session end', () => {
        expect(inviteWithdrawn('2026-12-01T09:59:59.999Z', ENDED)).toBe(true);
        expect(inviteWithdrawn('2026-12-02T00:00:00Z', ENDED)).toBe(true);
        expect(inviteWithdrawn('2026-12-01T10:00:00+00:00', ENDED)).toBe(false);
        expect(inviteWithdrawn(null, ENDED)).toBe(false);
    });

    it('keeps results closed for a link the owner revoked, and open for one closed at the end', async () => {
        tables.cupping_events[0].ended_at = ENDED;
        tables.cupping_invites = [invite({ revoked_at: '2026-12-01T09:00:00.000Z' })];
        expect(await call('get-cupping-results', { token: 'tok' })).toEqual({
            status: 410,
            body: { error: 'revoked' },
        });

        tables.cupping_invites = [invite({ revoked_at: ENDED })];
        expect((await call('get-cupping-results', { token: 'tok' })).status).toBe(200);
    });
});

describe('cupper seats', () => {
    const card = { sampleId: 's1', scores: {}, defects: 0 };

    it('lets the holder of the seat id claim, resume, rename and publish', async () => {
        const first = await call('submit-cupping', { token: 'tok', action: 'claim', cuppedBy: 'Mina' });
        const { participantId } = first.body;
        expect(first.status).toBe(200);
        expect(tables.cupping_invites[0].used_count).toBe(1);

        const again = await call('submit-cupping', {
            token: 'tok',
            action: 'claim',
            cuppedBy: 'Mina K',
            participantId,
        });
        expect(again.body.participantId).toBe(participantId);
        expect(tables.cupping_participants).toHaveLength(1);
        expect(tables.cupping_participants[0].cupped_by).toBe('Mina K');

        const published = await call('submit-cupping', {
            token: 'tok',
            action: 'publish',
            cuppedBy: 'Mina K',
            participantId,
            samples: [{ ...card, scores: SCORES }],
        });
        expect(published).toMatchObject({ status: 201, body: { participantId, publishedAt: 'now' } });
    });

    it.each(['claim', 'publish', 'legacy'])('refuses %s on a seat known only by name', async (action) => {
        await call('submit-cupping', { token: 'tok', action: 'claim', cuppedBy: 'Mina' });
        for (const participantId of [undefined, 'guess']) {
            const res = await call('submit-cupping', {
                token: 'tok',
                action,
                cuppedBy: 'Mina',
                participantId,
                sampleId: 's1',
                samples: [card],
            });
            expect(res).toEqual({ status: 409, body: { error: 'name_taken' } });
        }
        expect(tables.cupping_invites[0].used_count).toBe(1);
    });

    it('spends one use when the same name is claimed twice at once, and keeps no seat on a full invite', async () => {
        const claim = (cuppedBy: string) => call('submit-cupping', { token: 'tok', action: 'claim', cuppedBy });
        const both = await Promise.all([claim('Mina'), claim('Mina')]);
        expect(both.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(tables.cupping_invites[0].used_count).toBe(1);

        tables.cupping_invites[0].max_uses = 1;
        expect((await claim('Jun')).body.error).toBe('full');
        expect(tables.cupping_participants).toHaveLength(1);
    });

    it('shows scorecards only to the holder of the seat id', async () => {
        const { body } = await call('submit-cupping', { token: 'tok', action: 'claim', cuppedBy: 'Mina' });
        tables.cuppings = [
            { id: 'c1', invite_id: 'inv', user_id: 'owner', sample_id: 's1', cupped_by: 'Mina', notes: 'private' },
        ];
        const byName = await call('get-cupping-session', { token: 'tok', cuppedBy: 'Mina' });
        expect(byName.body).toMatchObject({ participant: null, submissions: [] });

        const bySeat = await call('get-cupping-session', { token: 'tok', participantId: body.participantId });
        expect(bySeat.body.participant.id).toBe(body.participantId);
        expect(bySeat.body.submissions).toHaveLength(1);
    });
});
