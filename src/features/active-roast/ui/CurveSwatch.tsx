import type { CurveLineStyle } from '../lib/curve-style';

/** Legend line sample. Same width and dash as the chart line, so color is never the only cue. */
export const CurveSwatch = ({ style, className = 'w-4' }: { style: CurveLineStyle; className?: string }) => (
    <span
        aria-hidden="true"
        className={`inline-block shrink-0 ${className}`}
        style={{ borderTop: `${style.width}px ${style.type} ${style.color}`, opacity: style.opacity }}
    />
);
