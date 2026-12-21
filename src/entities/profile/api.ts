import { fetchProfile } from '@shared/lib/profile';
import { supabase } from '@shared/lib/supabase';
import type { Profile } from '@shared/types/database.types';

export type ProfilePatch = Partial<
    Pick<
        Profile,
        'display_name' | 'avatar_url' | 'business_name' | 'business_registration_number' | 'default_roast_profile_id'
    >
>;

export const profileApi = {
    get: fetchProfile,

    update: async (userId: string, patch: ProfilePatch): Promise<Profile> => {
        const { data, error } = await supabase
            .from('profiles')
            .update(patch as never)
            .eq('id', userId)
            .select()
            .single();
        if (error) throw error;
        return data;
    },

    /**
     * Asks the `delete-account` Edge Function to delete the signed-in account. Resolves null on
     * success, or the function's `error` code when it answered with a refusal or a failure.
     * Throws only when no answer came back.
     */
    requestDeletion: async (confirmEmail: string): Promise<{ serverCode: unknown } | null> => {
        const { error } = await supabase.functions.invoke('delete-account', { body: { confirmEmail } });
        if (!error) return null;
        const response = (error as { context?: unknown }).context;
        if (!(response instanceof Response)) throw error;
        const payload = (await response.json().catch(() => null)) as { error?: unknown } | null;
        return { serverCode: payload?.error };
    },
};
