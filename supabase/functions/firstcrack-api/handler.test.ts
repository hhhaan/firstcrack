import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signCursor } from './cursor.ts';
import { MAX_CURVE_BYTES } from './curves.ts';
import { type ApiDependencies, type ApiGateway, type CurveObject, createApiHandler } from './handler.ts';

const KEY = `fcsk_live_${'Ab3d'.repeat(10)}x9Q`;
const SECRET = 's'.repeat(40);
const OWNER = '22222222-2222-4222-8222-222222222222';
const ROAST = '7f2e91c4-1111-4111-8111-111111111111';
const BASE = 'https://project.example/functions/v1/firstcrack-api';

const keyHit = vi.fn<ApiGateway['keyHit']>();
const read = vi.fn<ApiGateway['read']>();
const getCurve = vi.fn<(key: string) => Promise<CurveObject | null>>();
const reportError = vi.fn<ApiDependencies['reportError']>();
const gatewayFactory = vi.fn(() => ({ keyHit, read }));

function handlerWith(overrides: Partial<ApiDependencies> = {}) {
    return createApiHandler({
        enabled: true,
        cursorSecret: SECRET,
        gateway: gatewayFactory,
        getCurve,
        reportError,
        ...overrides,
    });
}
let handler = handlerWith();

function get(path: string, headers: Record<string, string> = {}, base = BASE) {
    return handler(new Request(`${base}${path}`, { headers: { Authorization: `Bearer ${KEY}`, ...headers } }));
}
type Body = Record<string, unknown> & { error: { code: string }; next_cursor: string | null; openapi: string };
const body = async (res: Response) => (await res.json()) as Body;
const textStream = (text: string) => new Response(text).body as ReadableStream<Uint8Array>;
const expectNoDb = () => {
    expect(keyHit).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
};

beforeEach(() => {
    vi.clearAllMocks();
    handler = handlerWith();
    keyHit.mockResolvedValue({ ok: true });
    read.mockResolvedValue({ data: { items: [], next: null } });
    reportError.mockResolvedValue();
});

describe('flag, method, Origin, path', () => {
    it('answers the deploy probe (POST to the bare function, flag off, no secrets) with 405 before anything else', async () => {
        const off = createApiHandler({
            enabled: false,
            cursorSecret: undefined,
            gateway: () => {
                throw new Error('FIRSTCRACK_API_DATABASE_URL is not configured');
            },
            getCurve,
            reportError,
        });
        const res = await off(
            new Request(BASE, { method: 'POST', headers: { Authorization: 'Bearer anon' }, body: '{}' }),
        );
        expect(res.status).toBe(405);
        expect(res.headers.get('Allow')).toBe('GET');
        expect((await body(res)).error.code).toBe('method_not_allowed');
        expect(reportError).not.toHaveBeenCalled();
    });

    it('returns 503 unavailable for every GET while the flag is off, without reporting', async () => {
        handler = handlerWith({ enabled: false });
        for (const path of ['/v1/me', '/v1/openapi.json', '/nope']) {
            const res = await get(path);
            expect(res.status).toBe(503);
            expect((await body(res)).error.code).toBe('unavailable');
        }
        expectNoDb();
        expect(reportError).not.toHaveBeenCalled();
    });

    it.each(['POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS', 'HEAD'])('rejects %s with 405', async (method) => {
        const res = await handler(new Request(`${BASE}/v1/me`, { method }));
        expect(res.status).toBe(405);
        expectNoDb();
    });

    it('rejects any request with an Origin header as browser_not_allowed', async () => {
        const res = await get('/v1/me', { Origin: 'https://evil.example' });
        expect(res.status).toBe(403);
        expect((await body(res)).error.code).toBe('browser_not_allowed');
        expect(res.headers.get('Access-Control-Allow-Origin')).toBeNull();
        expectNoDb();
    });

    it('accepts the gateway-forwarded prefix as well as the public function path', async () => {
        read.mockResolvedValue({ data: { workspace: { id: OWNER, name: 'X' }, plan: 'pro_plus', key: {} } });
        expect((await get('/v1/me')).status).toBe(200);
        expect((await get('/v1/me', {}, 'http://worker/firstcrack-api')).status).toBe(200);
        expect((await get('/v1/me/', {}, 'http://worker/firstcrack-api')).status).toBe(200);
    });

    it.each([
        '',
        '/v1',
        '/v2/me',
        `/v1/orders/${ROAST}`,
        '/v1/stock',
        '/v1/stock/blends',
        `/v1/beans/${ROAST}/curves`,
        `/v1/roasts/${ROAST}/curves/x`,
        '/v1/unknown',
    ])('returns 404 not_found for %s without a DB call', async (path) => {
        const res = await get(path);
        expect(res.status).toBe(404);
        expect((await body(res)).error.code).toBe('not_found');
        expectNoDb();
    });

    it('does not serve other functions’ paths', async () => {
        const res = await handler(new Request('https://project.example/functions/v1/firstcrack-apix/v1/me'));
        expect(res.status).toBe(404);
    });

    it('sets Cache-Control: no-store on success and error responses', async () => {
        expect((await get('/v1/beans')).headers.get('Cache-Control')).toBe('no-store');
        expect((await get('/v1/nope')).headers.get('Cache-Control')).toBe('no-store');
        expect((await handler(new Request(`${BASE}/v1/me`, { method: 'POST' }))).headers.get('Cache-Control')).toBe(
            'no-store',
        );
    });
});

