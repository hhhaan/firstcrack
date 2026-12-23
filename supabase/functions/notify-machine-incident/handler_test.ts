import { strict as assert } from 'node:assert';
import { createHandler, type Incident, postMachineSlack, validWebhook } from './handler.ts';

const OWNER = '11111111-1111-4111-8111-111111111111';
const SLACK_BASE = 'https://' + 'hooks.slack.com/services/';
const WEBHOOK = SLACK_BASE + 'T0B5C2586RX/B00000000/syntheticsecret';
const incident: Incident = {
    workspace_owner_id: OWNER, incident_id: 'a'.repeat(32), outcome: 'opened', reason: 'stale', elapsed_ms: 1200,
};
const request = (body: unknown = incident, headers: Record<string, string> = {}) => new Request('https://edge.invalid', {
    method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
});
function setup() {
    const sends: unknown[] = [];
    const claims: unknown[] = [];
    const lookups: string[] = [];
    const deps = {
        getAuthenticatedUser: (_req: Request): Promise<{ id: string } | null> => Promise.resolve({ id: 'actor' }),
        resolveWorkspaceOwner: (_req: Request, owner: string, actor: string): Promise<string | null> => {
            assert.equal(actor, 'actor');
            return Promise.resolve(owner);
        },
        businessName: (owner: string): Promise<string | null> => {
            lookups.push(owner);
            return Promise.resolve('검증된 로스터리');
        },
        claim: (actor: string, owner: string, value: Incident) => {
            claims.push({ actor, owner, incident: value });
            return Promise.resolve('claimed');
        },
        webhook: (): string | undefined => WEBHOOK,
        send: (_url: string, payload: unknown) => { sends.push(payload); return Promise.resolve(true); },
    };
    return { deps, sends, claims, lookups, handle: createHandler(deps) };
}

Deno.test('authenticated owner lookup precedes claim and bounded plain-text Slack send', async () => {
    const f = setup();
    const body = { ...incident, sidecar_incident_id: 'b'.repeat(32) };
    const response = await f.handle(request(body));
    assert.deepEqual(await response.json(), { ok: true, status: 'sent' });
    assert.deepEqual(f.lookups, [OWNER]);
    assert.deepEqual(f.claims, [{ actor: 'actor', owner: OWNER, incident: body }]);
    const sent = f.sends[0] as { text: string; blocks: Array<{ text: { type: string; text: string } }> };
    assert.equal(sent.blocks[0].text.type, 'plain_text');
    assert.match(sent.blocks[0].text.text, /검증된 로스터리/);
    assert.match(sent.blocks[0].text.text, /연결 이상 감지 · 1초/);
    assert.match(sent.blocks[0].text.text, /참조 aaaaaaaa/);
    assert.match(sent.blocks[0].text.text, /장비 참조 bbbbbbbb/);
    assert.doesNotMatch(JSON.stringify(sent), /11111111-1111|actor|https:|syntheticsecret/);
});

Deno.test('OPTIONS/POST only, first-party authentication and workspace denial gate all writes', async () => {
    const f = setup();
    assert.equal((await f.handle(new Request('https://edge.invalid', { method: 'OPTIONS' }))).status, 200);
    assert.equal((await f.handle(new Request('https://edge.invalid'))).status, 405);
    f.deps.getAuthenticatedUser = async () => null;
    assert.equal((await f.handle(request())).status, 401);
    f.deps.getAuthenticatedUser = async () => ({ id: 'actor' });
    f.deps.resolveWorkspaceOwner = async () => null;
    assert.equal((await f.handle(request())).status, 403);
    assert.equal(f.lookups.length, 0);
    assert.equal(f.claims.length, 0);
    assert.equal(f.sends.length, 0);
});

Deno.test('strict schema rejects arbitrary text, wrong types, invalid IDs and premature prolonged', async () => {
    const f = setup();
    for (const body of [null, [], {}, { ...incident, host: 'secret.invalid' },
        { ...incident, incident_id: 'A'.repeat(32) }, { ...incident, workspace_owner_id: 'owner@example.invalid' },
        { ...incident, reason: 'secret' }, { ...incident, reason: '__proto__' }, { ...incident, outcome: 'unexpected' },
        { ...incident, elapsed_ms: -1 }, { ...incident, elapsed_ms: 0.5 }, { ...incident, elapsed_ms: 86400001 },
        { ...incident, elapsed_ms: '1000' }, { ...incident, outcome: 'prolonged', elapsed_ms: 59999 },
        { ...incident, sidecar_incident_id: 'private' }, { ...incident, sidecar_incident_id: null },
    ]) assert.equal((await f.handle(request(body))).status, 400);
    assert.equal(f.claims.length, 0);
    assert.equal(f.sends.length, 0);
    assert.equal((await f.handle(new Request('https://edge.invalid', {
        method: 'POST', headers: { 'Content-Type': 'text/plain' }, body: '{}',
    }))).status, 400);
    assert.equal((await f.handle(new Request('https://edge.invalid', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{',
    }))).status, 400);
});

Deno.test('bounded body rejects advertised and streamed oversize before claiming', async () => {
    const f = setup();
    assert.equal((await f.handle(request(incident, { 'Content-Length': '2049' }))).status, 413);
    const stream = new ReadableStream<Uint8Array>({
        start(controller) {
            controller.enqueue(new Uint8Array(1500));
            controller.enqueue(new Uint8Array(1500));
            controller.close();
        },
    });
    assert.equal((await f.handle(new Request('https://edge.invalid', {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: stream,
    }))).status, 413);
    assert.equal(f.claims.length, 0);
});

