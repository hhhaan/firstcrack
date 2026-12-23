/** Usage window for the depletion estimate. */
export const USAGE_WINDOW_DAYS = 28;

const DAY_MS = 24 * 60 * 60 * 1000;
/** A bean added yesterday has one day of usage; below a week the daily rate is mostly noise. */
const MIN_RATE_DAYS = 7;

/**
 * Whole days until the current stock runs out at the recent roasting pace. null = not roasted in the window.
 * A bean younger than the window is divided by its own age, or its pace would read too slow.
 */
export const depletionDays = (
    currentGrams: number,
    usedGrams: number,
    beanCreatedAt: string,
    now = Date.now(),
): number | null => {
    if (usedGrams <= 0) return null;
    const age = (now - Date.parse(beanCreatedAt)) / DAY_MS;
    const days = Number.isFinite(age) ? Math.min(USAGE_WINDOW_DAYS, Math.max(MIN_RATE_DAYS, age)) : USAGE_WINDOW_DAYS;
    return Math.max(0, Math.floor((currentGrams / usedGrams) * days));
};

/** Stock left after each event. `events` run newest first and `currentGrams` is the stock after the newest. */
export const runningBalances = (events: readonly { delta_grams: number }[], currentGrams: number): number[] => {
    let balance = currentGrams;
    return events.map((event) => {
        const after = balance;
        balance -= event.delta_grams;
        return after;
    });
};
