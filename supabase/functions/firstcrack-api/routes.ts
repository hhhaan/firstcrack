/**
 * Public route table and request validation. Everything here runs before any DB call.
 * Field names and paths follow the public docs; the DB side is `CONTRACT.md`.
 */

export type ListOp =
    | 'beans.list'
    | 'blends.list'
    | 'roasts.list'
    | 'profiles.list'
    | 'cuppings.list'
    | 'products.list'
    | 'orders.list';
export type GetOp = 'beans.get' | 'blends.get' | 'roasts.get' | 'profiles.get' | 'cuppings.get' | 'products.get';
export type StockOp = 'stock.green' | 'stock.roasted' | 'stock.products';

/** What the handler does once the request is valid. `args` is passed to `api_read` unchanged. */
export type Route =
    | { kind: 'openapi' }
    | { kind: 'me' }
    | { kind: 'list'; op: ListOp; args: ListArgs; cursor?: string }
    | { kind: 'get'; op: GetOp; id: string }
    | { kind: 'curves'; id: string }
    | { kind: 'plans'; from: string; to: string }
    | { kind: 'stock'; op: StockOp };

export type ListArgs = {
    limit: number;
    updated_since?: string;
    roasted_from?: string;
    roasted_to?: string;
    bean_id?: string;
    profile_id?: string;
};

export type RouteResult = Route | { error: 'not_found' } | { error: 'invalid_request'; message: string };

export const DEFAULT_LIMIT = 50;
export const MAX_LIMIT = 100;
export const MAX_PLAN_DAYS = 92;

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const DATE_RE = /^(\d{4})-(\d{2})-(\d{2})$/;
const TIMESTAMP_RE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,6})?(Z|[+-]\d{2}:\d{2})$/;
const LIMIT_RE = /^[1-9]\d{0,2}$/;
const CURSOR_RE = /^[A-Za-z0-9_-]{1,512}\.[A-Za-z0-9_-]{43}$/;

const LIST_PARAMS = ['updated_since', 'limit', 'cursor'];
const ROAST_FILTERS = ['roasted_from', 'roasted_to', 'bean_id', 'profile_id'];

/** Collections with both a list and a single-row endpoint. `orders` has a list only. */
const COLLECTIONS = ['beans', 'blends', 'roasts', 'profiles', 'cuppings', 'products'] as const;
const STOCK = ['green', 'roasted', 'products'] as const;

/** Router paths in OpenAPI template form. The spec test compares these to `openapi.json` `paths`. */
export const ROUTE_TEMPLATES = [
    '/v1/me',
    ...COLLECTIONS.flatMap((name) => [`/v1/${name}`, `/v1/${name}/{id}`]),
    '/v1/roasts/{id}/curves',
    '/v1/orders',
    '/v1/plans',
    ...STOCK.map((name) => `/v1/stock/${name}`),
    '/v1/openapi.json',
];

const invalid = (message: string) => ({ error: 'invalid_request' as const, message });

/**
 * The function is reached as `/functions/v1/firstcrack-api/v1/...` (public proxy) or
 * `/firstcrack-api/v1/...` (what the Supabase gateway forwards to the worker).
 * Returns the `/v1/...` rest, or null when the path is not under this function.
 */
export function apiPath(pathname: string): string | null {
    const match = /^(?:\/functions\/v1)?\/firstcrack-api(\/.*)?$/.exec(pathname);
    if (!match) return null;
    const rest = match[1] ?? '/';
    return rest.length > 1 && rest.endsWith('/') ? rest.slice(0, -1) : rest;
}

export function isRealDate(value: string): boolean {
    const match = DATE_RE.exec(value);
    if (!match) return false;
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, Number(match[3])));
    return date.toISOString().slice(0, 10) === value;
}

function isTimestamp(value: string): boolean {
    return TIMESTAMP_RE.test(value) && isRealDate(value.slice(0, 10)) && !Number.isNaN(Date.parse(value));
}

const dayNumber = (value: string) => Date.parse(`${value}T00:00:00Z`) / 86_400_000;

/** Single-valued query params; repeated or unknown names are rejected. */
function readParams(query: URLSearchParams, allowed: readonly string[]): Map<string, string> | { message: string } {
    const params = new Map<string, string>();
    for (const [name, value] of query) {
        if (!allowed.includes(name)) return { message: `Unknown parameter: ${name.slice(0, 40)}` };
        if (params.has(name)) return { message: `Parameter given more than once: ${name}` };
        if (value === '') return { message: `Parameter is empty: ${name}` };
        params.set(name, value);
    }
    return params;
}

