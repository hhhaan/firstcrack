import { buildCompareChartOption, type CompareChartSeries } from '@features/active-roast/lib/chart-option';
import { type TemperatureUnit, useRoastSettings } from '@features/active-roast/model/settings';
import { useEchartsInstance } from '@shared/lib/useEchartsInstance';
import { useThemeStore } from '@shared/store/theme';
import type * as echarts from 'echarts';
import { useEffect, useMemo, useRef } from 'react';

interface ComparePlotProps {
    series: CompareChartSeries[];
    channelKeys: string[];
    xView: { start: number; end: number };
    temperatureUnit: TemperatureUnit;
    focusedSessionId: string | null;
    rightMargin: number;
    className: string;
    showEndLabels?: boolean;
    hideAxisName?: boolean;
}

export const ComparePlot = ({
    series,
    channelKeys,
    xView,
    temperatureUnit,
    focusedSessionId,
    rightMargin,
    className,
    showEndLabels = false,
    hideAxisName = false,
}: ComparePlotProps) => {
    const elRef = useRef<HTMLDivElement>(null);
    const renderedFingerprintRef = useRef<string | null>(null);
    const chartRef = useRef<echarts.ECharts | null>(null);
    // A new instance starts empty, so the draw effect below must run even when the inputs are the same.
    useEffect(() => {
        renderedFingerprintRef.current = null;
    }, []);
    useEchartsInstance(elRef, chartRef);
    const theme = useThemeStore((s) => s.resolvedTheme);
    const { curveStyles } = useRoastSettings();
    // Query arrays change identity on render; cursor movement must not rebuild the plots.
    const dataFingerprint = useMemo(() => JSON.stringify(series), [series]);
    const fingerprint = useMemo(
        () =>
            `${dataFingerprint}|${JSON.stringify([channelKeys, xView, temperatureUnit, focusedSessionId, rightMargin, showEndLabels, hideAxisName, theme, curveStyles])}`,
        [
            dataFingerprint,
            channelKeys,
            xView,
            temperatureUnit,
            focusedSessionId,
            rightMargin,
            showEndLabels,
            hideAxisName,
            theme,
            curveStyles,
        ],
    );

    useEffect(() => {
        const chart = chartRef.current;
        if (!chart || renderedFingerprintRef.current === fingerprint) return;
        const option = buildCompareChartOption(series, {
            xView,
            temperatureUnit,
            channelKeys,
            focusedSessionId,
            rightMargin,
            curveStyles,
            showEndLabels,
            hideAxisName,
        });
        // The persistent value table replaces the floating tooltip.
        option.tooltip = { show: false };
        for (const axes of [option.xAxis, option.yAxis]) {
            for (const axis of Array.isArray(axes) ? axes : []) axis.axisPointer = { show: false };
        }
        chart.setOption(option, { notMerge: true });
        chart.resize();
        renderedFingerprintRef.current = fingerprint;
    }, [
        series,
        channelKeys,
        xView,
        temperatureUnit,
        focusedSessionId,
        rightMargin,
        showEndLabels,
        hideAxisName,
        curveStyles,
        fingerprint,
    ]);

    return <div ref={elRef} className={`${className} font-inconsolata`} />;
};
