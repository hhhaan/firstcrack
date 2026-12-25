import { useEffect, useState } from 'react';

const START_DELAY_MS = 250;
const RUN_MS = 1100;

const reducedMotion = () => window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? true;
const easeOut = (x: number) => 1 - (1 - x) ** 3;

/** Value at `elapsed`, or null once finished. */
export const countUpAt = (elapsed: number, from: number, to: number): number | null => {
    const t = elapsed - START_DELAY_MS;
    if (t <= 0) return from;
    return t < RUN_MS ? from + (to - from) * easeOut(t / RUN_MS) : null;
};

/** Counts from `from` to `to` once per mount; remount with a key for a new target. Jumps straight to the end with reduced motion. */
export const useCountUp = (from: number, to: number) => {
    const [value, setValue] = useState<number | null>(() => (from === to || reducedMotion() ? null : from));
    useEffect(() => {
        if (from === to || reducedMotion()) return;
        let frame = 0;
        let start: number | null = null;
        const tick = (now: number) => {
            start ??= now;
            const next = countUpAt(now - start, from, to);
            setValue(next);
            if (next !== null) frame = requestAnimationFrame(tick);
        };
        frame = requestAnimationFrame(tick);
        return () => cancelAnimationFrame(frame);
    }, [from, to]);
    return { value: value ?? to, settled: value === null };
};
