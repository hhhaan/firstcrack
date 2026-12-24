import { useEffect, useState } from 'react';

const START_DELAY_MS = 250;
const RUN_MS = 1100;
const HOLD_MS = 500;

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;
const easeOut = (x: number) => 1 - (1 - x) ** 3;

/** Value at `elapsed`, or null once finished. `stopAt` is a value to rest on along the way. */
export const countUpAt = (elapsed: number, from: number, to: number, stopAt: number | null): number | null => {
    const t = elapsed - START_DELAY_MS;
    if (t <= 0) return from;
    const run = (start: number, end: number, x: number) => start + (end - start) * easeOut(x);
    if (stopAt === null) return t < RUN_MS ? run(from, to, t / RUN_MS) : null;
    if (t < RUN_MS) return run(from, stopAt, t / RUN_MS);
    if (t < RUN_MS + HOLD_MS) return stopAt;
    const rest = t - RUN_MS - HOLD_MS;
    return rest < RUN_MS ? run(stopAt, to, rest / RUN_MS) : null;
};

/** Counts from `from` to `to` once per mount; remount with a key for a new target. Jumps straight to the end with reduced motion. */
export const useCountUp = (from: number, to: number, stopAt: number | null) => {
    const [value, setValue] = useState<number | null>(() => (from === to || reducedMotion() ? null : from));
    useEffect(() => {
        if (from === to || reducedMotion()) return;
        let frame = 0;
        let start: number | null = null;
        const tick = (now: number) => {
            start ??= now;
            const next = countUpAt(now - start, from, to, stopAt);
            setValue(next);
            if (next !== null) frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [from, to, stopAt]);
    return { value: value ?? to, settled: value === null };
};
