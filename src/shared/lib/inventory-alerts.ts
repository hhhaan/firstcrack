import { inventoryStore } from './inventoryStore';
import { supabase } from './supabase';

/** Alert recompute RPC. In shared because every stock-moving entity triggers it (`cache-events.ts`) and entities cannot import each other. */
export const inventoryAlertsApi = {
    compute: async (userId: string, horizonDays?: number): Promise<void> => {
        const horizon = horizonDays ?? (await inventoryStore.getHorizonDays());
        const { error } = await supabase.rpc('compute_inventory_alerts', {
            p_user_id: userId,
            p_horizon_days: horizon,
        });
        if (error) throw error;
    },
};
