import { type CursorPosition, isCursorPosition, MIN_CURSOR_SECRET_LENGTH, signCursor, verifyCursor } from './cursor.ts';
import { MAX_CURVE_BYTES, parseCurveTsv, readCapped } from './curves.ts';
import { OPENAPI_SPEC } from './openapi.ts';
import { apiPath, type Route, resolveRoute } from './routes.ts';

/** The two DB calls of `CONTRACT.md`. Each runs in its own transaction; results are raw `jsonb`. */
export type ApiGateway = {
    keyHit: (hash: string) => Promise<unknown>;
    read: (hash: string, op: string, args: Record<string, unknown>) => Promise<unknown>;
};
export type CurveObject = { contentLength?: number; body: ReadableStream<Uint8Array> | null };
/** Fixed codes for the one Sentry report each failure path makes. */
export type FailureStage = 'config' | 'key_hit' | 'read' | 'response' | 'r2';

export type ApiDependencies = {
    enabled: boolean;
    cursorSecret: string | undefined;
    /** Built lazily; may throw when the credential is missing or invalid. */
    gateway: () => ApiGateway;
    /** Null when the object does not exist. Throws for any other storage failure. */
    getCurve: (key: string) => Promise<CurveObject | null>;
    reportError: (error: unknown, stage: FailureStage) => Promise<void>;
};

type ErrorCode =
    | 'invalid_request'
    | 'invalid_key'
    | 'browser_not_allowed'
    | 'insufficient_plan'
    | 'not_found'
    | 'curve_not_found'
    | 'method_not_allowed'
    | 'curve_too_large'
    | 'rate_limited'
    | 'unavailable';

const ERRORS: Record<ErrorCode, { status: number; message: string }> = {
    invalid_request: { status: 400, message: 'The request is invalid.' },
    invalid_key: { status: 401, message: 'The API key is missing or invalid.' },
    browser_not_allowed: {
        status: 403,
        message: 'Requests from a browser are not allowed. Call the API from your server.',
    },
    insufficient_plan: {
        status: 403,
        message: 'The workspace plan does not include API access. Pro+ or higher is required.',
    },
    not_found: { status: 404, message: 'The resource was not found.' },
    curve_not_found: { status: 404, message: 'This roast has no saved curve.' },
    method_not_allowed: { status: 405, message: 'Only GET is supported.' },
    curve_too_large: { status: 422, message: 'The curve exceeds the processing limit.' },
    rate_limited: { status: 429, message: 'Too many requests. Retry after the number of seconds in Retry-After.' },
    unavailable: { status: 503, message: 'The API is temporarily unavailable. Retry later.' },
};

/** Codes `api_read` may return, per `CONTRACT.md`. Anything else is a server fault. */
const READ_ERRORS = new Set<ErrorCode>([
    'invalid_key',
    'insufficient_plan',
    'not_found',
    'curve_not_found',
    'invalid_request',
]);

const KEY_RE = /^fcsk_live_[A-Za-z0-9_-]{43}$/;
const BEARER_RE = /^Bearer ([^\s]+)$/i;
const CURVE_KEY_RE = /^profiles\/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/([0-9a-f-]{36})\.tsv$/;

class ServerFault extends Error {
    constructor(
        readonly stage: FailureStage,
        message: string,
        readonly detail?: unknown,
    ) {
        super(message);
        this.name = 'FirstcrackApiFault';
    }
}

function respond(body: unknown, status = 200, extra: Record<string, string> = {}): Response {
    return Response.json(body, { status, headers: { 'Cache-Control': 'no-store', ...extra } });
}

function fail(code: ErrorCode, message?: string, extra?: Record<string, string>): Response {
    const { status, message: fallback } = ERRORS[code];
    return respond({ error: { code, message: message ?? fallback } }, status, extra);
}

async function sha256Hex(text: string): Promise<string> {
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(text));
    return Array.from(new Uint8Array(digest), (byte) => byte.toString(16).padStart(2, '0')).join('');
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    !!value && typeof value === 'object' && !Array.isArray(value);

/** Run a dependency call; any throw becomes a fault of that stage (one report, 503). */
async function attempt<T>(stage: FailureStage, run: () => Promise<T>): Promise<T> {
    try {
        return await run();
    } catch (error) {
        if (error instanceof ServerFault) throw error;
        throw new ServerFault(stage, `firstcrack-api ${stage} failed`, error);
    }
}

const noDbOp = () => new ServerFault('response', 'The OpenAPI route has no DB op');

function opFor(route: Route): { op: string; args: Record<string, unknown> } {
    switch (route.kind) {
        case 'openapi':
            throw noDbOp();
        case 'me':
            return { op: 'me', args: {} };
        case 'list':
            return { op: route.op, args: route.args };
        case 'get':
            return { op: route.op, args: { id: route.id } };
        case 'curves':
            return { op: 'roast_curve_path', args: { id: route.id } };
        case 'plans':
            return { op: 'plans', args: { from: route.from, to: route.to } };
        case 'stock':
            return { op: route.op, args: {} };
    }
}

/**
 * GET-only REST handler. Order: method → flag → Origin → path → params → key format → cursor →
 * `api_key_hit` → `api_read` (→ R2 for curves). Validation failures never reach the DB.
 */
