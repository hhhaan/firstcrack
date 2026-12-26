/**
 * Loops instead of `Math.max(...values)`: spreading a long curve exceeds the engine's argument limit and throws
 * (WebKit stops at 65,536).
 */
export const maxOf = (start: number, values: Iterable<number>): number => {
    let max = start;
    for (const value of values) if (value > max) max = value;
    return max;
};

export const minOf = (start: number, values: Iterable<number>): number => {
    let min = start;
    for (const value of values) if (value < min) min = value;
    return min;
};
