/** Stable UI codes for the `delete-account` Edge Function. Raw server text never reaches the screen. */
export type DeleteAccountErrorCode =
    | 'active_subscription'
    | 'team_has_members'
    | 'confirmation_mismatch'
    | 'network'
    | 'generic';

const SERVER_CODES: ReadonlySet<string> = new Set(['active_subscription', 'team_has_members', 'confirmation_mismatch']);

/** Maps the function's JSON `error` field; anything unknown, including a 5xx, is `generic`. */
export const mapDeleteAccountError = (serverCode: unknown): DeleteAccountErrorCode =>
    typeof serverCode === 'string' && SERVER_CODES.has(serverCode)
        ? (serverCode as DeleteAccountErrorCode)
        : 'generic';

/** The typed address must match the account address, ignoring case and surrounding spaces. */
export const matchesAccountEmail = (typed: string, email: string | null | undefined): boolean =>
    !!email && typed.trim().toLowerCase() === email.trim().toLowerCase();
