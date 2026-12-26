import { maxOf } from '@shared/lib/extent';
import { fetchTsvFromR2 } from '@shared/lib/r2';
import { toNumericRoastEvents } from '@shared/lib/roast-delta';
import { parseTsv, type TsvPoint } from '@shared/lib/tsv';

/** Shared R2 TSV curve cache — History + Profiles share one namespace per path. */
export const roastCurveKeys = {
    byPath: (tsvPath: string) => ['roast_curve', tsvPath] as const,
    /** path 없는 항목 placeholder — useQueries 내 키 충돌 방지 */
    none: (fallbackKey: string) => ['roast_curve', 'none', fallbackKey] as const,
};

// TSV는 세션당 immutable — 한 번 fetch 후 영구 캐시.
export const curveQueryConfig = (tsvPath: string | null | undefined, fallbackKey?: string) => ({
    queryKey: tsvPath ? roastCurveKeys.byPath(tsvPath) : roastCurveKeys.none(fallbackKey ?? ''),
    queryFn: async (): Promise<TsvPoint[]> => {
        if (!tsvPath) return [];
        return parseTsv(await fetchTsvFromR2(tsvPath));
    },
    enabled: !!tsvPath,
    staleTime: Infinity,
    gcTime: Infinity,
});

/** Display only: BBP precedes Charge (0); stored End-relative samples stay untouched. */
export function combineBbpCurve(roast: TsvPoint[], bbp: TsvPoint[], seconds?: number | null) {
    const duration =
        bbp[0]?.bbpChargeOffsetSec ??
        maxOf(
            Math.max(seconds ?? 0, 0),
            bbp.map((p) => p.t),
        );
    if (!bbp.length || duration <= 0) return { points: roast, bbpRange: undefined };
    const hasChargeSample = roast.some((p) => p.t === 0);
    const beforeCharge = bbp
        .map((p) => ({ ...p, t: p.t - duration, ror: null }))
        .filter((p) => !hasChargeSample || p.t < 0);
    return {
        points: [...beforeCharge, ...roast],
        bbpRange: { start: -duration, end: 0 },
    };
}

/**
 * Where a saved roast's drawn curve stops: its End mark, else its Drop mark, so samples after
 * a mark that was moved earlier are not drawn. Null leaves the curve as stored.
 */
export const savedCurveEndSec = (events: unknown): number | null => {
    const marks = toNumericRoastEvents(events);
    const end = marks.find((mark) => mark.type === 'End') ?? marks.find((mark) => mark.type === 'Drop');
    return end?.time_sec ?? null;
};

/** Samples up to `end`; null keeps all. Returns the same array when nothing is cut. */
export function pointsThrough<T>(points: T[], end: number | null, timeOf: (point: T) => number): T[] {
    if (end == null || !points.some((point) => timeOf(point) > end)) return points;
    return points.filter((point) => !(timeOf(point) > end));
}

/** Display only: the stored TSV keeps every sample. Returns the same array when nothing is cut. */
export const curveThroughDrop = <T extends { t: number }>(points: T[], events: unknown): T[] =>
    pointsThrough(points, savedCurveEndSec(events), (point) => point.t);
