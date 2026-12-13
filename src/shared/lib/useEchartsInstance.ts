import * as echarts from 'echarts';
import { type RefObject, useEffect } from 'react';

/**
 * Keeps one ECharts instance in `chartRef` for the life of `elRef`'s element: created on mount, resized with the
 * element, disposed on unmount. Call it before the effects that use `chartRef`, so the instance exists when they run.
 * The caller owns `chartRef` so its own effects treat it as a ref.
 */
export const useEchartsInstance = (
    elRef: RefObject<HTMLElement | null>,
    chartRef: RefObject<echarts.ECharts | null>,
): void => {
    useEffect(() => {
        const el = elRef.current;
        if (!el) return;
        const chart = echarts.init(el, undefined, { renderer: 'canvas', useDirtyRect: false });
        chartRef.current = chart;

        // A hidden tab reports 0×0, and observers also fire when nothing changed.
        let last = { width: 0, height: 0 };
        const observer = new ResizeObserver(() => {
            const width = el.offsetWidth;
            const height = el.offsetHeight;
            if (width <= 0 || height <= 0) return;
            if (last.width === width && last.height === height) return;
            last = { width, height };
            chart.resize();
        });
        observer.observe(el);

        return () => {
            observer.disconnect();
            chart.dispose();
            chartRef.current = null;
        };
    }, [elRef, chartRef]);
};
