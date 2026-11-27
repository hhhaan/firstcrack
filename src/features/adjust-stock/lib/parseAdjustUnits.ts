/** Bag count typed by the user: a positive whole number, or null. Never rounds ("1.5" is invalid, not 2). */
export const parseAdjustUnits = (raw: string): number | null => {
    const text = raw.trim();
    if (!/^\d+$/.test(text)) return null;
    const units = Number(text);
    return Number.isSafeInteger(units) && units > 0 ? units : null;
};
