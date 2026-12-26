import { describe, expect, it } from 'vitest';
import { mapDeleteAccountError, matchesAccountEmail } from './deleteAccountError';

describe('mapDeleteAccountError', () => {
    it.each(['active_subscription', 'team_has_members', 'confirmation_mismatch'] as const)('keeps %s', (code) => {
        expect(mapDeleteAccountError(code)).toBe(code);
    });

    it.each([undefined, null, 42, 'delete_failed', 'unauthorized', 'Internal error'])('maps %s to generic', (code) => {
        expect(mapDeleteAccountError(code)).toBe('generic');
    });
});

describe('matchesAccountEmail', () => {
    it('ignores case and surrounding spaces', () => {
        expect(matchesAccountEmail(' Roaster@Example.COM ', 'roaster@example.com')).toBe(true);
    });

    it('rejects a different or missing address', () => {
        expect(matchesAccountEmail('other@example.com', 'roaster@example.com')).toBe(false);
        expect(matchesAccountEmail('', null)).toBe(false);
        expect(matchesAccountEmail('', '')).toBe(false);
    });
});
