import {
    AXIS_LABEL_FONT,
    CHART_LABEL_Z,
    chartFontScale,
    scaleChartPx,
    TEMP_Y_INTERVAL,
} from '@features/active-roast/lib/chart-config';
import { canvasCurveTokens, DEFAULT_CURVE_STYLES, resolveCurveStyles } from '@features/active-roast/lib/curve-style';
import { rorUnitLabel, tempUnitLabel, toDisplayRoR } from '@features/active-roast/lib/temperature';
import type { EChartsOption } from 'echarts';
import { withVirtualControlLines } from '../virtual-controls';
import {
    applyChartAxisSettings,
    applyPrintAxes,
    applyReportAxes,
    buildAxisStyles,
    buildCrossLineStyle,
    buildDualGridLayout,
    buildSingleGridLayout,
    buildTooltipCrossPointer,
    buildXAxisPointer,
    buildYAxisPointer,
    computeGridMargins,
    computeTempYRange,
} from './axes';
import { buildMarkers } from './markers';
import { buildPrintControls } from './print-controls';
import { buildPrintEventLabels } from './print-event-labels';
import { buildControlSeries, buildCurveLabelSeries, buildPhaseSeries, buildTempSeries } from './series';
import { createAxisTooltipFormatter, lastDrawnSampleSec } from './tooltip';
import type { ChartOptionParams } from './types';

export {
    buildCompareChartOption,
    COMPARE_GRID_LEFT,
    COMPARE_GRID_RIGHT,
    type CompareChartSeries,
    compareChartRightMargin,
    compareChartXMax,
} from './compare';
export { compareChannels, isCompareControlChannel } from './compare-channels';
export type { ChartOptionParams, ControlData, ResolvedChartColors, RoastEventMarker } from './types';

/**
 * The same option without the stored reference curves (`ref-*` series).
 * In merge mode ECharts keeps series that the update omits, so a live tick whose reference
 * inputs did not change can skip reloading those curves. Live series match by name.
 */
/**
 * Series identity (id, else name) in order. Strip reference curves only while this is unchanged:
 * a live series that appears in a stripped merge takes an omitted reference series' slot.
 */
export const chartSeriesKeys = (option: EChartsOption): string =>
    Array.isArray(option.series)
        ? option.series.map((series) => String(series.id ?? series.name ?? '')).join('\n')
        : '';

export const withoutReferenceSeries = (option: EChartsOption): EChartsOption => {
    if (!Array.isArray(option.series)) return option;
    return {
        ...option,
        series: option.series.filter((series) => !String(series.id ?? '').startsWith('ref-')),
    };
};

const seriesPresent = (values: readonly (number | null)[] | undefined): number =>
    values?.some((value) => value != null) ? 1 : 0;

/**
 * Changes when the set of grids, axes or series changes. The chart then replaces the option (`notMerge`)
 * and otherwise merges. Read from the same parameters the option is built from, so the two cannot drift.
 */
export const chartStructureKey = (params: Omit<ChartOptionParams, 'colors' | 'print'>): string =>
    [
        !!params.report,
        params.charged,
        params.eventMarkerStyle,
        params.eventMarkers.length,
        params.turningPoints.length,
        params.showET,
        params.showTargetCurve,
        !!params.showTargetDeltaLabel,
        params.showRoR,
        params.showRoRET,
        params.mergeControlChart,
        !!params.controlData,
        !!params.controlData?.heatSet?.some((value) => value != null),
        params.showControlDrum,
        params.showControlHeat,
        params.showControlFan,
        params.showProfileBt,
        params.showProfileEt,
        params.showProfileRor,
        params.showProfileEtRor,
        params.showProfileDrum,
        params.showProfileHeat,
        params.showProfileFan,
        params.phaseSegments.length > 0,
        params.showFcBand,
        !!(params.targetXs?.length && params.targetBt?.length),
        seriesPresent(params.targetEt),
        seriesPresent(params.targetRor),
        seriesPresent(params.targetEtRor),
        seriesPresent(params.controlData?.reference?.heater),
        seriesPresent(params.controlData?.reference?.fan),
        seriesPresent(params.controlData?.reference?.drum),
        !!params.bbpRange,
        !!params.hideChargeLabel,
        params.fontScale,
    ].join('|');