describe('key format', () => {
    it.each([
        ['missing', {}],
        ['not Bearer', { Authorization: `Basic ${KEY}` }],
        ['wrong prefix', { Authorization: `Bearer fcsk_test_${'A'.repeat(43)}` }],
        ['short', { Authorization: `Bearer fcsk_live_${'A'.repeat(42)}` }],
        ['bad character', { Authorization: `Bearer fcsk_live_${'A'.repeat(42)}+` }],
    ])('returns 401 invalid_key without a DB call when the key is %s', async (_label, headers) => {
        const res = await handler(new Request(`${BASE}/v1/me`, { headers }));
        expect(res.status).toBe(401);
        expect((await body(res)).error.code).toBe('invalid_key');
        expectNoDb();
    });

    it('does not accept a key in the query string', async () => {
        const res = await handler(new Request(`${BASE}/v1/me?api_key=${KEY}`));
        expect(res.status).toBe(400);
        expectNoDb();
    });

    it('sends the SHA-256 hex of the key, never the key', async () => {
        await get('/v1/beans');
        const hash = keyHit.mock.calls[0][0];
        expect(hash).toMatch(/^[0-9a-f]{64}$/);
        expect(read.mock.calls[0][0]).toBe(hash);
        expect(JSON.stringify([keyHit.mock.calls, read.mock.calls])).not.toContain(KEY);
    });
});