function listRoute(op: ListOp, query: URLSearchParams, extra: readonly string[] = []): RouteResult {
    const params = readParams(query, [...LIST_PARAMS, ...extra]);
    if (!(params instanceof Map)) return invalid(params.message);
    const args: ListArgs = { limit: DEFAULT_LIMIT };

    const limit = params.get('limit');
    if (limit !== undefined) {
        if (!LIMIT_RE.test(limit) || Number(limit) > MAX_LIMIT)
            return invalid('limit must be an integer from 1 to 100');
        args.limit = Number(limit);
    }
    const since = params.get('updated_since');
    if (since !== undefined) {
        if (!isTimestamp(since)) return invalid('updated_since must be an ISO 8601 timestamp with a time zone');
        args.updated_since = since;
    }
    for (const name of ['roasted_from', 'roasted_to'] as const) {
        const value = params.get(name);
        if (value === undefined) continue;
        if (!isRealDate(value)) return invalid(`${name} must be a date in YYYY-MM-DD format`);
        args[name] = value;
    }
    if (args.roasted_from && args.roasted_to && args.roasted_from > args.roasted_to)
        return invalid('roasted_from must not be after roasted_to');
    for (const name of ['bean_id', 'profile_id'] as const) {
        const value = params.get(name);
        if (value === undefined) continue;
        if (!UUID_RE.test(value)) return invalid(`${name} must be a UUID`);
        args[name] = value.toLowerCase();
    }
    const cursor = params.get('cursor');
    if (cursor !== undefined && !CURSOR_RE.test(cursor)) return invalid('cursor is invalid');
    return cursor === undefined ? { kind: 'list', op, args } : { kind: 'list', op, args, cursor };
}

function noParams(query: URLSearchParams, route: Route): RouteResult {
    const params = readParams(query, []);
    return params instanceof Map ? route : invalid(params.message);
}

function plansRoute(query: URLSearchParams): RouteResult {
    const params = readParams(query, ['from', 'to']);
    if (!(params instanceof Map)) return invalid(params.message);
    const from = params.get('from');
    const to = params.get('to');
    if (!from || !to) return invalid('from and to are required');
    if (!isRealDate(from) || !isRealDate(to)) return invalid('from and to must be dates in YYYY-MM-DD format');
    const days = dayNumber(to) - dayNumber(from);
    if (days < 0) return invalid('from must not be after to');
    if (days > MAX_PLAN_DAYS) return invalid('to must be at most 92 days after from');
    return { kind: 'plans', from, to };
}

/** Resolve a `/v1/...` path and its query to a route, or the error the caller gets. */
export function resolveRoute(path: string, query: URLSearchParams): RouteResult {
    const parts = path.split('/').slice(1);
    if (parts[0] !== 'v1') return { error: 'not_found' };
    const [, name, id, tail, ...more] = parts;
    if (more.length > 0) return { error: 'not_found' };

    if (id === undefined) {
        if (name === 'me') return noParams(query, { kind: 'me' });
        if (name === 'openapi.json') return noParams(query, { kind: 'openapi' });
        if (name === 'plans') return plansRoute(query);
        if (name === 'orders') return listRoute('orders.list', query);
        if (name === 'roasts') return listRoute('roasts.list', query, ROAST_FILTERS);
        const collection = COLLECTIONS.find((c) => c === name);
        if (collection) return listRoute(`${collection}.list`, query);
        return { error: 'not_found' };
    }
    if (name === 'stock' && tail === undefined) {
        const stock = STOCK.find((s) => s === id);
        return stock ? noParams(query, { kind: 'stock', op: `stock.${stock}` }) : { error: 'not_found' };
    }
    const collection = COLLECTIONS.find((c) => c === name);
    if (!collection) return { error: 'not_found' };
    if (tail !== undefined && !(collection === 'roasts' && tail === 'curves')) return { error: 'not_found' };
    // A malformed ID in the path is a request error, not a missing row.
    if (!UUID_RE.test(id)) return invalid('id must be a UUID');
    const rowId = id.toLowerCase();
    if (tail === 'curves') return noParams(query, { kind: 'curves', id: rowId });
    return noParams(query, { kind: 'get', op: `${collection}.get`, id: rowId });
}