export const buildRoastChartOption = (params: ChartOptionParams): EChartsOption => {
    const printEnd = params.eventMarkers.find((marker) => !marker.reference && marker.event === 'Drop')?.timeSec;
    const paper = params.print
        ? {
              ...params,
              axisSettings: undefined,
              fontScale: 1,
              showET: true,
              showRoR: true,
              showRoRET: params.rorEtActual.some((value) => value != null),
              showTargetCurve: false,
              showTargetDeltaLabel: false,
              eventMarkerStyle: 'callout' as const,
              eventMarkers: params.eventMarkers.filter(
                  (marker) =>
                      !marker.reference &&
                      ['Charge', 'TP', 'Yellow', 'FC Start', 'FC End', 'Drop'].includes(marker.event),
              ),
              phaseSegments: [],
              showFcBand: false,
              bbpRange: params.bbpRange,
              xViewMin: params.bbpRange?.start ?? 0,
              xViewMax: printEnd ?? params.xs[params.xs.length - 1],
          }
        : params;
    const {
        report: configuredReport = false,
        print = false,
        showTooltip = true,
        xs,
        btActual,
        etActual,
        rorActual,
        currentTimeSec,
        charged,
        eventMarkerStyle,
        eventMarkers,
        turningPoints,
        temperatureUnit,
        showET,
        showTargetCurve,
        showTargetDeltaLabel = false,
        showProfileBt,
        showProfileEt,
        showProfileRor,
        showProfileEtRor,
        showProfileDrum,
        showProfileHeat,
        showProfileFan,
        targetXs,
        targetBt,
        targetEt,
        targetRor,
        targetEtRor,
        showRoR,
        showRoRET,
        rorEtActual,
        controlData,
        showControlDrum,
        showControlHeat,
        showControlFan,
        controlChartHeightPct: configuredControlChartHeightPct,
        mergeControlChart: configuredMergeControlChart = false,
        controlYMin,
        controlYMax,
        phaseSegments,
        showFcBand = true,
        tempMinC,
        tempMaxC,
        rorYMin,
        rorYMax,
        xViewMin,
        xViewMax,
        bbpRange,
        hideChargeLabel = false,
        showControlTailLabels = true,
        fontScale: fontScaleRaw,
        colors,
        curveStyles = DEFAULT_CURVE_STYLES,
        targetCurveTone = 'color',
        machineId,
    } = paper;
    const report = print || configuredReport;
    const mergeControlChart = !print && configuredMergeControlChart;
    const controlChartHeightPct = print ? 24 : configuredControlChartHeightPct;
    const curves = resolveCurveStyles(curveStyles, canvasCurveTokens(colors), targetCurveTone, colors.reference);
    if (print) for (const curve of Object.values(curves)) curve.current.type = 'solid';

    const fontScale = chartFontScale(fontScaleRaw);
    const { axisLabelStyle, axisNameStyle, rightYAxisLabel } = buildAxisStyles(colors, Math.min(1, fontScale));
    const { tempYMin, tempYMax } = computeTempYRange(tempMinC, tempMaxC, temperatureUnit);
    const rorYMinDisp = print ? -10 : toDisplayRoR(rorYMin, temperatureUnit);
    const rorYMaxDisp = print ? 20 : toDisplayRoR(rorYMax, temperatureUnit);

    const unitLabel = tempUnitLabel(temperatureUnit);
    const rorUnit = rorUnitLabel(temperatureUnit);

    const dataEndSec = lastDrawnSampleSec(xs, [btActual, etActual, rorActual, rorEtActual], controlData);
    const formatAxisTooltip = createAxisTooltipFormatter({
        showET,
        showRoR,
        showRoRET,
        showControlHeat,
        controlData,
        unitLabel,
        rorUnit,
        curves,
        dataEndSec,
    });

    // cross: base(x) → lineStyle (세로선), other(y) → crossStyle (가로선)
    // 좌 temp / 우 RoR 모두 축 라벨 표시. control 보조 우축은 끔.
    // label: 축 옆 값 표시 (x=시간, y=온도·RoR·제어값)
    const crossLineStyle = buildCrossLineStyle(colors);
    const tooltipCrossPointer = buildTooltipCrossPointer(crossLineStyle);
    const xAxisPointer = buildXAxisPointer(crossLineStyle);
    const yAxisPointer = buildYAxisPointer(crossLineStyle);

    const xMin = xViewMin ?? xs[0] ?? 0;
    const xMax = xViewMax ?? xs[xs.length - 1] ?? 1200;
    const reportGridInterval = paper.axisSettings ? TEMP_Y_INTERVAL : undefined;
    const tuneAxes = (axes: Parameters<typeof applyChartAxisSettings>[0]) => {
        if (report) applyReportAxes(axes, colors, xMax - xMin, temperatureUnit, print ? 50 : reportGridInterval);
        applyChartAxisSettings(axes, paper.axisSettings, temperatureUnit);
    };

    const showBbp = bbpRange && bbpRange.start < xMax && bbpRange.end > xMin;
    const bbpSpan = showBbp
        ? [
              [
                  { name: bbpRange?.label ?? 'BBP', xAxis: Math.max(xMin, bbpRange?.start ?? 0) },
                  { xAxis: Math.min(xMax, bbpRange?.end ?? 0) },
              ],
          ]
        : [];
    const bbpBackground = (control: boolean) => ({
        id: control ? 'bbp-control-background' : 'bbp-background',
        type: 'line' as const,
        xAxisIndex: control ? 1 : 0,
        yAxisIndex: control ? 2 : 0,
        data: [],
        silent: true,
        z: 0,
        tooltip: { show: false },
        markArea: {
            silent: true,
            itemStyle: { color: colors.bbpFill },
            label: { show: false },
            data: bbpSpan,
        },
    });
    // The fill stays under the curves. The name is a separate layer so the stroke cannot cover it.
    const bbpLabel = {
        id: 'bbp-label',
        type: 'line' as const,
        xAxisIndex: 0,
        yAxisIndex: 0,
        data: [],
        silent: true,
        tooltip: { show: false },
        markArea: {
            silent: true,
            z: CHART_LABEL_Z,
            itemStyle: { color: 'transparent', borderWidth: 0 },
            label: {
                show: true,
                position: 'insideTopLeft' as const,
                color: colors.axisLabel,
                fontFamily: AXIS_LABEL_FONT.fontFamily,
                fontWeight: AXIS_LABEL_FONT.fontWeight,
                fontSize: scaleChartPx(AXIS_LABEL_FONT.fontSize, fontScale),
            },
            data: bbpSpan,
        },
    };

    const profileOn = (flag: boolean | undefined) => flag !== false;
    const reference = controlData?.reference;
    const profileControl =
        showTargetCurve &&
        !!reference?.xs.length &&
        ((profileOn(showProfileDrum) && reference.drum.some((value) => value != null)) ||
            (profileOn(showProfileHeat) && reference.heater.some((value) => value != null)) ||
            (profileOn(showProfileFan) && reference.fan.some((value) => value != null)));
    const hasControlSeries = !!controlData && (showControlDrum || showControlHeat || showControlFan || profileControl);
    const { allMarkLines, markPointData, curveLabels, fcMarkArea, controlGuideMarkLines, tempBottomBorderLine } =
        buildMarkers({
            charged,
            currentTimeSec,
            xMin,
            xMax,
            eventMarkerStyle,
            eventMarkers,
            turningPoints,
            temperatureUnit,
            unitLabel,
            xs,
            btActual,
            colors,
            tempYMin,
            tempYMax,
            hasControlSeries: hasControlSeries && !mergeControlChart,
            showFcBand,
            showTargetDeltaLabel,
            targetXs,
            targetBt,
            hideChargeLabel,
            fontScale,
            machineId,
        });

    const hasRightYAxis = showRoR || showRoRET || hasControlSeries;
    const { leftMargin, rightMargin, topMargin } = computeGridMargins(hasRightYAxis);

    const tempSeries = buildTempSeries({
        xs,
        btActual,
        etActual,
        rorActual,
        rorEtActual,
        showTargetCurve,
        showProfileBt,
        showProfileEt,
        showProfileRor,
        showProfileEtRor,
        targetXs,
        targetBt,
        targetEt,
        targetRor,
        targetEtRor,
        showET,
        showRoR,
        showRoRET,
        curves,
        allMarkLines,
        markPointData,
        fcMarkArea,
        tempBottomBorderLine: report ? null : tempBottomBorderLine,
    });

    const hasPhaseBar = phaseSegments.length > 0;
    const phaseSeries = hasPhaseBar
        ? buildPhaseSeries({ phaseSegments, tempMinC, tempMaxC, temperatureUnit, colors, fontScale })
        : [];
    // Always present so a zoom that culls every label still updates this series.
    // Omitting it on merge leaves the previous frame's text on the canvas.
    const curveLabelSeries = print
        ? buildPrintEventLabels(curveLabels)
        : buildCurveLabelSeries(curveLabels, fontScale, curves.bt.current.color);

    if (print && controlData) {
        const controls = buildPrintControls({
            leftMargin: 40,
            rightMargin: 40,
            topMargin: 20,
            xMin,
            xMax,
            tempYMin,
            tempYMax,
            rorYMin: rorYMinDisp,
            rorYMax: rorYMaxDisp,
            colors,
            axisLabelStyle,
            axisNameStyle,
            rightYAxisLabel,
            xAxisPointer,
            yAxisPointer,
            controlData,
            curves,
            temperatureUnit,
        });
        return {
            ...controls,
            backgroundColor: 'transparent',
            animation: false,
            dataZoom: [],
            series: [...tempSeries, ...controls.series, curveLabelSeries],
        };
    }

    if (hasControlSeries && controlData) {
        // Controls keep their own value axes, including when sharing the temperature grid.
        // Physical feedback (Pa/Hz/RPM) is kept raw, never normalized to percent.
        const displayedControls = withVirtualControlLines(controlData);
        const physicalUnits = [...(controlData.readUnits ?? []), ...(controlData.reference?.readUnits ?? [])].some(
            (units) => units && Object.values(units).some((unit) => unit !== '%'),
        );
        let readMin = controlYMin;
        let readMax = controlYMax;
        if (physicalUnits || displayedControls.virtualRoles?.length) {
            for (const values of [
                displayedControls.drumTemp,
                displayedControls.heatPower,
                displayedControls.fanSpeed,
                controlData.reference?.drum ?? [],
                controlData.reference?.heater ?? [],
                controlData.reference?.fan ?? [],
            ]) {
                for (const value of values) {
                    if (value != null && Number.isFinite(value)) {
                        readMin = Math.min(readMin, value);
                        readMax = Math.max(readMax, value);
                    }
                }
            }
        }
        const { grid, xAxis, yAxis } = buildDualGridLayout({
            leftMargin,
            rightMargin,
            topMargin,
            controlChartHeightPct,
            controlGapPct: paper.controlGapPct,
            mergeControlChart,
            xMin,
            xMax,
            tempYMin,
            tempYMax,
            rorYMin: rorYMinDisp,
            rorYMax: rorYMaxDisp,
            controlYMin: readMin,
            controlYMax: readMax,
            colors,
            axisLabelStyle,
            axisNameStyle,
            rightYAxisLabel,
            xAxisPointer,
            yAxisPointer,
        });

        const controlSeries = buildControlSeries({
            controlData: displayedControls,
            showTargetCurve,
            showProfileDrum,
            showProfileHeat,
            showProfileFan,
            showControlDrum,
            showControlHeat,
            showControlFan,
            curves,
            controlGuideMarkLines: mergeControlChart ? [] : controlGuideMarkLines,
            fontScale,
            showControlTailLabels,
        });

        tuneAxes({ xAxis, yAxis });

        return {
            backgroundColor: 'transparent',
            animation: false,
            axisPointer: {
                link: [{ xAxisIndex: mergeControlChart ? [0] : [0, 1] }],
                animation: false,
                lineStyle: crossLineStyle,
            },
            grid,
            xAxis,
            yAxis,
            tooltip: {
                trigger: 'axis',
                showContent: showTooltip,
                className: 'font-inconsolata',
                backgroundColor: colors.tooltipBg,
                borderWidth: 1,
                borderColor: colors.tooltipBorder,
                extraCssText: 'box-shadow: none; z-index: 15;',
                transitionDuration: 0,
                axisPointer: tooltipCrossPointer,
                formatter: formatAxisTooltip,
            },
            series: [
                ...(bbpRange ? [bbpBackground(false)] : []),
                ...(bbpRange && !mergeControlChart ? [bbpBackground(true)] : []),
                ...tempSeries,
                ...controlSeries.map((series) => ({
                    ...series,
                    xAxisIndex: mergeControlChart ? 0 : 1,
                })),
                curveLabelSeries,
                ...phaseSeries,
                ...(bbpRange ? [bbpLabel] : []),
            ],
            // Zoom/pan owned by useChartZoom — ECharts dataZoom would steal drag/wheel
            dataZoom: [],
        };
    }

    const { grid, xAxis, yAxis } = buildSingleGridLayout({
        leftMargin,
        rightMargin,
        topMargin,
        bottom: params.gridBottom,
        xMin,
        xMax,
        tempYMin,
        tempYMax,
        rorYMin: rorYMinDisp,
        rorYMax: rorYMaxDisp,
        colors,
        axisLabelStyle,
        axisNameStyle,
        rightYAxisLabel,
        xAxisPointer,
        yAxisPointer,
    });

    tuneAxes({ xAxis, yAxis });

    if (print) applyPrintAxes({ xAxis, yAxis }, temperatureUnit);

    return {
        backgroundColor: 'transparent',
        animation: false,
        grid,
        tooltip: {
            trigger: 'axis',
            showContent: showTooltip,
            className: 'font-inconsolata',
            backgroundColor: colors.tooltipBg,
            borderWidth: 1,
            borderColor: colors.tooltipBorder,
            extraCssText: 'box-shadow: none; z-index: 15;',
            transitionDuration: 0,
            axisPointer: tooltipCrossPointer,
            formatter: formatAxisTooltip,
        },
        dataZoom: [],
        xAxis,
        yAxis,
        series: [
            ...(bbpRange ? [bbpBackground(false)] : []),
            ...tempSeries,
            curveLabelSeries,
            ...phaseSeries,
            ...(bbpRange ? [bbpLabel] : []),
        ],
    };
};
