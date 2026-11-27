import { refuseOptimisticBeanId } from '@shared/lib/optimistic-id';
import { supabase } from '@shared/lib/supabase';
import type { Bean, Database } from '@shared/types/database.types';

type BeanInsert = Database['public']['Tables']['beans']['Insert'];
type BeanUpdate = { id: string } & Database['public']['Tables']['beans']['Update'];

/** `remove_bean` archives a bean anything refers to and deletes only an unreferenced one. */
export type BeanRemoval = 'archived' | 'deleted';

export const beanApi = {
    list: async (userId: string): Promise<Bean[]> => {
        const { data, error } = await supabase
            .from('beans')
            .select('*')
            .eq('user_id', userId)
            .order('created_at', { ascending: false });
        if (error) throw error;
        return data || [];
    },

    create: async (bean: BeanInsert): Promise<Bean> => {
        const { data, error } = await supabase.from('beans').insert(bean).select().single();
        if (!error) return data;
        // A retry with the same client id whose first insert committed but lost its response:
        // write this attempt's fields onto that row. No row means another unique key clashed.
        if (bean.id && error.code === '23505') {
            const { id, ...fields } = bean;
            const { data: existing } = await supabase.from('beans').update(fields).eq('id', id).select().maybeSingle();
            if (existing) return existing;
        }
        throw error;
    },

    update: async ({ id, ...patch }: BeanUpdate): Promise<Bean> => {
        refuseOptimisticBeanId(id);
        const { data, error } = await supabase.from('beans').update(patch).eq('id', id).select().single();
        if (error) throw error;
        return data;
    },

    delete: async (id: string): Promise<BeanRemoval> => {
        refuseOptimisticBeanId(id);
        const { data, error } = await supabase.rpc('remove_bean', { p_bean_id: id });
        if (error) throw error;
        if (data !== 'archived' && data !== 'deleted') throw new Error(`remove_bean returned ${data}`);
        return data;
    },
};
