/** Quest Bean VOC 등 % 채널 — 탭/± 간격으로 스냅 (#436) */
export const PERCENT_SNAP = 5;

export const isPercentUnit = (unit?: string): boolean => unit == null || unit === '%' || unit === '';

export const snapPercent = (value: number, min = 0, max = 100, step = PERCENT_SNAP): number => {
    const snapped = Math.round(value / step) * step;
    return Math.min(max, Math.max(min, snapped));
};

/** ± 버튼: 현재 값에서 delta만큼 그대로 이동하고 범위만 지킨다 (격자 스냅 없음). */
export const stepPercent = (value: number, delta: number, min = 0, max = 100): number =>
    Math.min(max, Math.max(min, value + delta));

export const percentTicks = (min: number, max: number, step = PERCENT_SNAP): number[] => {
    const ticks: number[] = [];
    const start = Math.ceil(min / step) * step;
    for (let v = start; v <= max + 1e-9; v += step) ticks.push(v);
    if (ticks[0] !== min) ticks.unshift(min);
    if (ticks[ticks.length - 1] !== max) ticks.push(max);
    return ticks;
};

/** Full 0–100 scale height. Shorter ranges keep this density and shrink. */
const SCALE_MAX_PX = 380;
const SCALE_MIN_PX = 160;
/** Tick buttons are 28px tall; two on the same side need this much between centers. */
const SAME_SIDE_GAP_PX = 32;

/** Every other tick sits on the left: tens for a 5-step scale, twenties for a 10-step one (HeaterScale). */
export const isLeftTick = (tick: number, step = PERCENT_SNAP): boolean => tick % (step * 2) === 0;

/**
 * Track height for a tick set. Same density as 0–100 in 380px, but never so short that same-side ticks overlap.
 */
export const scaleTrackHeight = (ticks: number[], min: number, max: number, step = PERCENT_SNAP): number => {
    const span = max - min;
    if (!(span > 0)) return SCALE_MIN_PX;
    let gap = Number.POSITIVE_INFINITY;
    for (const side of [true, false]) {
        const values = ticks.filter((tick) => isLeftTick(tick, step) === side);
        for (let i = 1; i < values.length; i++) gap = Math.min(gap, values[i] - values[i - 1]);
    }
    const dense = (span / 100) * SCALE_MAX_PX;
    const clear = Number.isFinite(gap) ? (SAME_SIDE_GAP_PX / gap) * span : 0;
    return Math.round(Math.min(SCALE_MAX_PX, Math.max(SCALE_MIN_PX, dense, clear)));
};

/** 지시가 남아 있고 실측이 수렴 오차를 넘을 때만 라이브 라인·기기 n */
export const showLiveFollow = (desired: number | undefined, feedback: number | null, tolerance: number): boolean =>
    desired != null && feedback != null && Math.abs(desired - feedback) > tolerance;
