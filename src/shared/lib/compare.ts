/** `.sort()` order for strings by UTF-16 code unit. Locale independent, so keys and signatures stay stable. */
export const byCodeUnit = (a: string, b: string): number => (a < b ? -1 : a > b ? 1 : 0);
