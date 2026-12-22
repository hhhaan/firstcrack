import type { ShareCardPoint } from './types';

export type Range = { min: number; max: number };
export type Box = { x: number; y: number; w: number; h: number };

const TICK_STEPS = [5, 10, 20, 25, 50, 100, 200];

/** Round ticks inside the range, at most `count` of them. */
export const ticksIn = ({ min, max }: Range, count: number): number[] => {
    const step = TICK_STEPS.find((size) => (max - min) / size <= count) ?? (max - min) / count;
    const ticks: number[] = [];
    for (let tick = Math.ceil(min / step) * step; tick <= max; tick += step) ticks.push(tick);
    return ticks;
};

/** Whole-minute ticks, at most eight. */
export const timeTicks = (endSec: number): number[] => {
    const stepMin = [1, 2, 3, 5, 10, 15, 30].find((minutes) => endSec / 60 / minutes <= 8) ?? 60;
    const ticks: number[] = [];
    for (let t = 0; t <= endSec; t += stepMin * 60) ticks.push(t);
    return ticks;
};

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
    // The turning point's label sits under the lowest point of the curve.
    return { min: min - span * 0.25, max: max + span * 0.08 };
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

const overlaps = (a: Box, b: Box): boolean => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;

const inside = (box: Box, bounds: Box): boolean =>
    box.x >= bounds.x &&
    box.y >= bounds.y &&
    box.x + box.w <= bounds.x + bounds.w &&
    box.y + box.h <= bounds.y + bounds.h;

/** The boxes a drawn curve runs through, one per segment. */
export const curveBoxes = (line: readonly { x: number; y: number }[]): Box[] =>
    line.slice(1).map((b, index) => {
        const a = line[index];
        return { x: Math.min(a.x, b.x), y: Math.min(a.y, b.y), w: Math.abs(b.x - a.x), h: Math.abs(b.y - a.y) };
    });

/** First free spot around a dot, or null when the label would cover something in `taken`. */
export const placeLabel = (
    dot: { x: number; y: number },
    size: { w: number; h: number },
    gap: number,
    bounds: Box,
    taken: readonly Box[],
): Box | null => {
    const below = dot.y + gap;
    const above = dot.y - gap - size.h;
    // Next to the dot first, then further aside where a steep curve needs more room.
    const spots = [1, 2.5, 4.5].flatMap((reach) => {
        const right = dot.x + gap * reach;
        const left = dot.x - gap * reach - size.w;
        return [
            { x: right, y: below, ...size },
            { x: left, y: above, ...size },
            { x: left, y: below, ...size },
            { x: right, y: above, ...size },
        ];
    });
    return spots.find((box) => inside(box, bounds) && !taken.some((other) => overlaps(box, other))) ?? null;
};
