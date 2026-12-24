/** Stable UI codes for the `delete-account` Edge Function. Raw server text never reaches the screen. */
export type DeleteAccountErrorCode =
    | 'active_subscription'
    | 'team_has_members'
    | 'confirmation_mismatch'
    | 'network'
    | 'generic';

const SERVER_CODES: ReadonlySet<string> = new Set(['active_subscription', 'team_has_members', 'confirmation_mismatch']);

export const mapDeleteAccountError = (serverCode: unknown): DeleteAccountErrorCode =>
    typeof serverCode === 'string' && SERVER_CODES.has(serverCode) ? (serverCode as DeleteAccountErrorCode) : 'generic';

export const matchesAccountEmail = (typed: string, email: string | null | undefined): boolean =>
    !!email && typed.trim().toLowerCase() === email.trim().toLowerCase();
