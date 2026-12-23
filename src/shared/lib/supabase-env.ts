/** Supabase project settings read from the build env, without the client (callers outside entities may use this). */

export const MISSING_SUPABASE_ENV =
    'Supabase is not configured. Rebuild with VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.';

export type SupabaseEnv = {
    VITE_SUPABASE_URL?: string;
    VITE_SUPABASE_ANON_KEY?: string;
};

/** Edge Function URL on the configured project, for plain GETs that need no session. */
export function supabaseFunctionUrl(name: string, env: SupabaseEnv = import.meta.env): string {
    const url = env.VITE_SUPABASE_URL?.trim() ?? '';
    if (!url) throw new Error(MISSING_SUPABASE_ENV);
    return `${url.replace(/(?<!\/)\/+$/, '')}/functions/v1/${name}`;
}
