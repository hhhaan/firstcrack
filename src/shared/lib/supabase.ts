import type { Database } from '@shared/types/database.types';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { MISSING_SUPABASE_ENV, type SupabaseEnv } from './supabase-env';

export { MISSING_SUPABASE_ENV };

const AUTH_OPTIONS = {
    auth: {
        flowType: 'pkce' as const,
        detectSessionInUrl: false,
        persistSession: true,
        autoRefreshToken: true,
    },
};

const failClosedClient = (): SupabaseClient<Database> =>
    new Proxy({} as SupabaseClient<Database>, {
        get() {
            throw new Error(MISSING_SUPABASE_ENV);
        },
    });

export function createBrowserSupabase(env: SupabaseEnv = import.meta.env) {
    const url = env.VITE_SUPABASE_URL?.trim() ?? '';
    const key = env.VITE_SUPABASE_ANON_KEY?.trim() ?? '';
    if (!url || !key) {
        return { configured: false as const, client: failClosedClient() };
    }
    return {
        configured: true as const,
        client: createClient<Database>(url, key, AUTH_OPTIONS),
    };
}

const created = createBrowserSupabase();
export const isSupabaseConfigured = created.configured;
export const supabase = created.client;