describe('query parameters', () => {
    it.each([
        '/v1/beans?foo=1',
        '/v1/beans?limit=0',
        '/v1/beans?limit=101',
        '/v1/beans?limit=1.5',
        '/v1/beans?limit=10&limit=20',
        '/v1/beans?limit=',
        '/v1/beans?updated_since=2026-12-01',
        '/v1/beans?updated_since=2026-12-01T00:00:00',
        '/v1/beans?updated_since=2026-02-30T00:00:00Z',
        '/v1/beans?roasted_from=2026-11-01',
        '/v1/me?limit=5',
        `/v1/beans/${ROAST}?limit=5`,
        '/v1/beans/not-a-uuid',
        '/v1/stock/green?updated_since=2026-12-01T00:00:00Z',
        `/v1/orders?bean_id=${ROAST}`,
        '/v1/roasts?roasted_from=2026-13-01',
        '/v1/roasts?roasted_to=2026-11-31',
        '/v1/roasts?roasted_from=2026-11-02&roasted_to=2026-11-01',
        '/v1/roasts?bean_id=123',
        `/v1/roasts?profile_id=${ROAST}x`,
        '/v1/plans',
        '/v1/plans?from=2026-12-01',
        '/v1/plans?from=2026-12-08&to=2026-12-01',
        '/v1/plans?from=2026-01-01&to=2026-04-04',
        '/v1/plans?from=2026-12-01&to=2026-12-07&cursor=x',
        '/v1/beans?cursor=not-a-cursor',
    ])('rejects %s with 400 before the DB', async (path) => {
        const res = await get(path);
        expect(res.status).toBe(400);
        expect((await body(res)).error.code).toBe('invalid_request');
        expectNoDb();
    });

    it('passes the four roasts filters, the limit and updated_since to api_read', async () => {
        const upper = ROAST.toUpperCase();
        await get(
            `/v1/roasts?roasted_from=2026-11-01&roasted_to=2026-11-30&bean_id=${upper}&profile_id=${ROAST}&limit=20&updated_since=2026-11-26T00:00:00.123%2B09:00`,
        );
        expect(read).toHaveBeenCalledWith(expect.any(String), 'roasts.list', {
            limit: 20,
            updated_since: '2026-11-26T00:00:00.123+09:00',
            roasted_from: '2026-11-01',
            roasted_to: '2026-11-30',
            bean_id: ROAST,
            profile_id: ROAST,
        });
    });

    it('defaults limit to 50 and accepts 100', async () => {
        await get('/v1/orders');
        expect(read).toHaveBeenLastCalledWith(expect.any(String), 'orders.list', { limit: 50 });
        await get('/v1/orders?limit=100');
        expect(read).toHaveBeenLastCalledWith(expect.any(String), 'orders.list', { limit: 100 });
    });

    it('accepts a 92-day plans range and passes it through', async () => {
        read.mockResolvedValue({ data: { days: [] } });
        const res = await get('/v1/plans?from=2026-01-01&to=2026-04-04');
        expect(res.status).toBe(400);
        const ok = await get('/v1/plans?from=2026-01-01&to=2026-04-03');
        expect(ok.status).toBe(200);
        expect(read).toHaveBeenCalledWith(expect.any(String), 'plans', { from: '2026-01-01', to: '2026-04-03' });
        expect(await body(ok)).toEqual({ days: [] });
    });
});

