import type { ShareCardPoint } from './types';

export type Range = { min: number; max: number };
export type Box = { x: number; y: number; w: number; h: number };

export const temperatureRange = (points: readonly ShareCardPoint[], withEt: boolean): Range => {
    let min = Number.POSITIVE_INFINITY;
    let max = Number.NEGATIVE_INFINITY;
    for (const point of points) {
        for (const value of [point.bt, withEt ? point.et : null]) {
            if (value == null || !Number.isFinite(value)) continue;
            min = Math.min(min, value);
            max = Math.max(max, value);
        }
    }
    if (min > max) return { min: 0, max: 1 };
    const span = Math.max(20, max - min);
    return { min: min - span * 0.08, max: max + span * 0.08 };
};

/**
 * RoR keeps to the lower half so it stays clear of BT. The post-Charge swing and lone
 * spikes do not set the scale; they run off the plot and are clipped.
 */
export const rorRange = (points: readonly ShareCardPoint[]): Range | null => {
    const rising = points
        .flatMap((point) => (point.ror != null && Number.isFinite(point.ror) && point.ror > 0 ? [point.ror] : []))
        .sort((a, b) => a - b);
    if (!rising.length) return null;
    return { min: 0, max: Math.max(5, rising[Math.floor((rising.length - 1) * 0.98)] * 2) };
};

/** BT on the drawn line at a time. */
export const btAt = (points: readonly ShareCardPoint[], t: number): number | null => {
    const next = points.findIndex((point) => point.t >= t);
    if (next < 0) return points[points.length - 1]?.bt ?? null;
    if (next === 0) return points[0].bt;
    const a = points[next - 1];
    const b = points[next];
    return a.bt + ((b.bt - a.bt) * (t - a.t)) / (b.t - a.t);
};
