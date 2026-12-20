import { errorMessage, isOpaqueNetworkError, isRequestTimeoutError } from './errorMessage';

/** Longer server messages are truncated so a toast stays one glanceable line block. */
const MAX_DETAIL_LENGTH = 160;

/**
 * Server guard codes raised by RPCs and constraints. The migrations pin these snake_case strings
 * as a client contract, so matching on them is safe:
 *   * `insufficient_*`: negative-stock blocks from servers older than the 2026-11-27 policy.
 *   * `order_has_unmapped_lines`: `fulfill_order` refuses an order whose active line has no product.
 *   * `unique_platform_order`: a manual-order retry whose first attempt already committed.
 *   * `bean_in_active_blend`: `remove_bean` refuses a bean that a non-archived blend still uses.
 */
const SERVER_GUARD_KEYS = [
    ['insufficient_product_stock', 'errors.insufficientProductStock'],
    ['insufficient_roasted_stock', 'errors.insufficientRoastedStock'],
    ['order_has_unmapped_lines', 'errors.orderHasUnmappedLines'],
    ['unique_platform_order', 'errors.orderAlreadySaved'],
    ['bean_in_active_blend', 'errors.beanInActiveBlend'],
] as const;

type ServerGuardMessageKey = (typeof SERVER_GUARD_KEYS)[number][1];

export type MutationErrorText =
    | { key: 'errors.mutationFailed' }
    | { key: 'errors.requestTimedOut' }
    | { key: ServerGuardMessageKey }
    | { key: 'errors.mutationFailedDetail'; detail: string };

/**
 * A thrown `.rpc()` error is the parsed PostgREST body — a plain object, not an `Error`
 * (verified against @supabase/postgrest-js: only `throwOnError` wraps it in `PostgrestError`).
 * The RAISE message and its `USING DETAIL` land in `message` / `details`; both are scanned
 * rather than compared exactly, the same hedge `mapServerBatchGateError` uses, so a wrapped
 * or prefixed server string still maps. No code is a substring of another.
 */
const guardMessageKeyOf = (error: unknown): ServerGuardMessageKey | null => {
    if (!error || typeof error !== 'object') return null;
    const { message, details } = error as { message?: unknown; details?: unknown };
    const text = `${typeof message === 'string' ? message : ''} ${typeof details === 'string' ? details : ''}`;
    return SERVER_GUARD_KEYS.find(([code]) => text.includes(code))?.[1] ?? null;
};

/**
 * Maps a failed mutation to the i18n key used for the global toast.
 *
 * A 4xx/5xx fork is not available here: Supabase errors carry no HTTP status
 * (`PostgrestError` is code/message/details, `FunctionsHttpError` hides the response
 * under `context`), so a status branch would collapse to "generic" for every server
 * write. The honest split is whether the failure carries a message worth showing.
 *
 * Known server guard codes are translated first — they reach the client as an untranslated
 * snake_case code that means nothing to the user. Everything else keeps the old behaviour:
 * only an `Error`/string message is surfaced, so an arbitrary Postgres error object never
 * leaks raw SQL text into a toast.
 */
export const resolveMutationErrorText = (error: unknown): MutationErrorText => {
    const guardKey = guardMessageKeyOf(error);
    if (guardKey) return { key: guardKey };
    // The server may still have committed the write: say so instead of inviting a blind retry.
    if (isRequestTimeoutError(error)) return { key: 'errors.requestTimedOut' };

    // Only Error/string messages are surfaced — an arbitrary Postgres error object must not leak SQL.
    const raw = error instanceof Error || typeof error === 'string' ? errorMessage(error) : '';
    const detail = raw.trim();
    if (!detail || isOpaqueNetworkError(error)) return { key: 'errors.mutationFailed' };
    return {
        key: 'errors.mutationFailedDetail',
        detail: detail.length > MAX_DETAIL_LENGTH ? `${detail.slice(0, MAX_DETAIL_LENGTH)}…` : detail,
    };
};

type Translate = (key: string, options?: { message: string }) => string;

/** i18n key `errors.mutationFailedDetail` interpolates `{{message}}` — never pass `{ detail }`. */
export const formatMutationError = (t: Translate, text: MutationErrorText): string =>
    text.key === 'errors.mutationFailedDetail' ? t(text.key, { message: text.detail }) : t(text.key);