describe('DB calls and error mapping', () => {
    it('makes exactly two DB calls per request, key hit first', async () => {
        read.mockResolvedValue({ data: { id: ROAST } });
        await get(`/v1/roasts/${ROAST}`);
        expect(keyHit).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledTimes(1);
        expect(read).toHaveBeenCalledWith(expect.any(String), 'roasts.get', { id: ROAST });
        expect(keyHit.mock.invocationCallOrder[0]).toBeLessThan(read.mock.invocationCallOrder[0]);
    });

    it('stops after api_key_hit when the key is unknown', async () => {
        keyHit.mockResolvedValue({ error: 'invalid_key' });
        const res = await get('/v1/me');
        expect(res.status).toBe(401);
        expect(read).not.toHaveBeenCalled();
    });

    it.each([
        [23, '23'],
        [0, '1'],
        [600, '60'],
        [2.2, '3'],
        ['x', '60'],
    ])('returns 429 with Retry-After for retry_after=%s', async (retryAfter, header) => {
        keyHit.mockResolvedValue({ error: 'rate_limited', retry_after: retryAfter });
        const res = await get('/v1/me');
        expect(res.status).toBe(429);
        expect(res.headers.get('Retry-After')).toBe(header);
        expect((await body(res)).error.code).toBe('rate_limited');
        expect(read).not.toHaveBeenCalled();
        expect(reportError).not.toHaveBeenCalled();
    });

    it.each([
        ['invalid_request', 400],
        ['invalid_key', 401],
        ['insufficient_plan', 403],
        ['not_found', 404],
        ['curve_not_found', 404],
    ])('maps api_read %s to %i without a Sentry report', async (code, status) => {
        read.mockResolvedValue({ error: code });
        const res = await get(`/v1/beans/${ROAST}`);
        expect(res.status).toBe(status);
        expect((await body(res)).error.code).toBe(code);
        expect(reportError).not.toHaveBeenCalled();
    });

    it.each([
        ['an unknown key_hit result', () => keyHit.mockResolvedValue({ surprise: true }), 'key_hit'],
        ['a null key_hit result', () => keyHit.mockResolvedValue(null), 'key_hit'],
        ['a thrown key_hit', () => keyHit.mockRejectedValue(new Error('connect ECONNREFUSED')), 'key_hit'],
        ['an unknown api_read error', () => read.mockResolvedValue({ error: 'boom' }), 'read'],
        ['a null api_read result', () => read.mockResolvedValue(null), 'read'],
        ['a thrown api_read', () => read.mockRejectedValue(new Error('statement timeout')), 'read'],
        ['a malformed list payload', () => read.mockResolvedValue({ data: { rows: [] } }), 'response'],
        ['a malformed next', () => read.mockResolvedValue({ data: { items: [], next: { id: 'x' } } }), 'response'],
        [
            'a missing gateway credential',
            () =>
                gatewayFactory.mockImplementationOnce(() => {
                    throw new Error('FIRSTCRACK_API_DATABASE_URL is not configured');
                }),
            'config',
        ],
    ])('answers 503 and reports once for %s', async (_label, arrange, stage) => {
        arrange();
        const res = await get('/v1/beans');
        expect(res.status).toBe(503);
        expect((await body(res)).error.code).toBe('unavailable');
        expect(reportError).toHaveBeenCalledTimes(1);
        expect(reportError.mock.calls[0][1]).toBe(stage);
        expect(JSON.stringify(reportError.mock.calls)).not.toContain(KEY);
    });

    it('answers 503 and reports once when the cursor secret is missing, before the DB', async () => {
        handler = handlerWith({ cursorSecret: 'short' });
        const res = await get('/v1/beans');
        expect(res.status).toBe(503);
        expect(reportError).toHaveBeenCalledTimes(1);
        expect(reportError.mock.calls[0][1]).toBe('config');
        expectNoDb();
    });

    it('shapes single, me, and stock payloads', async () => {
        read.mockResolvedValue({ data: { id: ROAST, name: 'Guji' } });
        expect(await body(await get(`/v1/beans/${ROAST}`))).toEqual({ id: ROAST, name: 'Guji' });
        read.mockResolvedValue({ data: { items: [{ bean_id: ROAST, on_hand_grams: -5 }] } });
        const stock = await get('/v1/stock/green');
        expect(read).toHaveBeenLastCalledWith(expect.any(String), 'stock.green', {});
        expect(await body(stock)).toEqual({ items: [{ bean_id: ROAST, on_hand_grams: -5 }], next_cursor: null });
    });
});

