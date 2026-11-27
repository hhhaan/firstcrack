import { supabase } from '@shared/lib/supabase';
import type { Database } from '@shared/types/database.types';

export type Blend = Database['public']['Tables']['blends']['Row'];
export type BlendComponent = Database['public']['Tables']['blend_components']['Row'];

export type BlendWithComponents = Blend & {
    blend_components: (BlendComponent & { beans: { name: string } })[];
};

export type BlendFields = { name: string; description: string | null };
export type BlendComponentInput = { bean_id: string; ratio_pct: number };

/** `remove_blend` archives a blend anything refers to and deletes only an unreferenced one. */
export type BlendRemoval = 'archived' | 'deleted';

const SELECT_WITH_COMPONENTS = '*, blend_components(*, beans(name))';

export const blendApi = {
    list: async (userId: string): Promise<BlendWithComponents[]> => {
        const { data, error } = await supabase
            .from('blends')
            .select(SELECT_WITH_COMPONENTS)
            .eq('user_id', userId)
            .order('created_at', { ascending: false });
        if (error) throw error;
        return data ?? [];
    },

    get: async (id: string): Promise<BlendWithComponents> => {
        const { data, error } = await supabase.from('blends').select(SELECT_WITH_COMPONENTS).eq('id', id).single();
        if (error) throw error;
        return data;
    },

    /** Active blends only, matching `remove_bean`: an archived blend does not hold its beans. */
    listNamesUsingBean: async (beanId: string): Promise<string[]> => {
        const { data, error } = await supabase
            .from('blend_components')
            .select('blends!inner(name)')
            .eq('bean_id', beanId)
            .is('blends.archived_at', null);
        if (error) throw error;
        return (data ?? []).map((row) => row.blends.name).sort((a, b) => a.localeCompare(b));
    },

    create: (userId: string, fields: BlendFields, components: BlendComponentInput[]): Promise<BlendWithComponents> =>
        saveBlend(null, userId, fields, components),

    update: (
        id: string,
        userId: string,
        fields: BlendFields,
        components: BlendComponentInput[],
    ): Promise<BlendWithComponents> => saveBlend(id, userId, fields, components),

    delete: async (id: string): Promise<BlendRemoval> => {
        const { data, error } = await supabase.rpc('remove_blend', { p_blend_id: id });
        if (error) throw error;
        if (data !== 'archived' && data !== 'deleted') throw new Error(`remove_blend returned ${data}`);
        return data;
    },

    /** Also restores the blend's archived component beans: an active blend never draws on a hidden bean. */
    restore: async (id: string): Promise<void> => {
        const { error } = await supabase.rpc('restore_blend', { p_blend_id: id });
        if (error) throw error;
    },
};

// One transaction for the blend row and its components, so a failed component write leaves no empty blend.
async function saveBlend(
    blendId: string | null,
    userId: string,
    fields: BlendFields,
    components: BlendComponentInput[],
): Promise<BlendWithComponents> {
    const { data: id, error } = await supabase.rpc('save_blend', {
        // Generated arg types drop SQL NULL; NULL id inserts, NULL description clears.
        p_blend_id: blendId as string,
        p_user_id: userId,
        p_name: fields.name,
        p_description: fields.description as string,
        p_components: components.map((c) => ({ bean_id: c.bean_id, ratio_pct: c.ratio_pct })),
    });
    if (error) throw error;
    return blendApi.get(id);
}
