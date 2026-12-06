import { inventoryQueryRoots } from '@shared/lib/query-keys';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { inventoryAlertApi } from './api';

export const inventoryAlertKeys = {
    all: inventoryQueryRoots.inventoryAlerts,
    list: (userId: string) => [...inventoryQueryRoots.inventoryAlerts, userId] as const,
};

/** Same read as `useInventoryAlerts`, for a caller that sets its own staleTime on the shared cache. */
export const inventoryAlertsQuery = (userId: string) => ({
    queryKey: inventoryAlertKeys.list(userId),
    queryFn: () => inventoryAlertApi.listActive(userId),
    // Another PC or teammate can change stock (and so alerts); after a minute, re-read on remount or when the window becomes visible again.
    staleTime: 60_000,
    refetchOnWindowFocus: true,
});

export const useInventoryAlerts = (userId: string) => useQuery({ ...inventoryAlertsQuery(userId), enabled: !!userId });

export const useDismissInventoryAlert = (userId: string) => {
    const qc = useQueryClient();
    return useMutation({
        mutationFn: inventoryAlertApi.dismiss,
        meta: { feature: 'inventory', table: 'inventory_alerts' },
        onSuccess: () => {
            void qc.invalidateQueries({ queryKey: inventoryAlertKeys.list(userId) });
        },
    });
};
