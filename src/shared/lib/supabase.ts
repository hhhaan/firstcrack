import type { Database } from '@shared/types/database.types';
// eslint-disable-next-line no-restricted-syntax -- the one module that owns client creation and its deadline fetch
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { fetchWithDeadline } from './network-deadlines';

export const MISSING_SUPABASE_ENV =
    'Supabase is not configured. Rebuild with VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.';

type SupabaseEnv = {
    VITE_SUPABASE_URL?: string;
    VITE_SUPABASE_ANON_KEY?: string;
};

const CLIENT_OPTIONS = {
    auth: {
        flowType: 'pkce' as const,
        detectSessionInUrl: false,
        persistSession: true,
        autoRefreshToken: true,
    },
    // One deadline policy for PostgREST, RPC, Auth and Edge Functions (network-deadlines.ts).
    // A timed-out token refresh is an AuthRetryableFetchError: the stored session is kept.
    global: { fetch: (input: RequestInfo | URL, init?: RequestInit) => fetchWithDeadline(input, init) },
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
        client: createClient<Database>(url, key, CLIENT_OPTIONS),
    };
}

const created = createBrowserSupabase();
export const isSupabaseConfigured = created.configured;
export const supabase = created.client;