Deno.test('prolonged and recovery keep Korean status/duration with unsafe business names excluded', async () => {
    for (const business of ['owner@example.invalid', '<!channel>', 'https://private.invalid', null]) {
        const f = setup();
        f.deps.businessName = async () => business;
        const response = await f.handle(request({ ...incident, outcome: 'prolonged', elapsed_ms: 61000 }));
        assert.equal(response.status, 200);
        const text = JSON.stringify(f.sends[0]);
        assert.match(text, /사업장 11111111/);
        assert.match(text, /연결 이상 지속 · 1분 1초/);
        assert.doesNotMatch(text, /@|https:|channel/);
    }
    const f = setup();
    assert.equal((await f.handle(request({ ...incident, outcome: 'recovered', elapsed_ms: 86400000 }))).status, 200);
    assert.match(JSON.stringify(f.sends[0]), /온도 수신 복구 · 1440분 0초/);
    assert.match(JSON.stringify(f.sends[0]), /최초 증상: 온도 수신 지연/);
    assert.match(JSON.stringify(f.sends[0]), /로스팅 중/);
});

Deno.test('optional business label failure falls back to verified owner reference', async () => {
    const f = setup();
    f.deps.businessName = async () => { throw new Error('private database details'); };
    assert.equal((await f.handle(request())).status, 200);
    assert.match(JSON.stringify(f.sends[0]), /사업장 11111111/);
    assert.doesNotMatch(JSON.stringify(f.sends[0]), /private database details/);
});

Deno.test('dedicated webhook workspace is mandatory, with no general webhook fallback or claim', async () => {
    for (const webhook of [undefined, '', SLACK_BASE + 'TOTHER/B0/synthetic',
        WEBHOOK + '?secret=private', WEBHOOK + '#private', WEBHOOK.replace('https:', 'http:'),
        WEBHOOK.replace('hooks.slack.com', 'hooks.slack.com.evil.invalid')]) {
        assert.equal(validWebhook(webhook), false);
        const f = setup();
        f.deps.webhook = () => webhook;
        const response = await f.handle(request());
        assert.equal(response.status, 503);
        assert.equal((await response.json()).retryable, false);
        assert.equal(f.claims.length, 0);
        assert.equal(f.sends.length, 0);
    }
    assert.equal(validWebhook(WEBHOOK), true);
});

Deno.test('durable claim statuses suppress duplicates, late delivery and actor/workspace flooding', async () => {
    for (const status of ['duplicate', 'out_of_order', 'rate_limited']) {
        const f = setup();
        f.deps.claim = async () => status;
        assert.deepEqual(await (await f.handle(request())).json(), { ok: true, status: 'suppressed' });
        assert.equal(f.sends.length, 0);
    }
    for (const [status, code] of [['forbidden', 403], ['invalid', 400], ['unknown', 503]] as const) {
        const f = setup();
        f.deps.claim = async () => status;
        assert.equal((await f.handle(request())).status, code);
        assert.equal(f.sends.length, 0);
    }
});

Deno.test('independent workers send once and an ambiguous send stays consumed on retry', async () => {
    for (const fails of [false, true]) {
        const f = setup();
        const claimed = new Set<string>();
        f.deps.claim = async (_actor, _owner, value) => {
            const key = `${value.incident_id}:${value.outcome}`;
            if (claimed.has(key)) return 'duplicate';
            claimed.add(key);
            return 'claimed';
        };
        f.deps.send = async (_url, payload) => {
            f.sends.push(payload);
            if (fails) throw new Error('private webhook timed out after acceptance');
            return true;
        };
        const handlers = [createHandler(f.deps), createHandler(f.deps)];
        const responses = await Promise.all(handlers.map((handle) => handle(request())));
        assert.equal(f.sends.length, 1);
        assert.deepEqual(responses.map((r) => r.status).sort((a, b) => a - b), fails ? [200, 502] : [200, 200]);
        if (fails) assert.equal((await responses.find((r) => r.status === 502)!.json()).retryable, false);
        assert.equal((await handlers[0](request())).status, 200);
        assert.equal(f.sends.length, 1);
    }
});

Deno.test('preparation failures are retryable but claimed delivery failures never are', async () => {
    const f = setup();
    f.deps.claim = async () => { throw new Error('private db error'); };
    const failed = await f.handle(request());
    assert.equal(failed.status, 503);
    assert.equal((await failed.json()).retryable, true);
    assert.equal(f.sends.length, 0);
    f.deps.claim = async () => 'claimed';
    f.deps.send = async () => false;
    const delivery = await f.handle(request());
    assert.equal(delivery.status, 502);
    assert.equal((await delivery.json()).retryable, false);
});

Deno.test('Slack sender handles HTTP failure and timeout with no secret logs or redirects', async () => {
    const originalFetch = globalThis.fetch;
    const originalError = console.error;
    const logs: unknown[][] = [];
    console.error = (...args) => logs.push(args);
    try {
        globalThis.fetch = async (url, init) => {
            assert.equal(url, WEBHOOK);
            assert.equal(init?.redirect, 'error');
            assert.equal(init?.method, 'POST');
            assert.ok(init?.signal instanceof AbortSignal);
            return new Response('private response body', { status: 429 });
        };
        assert.equal(await postMachineSlack(WEBHOOK, { text: 'fixed', blocks: [] }), false);
        globalThis.fetch = async () => { throw new Error(WEBHOOK); };
        assert.equal(await postMachineSlack(WEBHOOK, { text: 'fixed', blocks: [] }), false);
        assert.doesNotMatch(JSON.stringify(logs), /syntheticsecret|hooks.slack.com|private response/);
        globalThis.fetch = async () => new Response('ok');
        assert.equal(await postMachineSlack(WEBHOOK, { text: 'fixed', blocks: [] }), true);
    } finally {
        globalThis.fetch = originalFetch;
        console.error = originalError;
    }
});
