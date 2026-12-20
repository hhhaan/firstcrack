import { EDGE_FUNCTION_TIMEOUT_MS, withDeadline } from '@shared/lib/network-deadlines';
import { coffeeFuturesKeys } from '@shared/lib/query-keys';
import { retryUnlessClientRefusal } from '@shared/lib/sentry';
import { useQuery } from '@tanstack/react-query';

const SUPABASE_URL = 'https://vjdgdolfxvnxushxrmff.supabase.co';
const FUTURES_TTL = 30 * 60 * 1000;

export interface CoffeeFuturesData {
    price: number;
    previousClose: number;
}

const fetchCoffeeFutures = async (signal?: AbortSignal): Promise<CoffeeFuturesData> => {
    const res = await fetch(`${SUPABASE_URL}/functions/v1/coffee-futures`, {
        signal: withDeadline(EDGE_FUNCTION_TIMEOUT_MS, signal),
    });
    if (!res.ok) throw new Error('coffee futures fetch failed');
    const data = await res.json();
    if (typeof data.price !== 'number' || typeof data.previousClose !== 'number') {
        throw new Error('invalid coffee futures response');
    }
    return data;
};

export const useCoffeeFutures = () => {
    const { data, isLoading, isFetching, refetch } = useQuery({
        queryKey: coffeeFuturesKeys.all,
        queryFn: ({ signal }) => fetchCoffeeFutures(signal),
        staleTime: FUTURES_TTL,
        retry: retryUnlessClientRefusal,
        retryDelay: (attempt) => Math.min(1000 * 2 ** attempt, 3000),
    });

    return {
        data: data ?? null,
        loading: isLoading,
        refreshing: isFetching,
        refetch,
    };
};