export function createApiHandler(deps: ApiDependencies) {
    const shape = async (route: Route, data: unknown, secret: string | undefined, op: string): Promise<Response> => {
        switch (route.kind) {
            case 'openapi':
                throw noDbOp();
            case 'list': {
                if (!isRecord(data) || !Array.isArray(data.items))
                    throw new ServerFault('response', `Malformed ${op} payload`);
                const next = data.next ?? null;
                if (next !== null && !isCursorPosition(next)) throw new ServerFault('response', `Malformed ${op} next`);
                const nextCursor = next === null ? null : await signCursor(secret ?? '', op, next as CursorPosition);
                return respond({ items: data.items, next_cursor: nextCursor });
            }
            case 'stock':
                if (!isRecord(data) || !Array.isArray(data.items))
                    throw new ServerFault('response', `Malformed ${op} payload`);
                return respond({ items: data.items, next_cursor: null });
            case 'plans':
                if (!isRecord(data) || !Array.isArray(data.days))
                    throw new ServerFault('response', 'Malformed plans payload');
                return respond({ days: data.days });
            case 'me':
            case 'get':
                if (!isRecord(data)) throw new ServerFault('response', `Malformed ${op} payload`);
                return respond(data);
            case 'curves':
                return curves(route.id, data);
        }
    };

    const curves = async (id: string, data: unknown): Promise<Response> => {
        const key = isRecord(data) && typeof data.key === 'string' ? data.key : '';
        // The DB assembles the key from the owner and row; anything else is a server bug, never a path to read.
        if (CURVE_KEY_RE.exec(key)?.[1] !== id) throw new ServerFault('response', 'Malformed roast_curve_path payload');
        const object = await attempt('r2', () => deps.getCurve(key));
        if (!object) return fail('curve_not_found');
        if (object.contentLength !== undefined && object.contentLength > MAX_CURVE_BYTES) {
            await object.body?.cancel().catch(() => {});
            return fail('curve_too_large');
        }
        const bytes = object.body
            ? await attempt('r2', () => readCapped(object.body as ReadableStream<Uint8Array>))
            : new Uint8Array();
        if (!bytes) return fail('curve_too_large');
        const parsed = parseCurveTsv(new TextDecoder().decode(bytes));
        if ('error' in parsed) return fail(parsed.error);
        return respond(parsed);
    };

    const serve = async (req: Request): Promise<Response> => {
        if (req.method !== 'GET') return fail('method_not_allowed', undefined, { Allow: 'GET' });
        if (!deps.enabled) return fail('unavailable');
        if (req.headers.has('Origin')) return fail('browser_not_allowed');

        const url = new URL(req.url);
        const path = apiPath(url.pathname);
        if (path === null) return fail('not_found');
        const route = resolveRoute(path, url.searchParams);
        if ('error' in route) return fail(route.error, 'message' in route ? route.message : undefined);
        if (route.kind === 'openapi') return respond(OPENAPI_SPEC);

        const key = BEARER_RE.exec(req.headers.get('Authorization') ?? '')?.[1];
        if (!key || !KEY_RE.test(key)) return fail('invalid_key');

        const { op, args } = opFor(route);
        const secret = deps.cursorSecret;
        if (route.kind === 'list') {
            if (!secret || secret.length < MIN_CURSOR_SECRET_LENGTH)
                throw new ServerFault('config', 'FIRSTCRACK_API_CURSOR_SECRET is missing or too short');
            if (route.cursor !== undefined) {
                const after = await verifyCursor(secret, op, route.cursor);
                if (!after) return fail('invalid_request', 'cursor is invalid');
                args.after = after;
            }
        }

        const hash = await sha256Hex(key);
        const gateway = await attempt('config', () => Promise.resolve(deps.gateway()));

        const hit = await attempt('key_hit', () => gateway.keyHit(hash));
        if (!isRecord(hit)) throw new ServerFault('key_hit', 'Malformed api_key_hit result');
        if (hit.error === 'invalid_key') return fail('invalid_key');
        if (hit.error === 'rate_limited') {
            const seconds = Number(hit.retry_after);
            const retry = Number.isFinite(seconds) ? Math.min(60, Math.max(1, Math.ceil(seconds))) : 60;
            return fail('rate_limited', undefined, { 'Retry-After': String(retry) });
        }
        if (hit.ok !== true) throw new ServerFault('key_hit', 'Unexpected api_key_hit result');

        const result = await attempt('read', () => gateway.read(hash, op, args));
        if (!isRecord(result)) throw new ServerFault('read', 'Malformed api_read result');
        if (typeof result.error === 'string') {
            if (!READ_ERRORS.has(result.error as ErrorCode))
                throw new ServerFault('read', `Unexpected api_read error for ${op}`);
            return fail(result.error as ErrorCode);
        }
        if (!('data' in result)) throw new ServerFault('read', 'Malformed api_read result');
        return shape(route, result.data, secret, op);
    };

    return async (req: Request): Promise<Response> => {
        try {
            return await serve(req);
        } catch (error) {
            // Every server-side failure answers the documented 503 and reports exactly once.
            const fault =
                error instanceof ServerFault
                    ? error
                    : new ServerFault('response', 'Unhandled firstcrack-api error', error);
            await deps.reportError(fault.detail ?? fault, fault.stage).catch(() => {});
            return fail('unavailable');
        }
    };
}
