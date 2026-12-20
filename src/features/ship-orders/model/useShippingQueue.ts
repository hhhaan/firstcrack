import { orderApi } from '@entities/order';
import { useQuery } from '@tanstack/react-query';

export const shippingQueueKey = (userId: string, platform: string | null) =>
    ['orders', userId, 'shipping-queue', platform] as const;

/**
 * Orders awaiting a tracking number. Nested under `orderKeys.all`, so every order mutation that
 * invalidates the orders root also refreshes the queue. Holds personal data: never persisted.
 */
export const useShippingQueue = (userId: string, platform: string | null, enabled: boolean) =>
    useQuery({
        queryKey: shippingQueueKey(userId, platform),
        queryFn: () => orderApi.listShippingQueue(userId, platform),
        enabled: enabled && !!userId,
        staleTime: 0,
        gcTime: 0,
    });
