import { describe, expect, it } from 'vitest';
import { createBrowserSupabase, MISSING_SUPABASE_ENV, supabaseFunctionUrl } from './supabase';

describe('createBrowserSupabase', () => {
    it('does not call createClient when the URL is missing', () => {
        const { configured, client } = createBrowserSupabase({
            VITE_SUPABASE_URL: '',
            VITE_SUPABASE_ANON_KEY: 'anon-key',
        });

        expect(configured).toBe(false);
        expect(() => client.from('beans')).toThrow(MISSING_SUPABASE_ENV);
    });

    it('treats whitespace-only URL or key as missing', () => {
        expect(
            createBrowserSupabase({
                VITE_SUPABASE_URL: '   ',
                VITE_SUPABASE_ANON_KEY: 'anon-key',
            }).configured,
        ).toBe(false);
        expect(
            createBrowserSupabase({
                VITE_SUPABASE_URL: 'https://example.supabase.co',
                VITE_SUPABASE_ANON_KEY: '  ',
            }).configured,
        ).toBe(false);
    });

    it('creates a client when both URL and key are set', () => {
        const { configured, client } = createBrowserSupabase({
            VITE_SUPABASE_URL: 'https://example.supabase.co',
            VITE_SUPABASE_ANON_KEY: 'anon-key',
        });

        expect(configured).toBe(true);
        expect(typeof client.from).toBe('function');
    });
});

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