describe('cursor', () => {
    const page = (items: unknown[], next: unknown) => read.mockResolvedValueOnce({ data: { items, next } });

    it('round-trips next with the exact updated_at string, so equal timestamps on a page boundary are kept', async () => {
        const boundary = { updated_at: '2026-12-01T00:00:00.123456+00:00', id: ROAST };
        page([{ id: ROAST }], boundary);
        const first = await body(await get('/v1/beans?limit=1'));
        expect(first.next_cursor).toEqual(expect.any(String));
        expect(first.next_cursor).not.toContain(ROAST);

        page([], null);
        const second = await body(await get(`/v1/beans?limit=1&cursor=${first.next_cursor}`));
        expect(read).toHaveBeenLastCalledWith(expect.any(String), 'beans.list', { limit: 1, after: boundary });
        expect(second).toEqual({ items: [], next_cursor: null });
    });

    it('rejects a tampered cursor with 400 and no DB call', async () => {
        const cursor = await signCursor(SECRET, 'beans.list', { updated_at: '2026-12-01T00:00:00+00:00', id: ROAST });
        const [payload, mac] = cursor.split('.');
        const forged = await signCursor(SECRET, 'beans.list', { updated_at: '2027-01-01T00:00:00+00:00', id: ROAST });
        for (const bad of [
            `${forged.split('.')[0]}.${mac}`,
            `${payload}.${mac.slice(0, -1)}${mac.endsWith('A') ? 'B' : 'A'}`,
            await signCursor('t'.repeat(40), 'beans.list', { updated_at: '2026-12-01T00:00:00+00:00', id: ROAST }),
        ]) {
            const res = await get(`/v1/beans?cursor=${bad}`);
            expect(res.status).toBe(400);
            expect((await body(res)).error.code).toBe('invalid_request');
        }
        expectNoDb();
    });

    it('rejects a cursor issued for another endpoint', async () => {
        const cursor = await signCursor(SECRET, 'beans.list', { updated_at: '2026-12-01T00:00:00+00:00', id: ROAST });
        const res = await get(`/v1/roasts?cursor=${cursor}`);
        expect(res.status).toBe(400);
        expectNoDb();
    });

    it('rejects a validly signed cursor whose payload is not a position', async () => {
        const encoder = new TextEncoder();
        const payload = btoa(JSON.stringify(['yesterday', ROAST])).replace(/=+$/, '');
        const key = await crypto.subtle.importKey(
            'raw',
            encoder.encode(SECRET),
            { name: 'HMAC', hash: 'SHA-256' },
            false,
            ['sign'],
        );
        const mac = new Uint8Array(await crypto.subtle.sign('HMAC', key, encoder.encode(`beans.list\n${payload}`)));
        const sig = btoa(String.fromCharCode(...mac))
            .replace(/\+/g, '-')
            .replace(/\//g, '_')
            .replace(/=+$/, '');
        const res = await get(`/v1/beans?cursor=${payload}.${sig}`);
        expect(res.status).toBe(400);
        expectNoDb();
    });
});

describe('curves', () => {
    const curveKey = `profiles/${OWNER}/${ROAST}.tsv`;
    const tsv = [
        'time\tbt\tet\tror\theater\tfan\tdrum\theater_set\tet_raw\tbt_raw\tror_et\tsensor_timestamp\tsensor_clock\textra_readings',
        '# processing\t{"algorithm_version":"1"}',
        '0.00\t205\t231.4\t-30\t80\t50\t60\t80\t231\t205\t1\t12.3\tabc:1\t[]',
        '1.00\t183.6\t229.8\t-20\t80\t50\t60\t80\t229\t183\t1\t13.3\tabc:1\t[]',
    ].join('\n');

    beforeEach(() => {
        read.mockResolvedValue({ data: { key: curveKey } });
    });

    it('reads the server-assembled key and returns only BT and ET', async () => {
        getCurve.mockResolvedValue({ contentLength: tsv.length, body: textStream(tsv) });
        const res = await get(`/v1/roasts/${ROAST}/curves`);
        expect(res.status).toBe(200);
        expect(read).toHaveBeenCalledWith(expect.any(String), 'roast_curve_path', { id: ROAST });
        expect(getCurve).toHaveBeenCalledWith(curveKey);
        const json = await body(res);
        expect(json).toEqual({
            curves: [
                {
                    name: 'bean_temperature',
                    unit: 'CELSIUS',
                    points: [
                        { time_ms: 0, value: 205 },
                        { time_ms: 1000, value: 183.6 },
                    ],
                },
                {
                    name: 'environment_temperature',
                    unit: 'CELSIUS',
                    points: [
                        { time_ms: 0, value: 231.4 },
                        { time_ms: 1000, value: 229.8 },
                    ],
                },
            ],
        });
        expect(JSON.stringify(json)).not.toMatch(/ror|heater|fan|drum|raw|sensor|extra/);
    });

    it('returns 422 from ContentLength without reading the body', async () => {
        const pull = vi.fn();
        const body = new ReadableStream<Uint8Array>({ pull }, { highWaterMark: 0 });
        getCurve.mockResolvedValue({ contentLength: MAX_CURVE_BYTES + 1, body });
        const res = await get(`/v1/roasts/${ROAST}/curves`);
        expect(res.status).toBe(422);
        expect((await res.json()).error.code).toBe('curve_too_large');
        expect(pull).not.toHaveBeenCalled();
        expect(reportError).not.toHaveBeenCalled();
    });

    it('returns 422 when the stream exceeds 5 MB without a ContentLength', async () => {
        const chunk = new Uint8Array(1024 * 1024);
        let sent = 0;
        const body = new ReadableStream<Uint8Array>({
            pull(controller) {
                sent += 1;
                if (sent > 10) controller.close();
                else controller.enqueue(chunk);
            },
        });
        getCurve.mockResolvedValue({ body });
        const res = await get(`/v1/roasts/${ROAST}/curves`);
        expect(res.status).toBe(422);
        expect(sent).toBeLessThanOrEqual(7);
    });

    it('returns 422 when a curve has more than 20,000 points', async () => {
        const rows = Array.from({ length: 20_001 }, (_, i) => `${i}\t200\t`).join('\n');
        getCurve.mockResolvedValue({ body: textStream(`time\tbt\tet\n${rows}`) });
        const res = await get(`/v1/roasts/${ROAST}/curves`);
        expect(res.status).toBe(422);
    });

    it('returns 404 curve_not_found when the object is missing', async () => {
        getCurve.mockResolvedValue(null);
        const res = await get(`/v1/roasts/${ROAST}/curves`);
        expect(res.status).toBe(404);
        expect((await res.json()).error.code).toBe('curve_not_found');
        expect(reportError).not.toHaveBeenCalled();
    });

    it('returns 404 curve_not_found from the DB without touching R2', async () => {
        read.mockResolvedValue({ error: 'curve_not_found' });
        const res = await get(`/v1/roasts/${ROAST}/curves`);
        expect(res.status).toBe(404);
        expect(getCurve).not.toHaveBeenCalled();
    });

    it.each([
        ['another roast', `profiles/${OWNER}/33333333-3333-4333-8333-333333333333.tsv`],
        ['a BBP file', `profiles/${OWNER}/${ROAST}.bbp.tsv`],
        ['a traversal', `profiles/${OWNER}/../x/${ROAST}.tsv`],
        ['a missing key', undefined],
    ])('never reads R2 when api_read returns %s', async (_label, key) => {
        read.mockResolvedValue({ data: key === undefined ? {} : { key } });
        const res = await get(`/v1/roasts/${ROAST}/curves`);
        expect(res.status).toBe(503);
        expect(getCurve).not.toHaveBeenCalled();
        expect(reportError).toHaveBeenCalledTimes(1);
    });

    it('answers 503 and reports once when R2 fails', async () => {
        getCurve.mockRejectedValue(new Error('R2 credentials are not configured'));
        const res = await get(`/v1/roasts/${ROAST}/curves`);
        expect(res.status).toBe(503);
        expect(reportError).toHaveBeenCalledTimes(1);
        expect(reportError.mock.calls[0][1]).toBe('r2');
    });
});

describe('OpenAPI document', () => {
    it('is served without a key or DB call', async () => {
        const res = await handler(new Request(`${BASE}/v1/openapi.json`));
        expect(res.status).toBe(200);
        expect((await body(res)).openapi).toBe('3.1.0');
        expectNoDb();
    });
});
