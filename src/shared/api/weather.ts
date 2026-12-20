import { locationStore } from '@shared/lib/locationStore';
import { EXTERNAL_READ_TIMEOUT_MS, withDeadline } from '@shared/lib/network-deadlines';
import { weatherKeys } from '@shared/lib/query-keys';
import { retryUnlessClientRefusal } from '@shared/lib/sentry';
import { useQuery } from '@tanstack/react-query';

const WEATHER_TTL = 30 * 60 * 1000;

export interface WeatherData {
    temperature: number;
    humidity: number;
}

const fetchOpenMeteo = async (lat: number, lng: number, signal?: AbortSignal): Promise<WeatherData> => {
    const res = await fetch(
        `https://api.open-meteo.com/v1/forecast` +
            `?latitude=${lat}&longitude=${lng}` +
            `&current=temperature_2m,relative_humidity_2m`,
        { signal: withDeadline(EXTERNAL_READ_TIMEOUT_MS, signal) },
    );
    if (!res.ok) throw new Error('weather fetch failed');
    const json = await res.json();
    return {
        temperature: Math.round(json.current.temperature_2m),
        humidity: Math.round(json.current.relative_humidity_2m),
    };
};

/** Unset location is empty, not a query error — QueryCache.onError reports throws to Sentry. */
export const fetchWeatherCoords = async () => (await locationStore.get()) ?? null;

export const useWeatherCoords = () =>
    useQuery({
        queryKey: weatherKeys.coords,
        queryFn: fetchWeatherCoords,
        staleTime: Infinity,
    });

export const useWeather = () => {
    const coords = useWeatherCoords();

    const weather = useQuery({
        queryKey: weatherKeys.current(coords.data?.lat, coords.data?.lng),
        // biome-ignore lint/style/noNonNullAssertion: enabled when coords.data is set
        queryFn: ({ signal }) => fetchOpenMeteo(coords.data!.lat, coords.data!.lng, signal),
        enabled: !!coords.data,
        staleTime: WEATHER_TTL,
        retry: retryUnlessClientRefusal,
    });

    return {
        data: weather.data ?? null,
        loading: coords.isLoading || weather.isLoading,
    };
};
