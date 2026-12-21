import { describe, expect, it } from 'vitest';
import { MISSING_SUPABASE_ENV, supabaseFunctionUrl } from './supabase-env';

describe('supabaseFunctionUrl', () => {
    it('builds the function URL on the configured project', () => {
        expect(supabaseFunctionUrl('coffee-futures', { VITE_SUPABASE_URL: 'http://127.0.0.1:54321/' })).toBe(
            'http://127.0.0.1:54321/functions/v1/coffee-futures',
        );
    });

    it('refuses when the project URL is missing', () => {
        expect(() => supabaseFunctionUrl('coffee-futures', { VITE_SUPABASE_URL: ' ' })).toThrow(MISSING_SUPABASE_ENV);
    });
});
