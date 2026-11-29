import {
    CHART_GRID_LEFT,
    CHART_GRID_RIGHT_WITH_ROR,
    CHART_LABEL_Z,
    CONTROL_CURVE_WIDTH,
    MARKER_LABEL_FONT,
    markerLabelFont,
    REFERENCE_CURVE_OPACITY,
    TEMP_CURVE_WIDTH,
} from '@features/active-roast/lib/chart-config';
import { roastPdfLayout } from '@shared/lib/roast-pdf-layout';
import * as echarts from 'echarts';
import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_CURVE_STYLES } from '../curve-style';
import { toDisplayRoR } from '../temperature';
import { mockChartColors as mockColors } from './chart-colors.fixture';
import { buildRoastChartOption, chartSeriesKeys, withoutReferenceSeries } from './index';
import type { ChartOptionParams, ControlData } from './types';

const baseParams = (): ChartOptionParams => ({
    xs: [],
    btActual: [],
    etActual: [],
    rorActual: [],
    currentTimeSec: 0,
    charged: false,
    eventMarkerStyle: 'callout',
    eventMarkers: [],
    turningPoints: [],
    temperatureUnit: 'C',
    showET: true,
    showTargetCurve: true,
    showRoR: true,
    showRoRET: false,
    rorEtActual: [],
    showControlDrum: true,
    showControlHeat: true,
    showControlFan: true,
    controlChartHeightPct: 21,
    controlYMin: 0,
    controlYMax: 100,
    phaseSegments: [],
    tempMinC: 50,
    tempMaxC: 250,
    rorYMin: -5,
    rorYMax: 20,
    colors: mockColors,
});

it.each([false, true])('can hide hover content while retaining axis pointers (controls: %s)', (controls) => {
    const params: ChartOptionParams = {
        ...baseParams(),
        controlData: controls ? { xs: [0], drumTemp: [50], heatPower: [60], fanSpeed: [30] } : undefined,
    };
    const visible = buildRoastChartOption(params);
    const hidden = buildRoastChartOption({ ...params, showTooltip: false });
    expect(visible.tooltip).toMatchObject({ showContent: true, trigger: 'axis', axisPointer: { type: 'cross' } });
    expect(hidden.tooltip).toMatchObject({ showContent: false, trigger: 'axis', axisPointer: { type: 'cross' } });
});

it('prints each recorded control in its own plot while keeping screen controls intact', () => {
    const params: ChartOptionParams = {
        ...baseParams(),
        showRoRET: true,
        xs: [0, 60, 600, 640],
        btActual: [190, 95, 210, 180],
        etActual: [200, 210, 240, 230],
        rorActual: [null, 28, 4, 99],
        rorEtActual: [null, -8, 36, 200],
        curveStyles: {
            ...DEFAULT_CURVE_STYLES,
            bt: { ...DEFAULT_CURVE_STYLES.bt, lineType: 'dotted' },
        },
        eventMarkers: [
            { event: 'FC Start', timeSec: 480, timeStr: '8:00', temp: '195°C', color: '#777' },
            { event: 'Drop', timeSec: 600, timeStr: '10:00', temp: '210°C', color: '#777' },
        ],
        controlData: {
            xs: [0, 60, 600],
            drumTemp: [50, 50, 50],
            heatPower: [65, 60, 0],
            heatSet: [70, 60, 0],
            fanSpeed: [30, 40, 50],
        },
    };
    const paper = buildRoastChartOption({ ...params, print: true });
    const screen = buildRoastChartOption(params);
    const paperSeries = Array.isArray(paper.series) ? paper.series : [];
    const screenSeries = Array.isArray(screen.series) ? screen.series : [];
    expect(paperSeries.map((series) => series.name)).toEqual([
        'BT Actual',
        'ET Actual',
        'RoR',
        'ET RoR',
        'Heat set',
        'Fan',
        'Drum',
        'Event curve labels',
    ]);
    expect(screenSeries.map((series) => series.name)).toEqual(expect.arrayContaining(['Drum', 'Heat', 'Fan']));
    expect(paper.xAxis).toEqual(expect.arrayContaining([expect.objectContaining({ min: 0, max: 600 })]));
    expect(paper.yAxis).toEqual(expect.arrayContaining([expect.objectContaining({ min: -10, max: 20, interval: 10 })]));
    for (const name of ['BT Actual', 'ET Actual', 'RoR', 'ET RoR', 'Heat set', 'Fan', 'Drum']) {
        expect(paperSeries.find((series) => series.name === name)).toMatchObject({ lineStyle: { type: 'solid' } });
    }
    expect(screenSeries.find((series) => series.name === 'BT Actual')).toMatchObject({ lineStyle: { type: 'dotted' } });
    expect(paper.yAxis).toEqual(
        expect.arrayContaining([
            expect.objectContaining({
                splitLine: expect.objectContaining({ lineStyle: expect.objectContaining({ type: 'dashed' }) }),
            }),
        ]),
    );
    const fahrenheit = buildRoastChartOption({ ...params, print: true, temperatureUnit: 'F' });
    expect(fahrenheit.yAxis).toEqual(
        expect.arrayContaining([expect.objectContaining({ min: -10, max: 20, interval: 10 })]),
    );
    expect(paperSeries.find((series) => series.name === 'BT Actual')).toMatchObject({
        data: [
            [0, 190],
            [60, 95],
            [600, 210],
            [640, 180],
        ],
    });
});

it.each([false, true])('fits printed temperature and control plots to selected BBP visibility (BBP: %s)', (showBbp) => {
    const xs = showBbp ? [-92, -2, 0, 60] : [0, 60];
    const btActual = showBbp ? [210, 195, 195, 155] : [195, 155];
    const paper = buildRoastChartOption({
        ...baseParams(),
        print: true,
        xs,
        btActual,
        bbpRange: showBbp ? { start: -92, end: 0 } : undefined,
        eventMarkers: [{ event: 'Drop', timeSec: 60, timeStr: '1:00', temp: '155°C', color: '#777' }],
        controlData: { xs, drumTemp: xs.map(() => 50), heatPower: xs.map(() => 20), fanSpeed: xs.map(() => 30) },
    });
    const axes = Array.isArray(paper.xAxis) ? paper.xAxis : [];
    expect(axes).toHaveLength(4);
    for (const axis of axes) expect(axis).toMatchObject({ min: showBbp ? -92 : 0, max: 60 });
    const series = Array.isArray(paper.series) ? paper.series : [];
    expect(series.find((curve) => curve.name === 'BT Actual')).toMatchObject({
        data: xs.map((t, index) => [t, btActual[index]]),
    });
});

it.each(['C', 'F'] as const)(
    'keeps the printed RoR axis fixed at -10 to 20 in °%s without changing recorded samples or screen axes',
    (unit) => {
        for (const controls of [false, true]) {
            const xs = [-30, 0, 30, 60, 300, 330];
            const params: ChartOptionParams = {
                ...baseParams(),
                temperatureUnit: unit,
                showRoRET: true,
                xs,
                btActual: [200, 195, 140, 100, 210, 190],
                rorActual: [999, -140, -18, 14, 8, 800].map((value) => toDisplayRoR(value, unit)),
                rorEtActual: [999, -145, -20, 22, 7, 900].map((value) => toDisplayRoR(value, unit)),
                eventMarkers: [{ event: 'Drop', timeSec: 300, timeStr: '5:00', temp: '210°C', color: '#777' }],
                controlData: controls
                    ? { xs, drumTemp: [], heatPower: [], fanSpeed: [30, 30, 30, 30, 30, 30] }
                    : undefined,
            };
            const paper = buildRoastChartOption({ ...params, print: true });
            const screen = buildRoastChartOption(params);
            expect(paper.yAxis).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        position: 'right',
                        min: -10,
                        max: 20,
                        interval: 10,
                        axisLabel: expect.objectContaining({ hideOverlap: true }),
                    }),
                ]),
            );
            expect(screen.yAxis).toEqual(
                expect.arrayContaining([
                    expect.objectContaining({
                        position: 'right',
                        min: toDisplayRoR(-5, unit),
                        max: toDisplayRoR(20, unit),
                    }),
                ]),
            );
            const series = Array.isArray(paper.series) ? paper.series : [];
            expect(series.find((item) => item.name === 'RoR')?.data).toEqual(
                xs.map((t, i) => [t, params.rorActual[i]]),
            );
            expect(series.find((item) => item.name === 'ET RoR')?.data).toEqual(
                xs.map((t, i) => [t, params.rorEtActual[i]]),
            );
        }
    },
);

it.each([
    { label: 'empty', rorActual: [] },
    { label: 'missing or invalid', rorActual: [null, Number.NaN, Number.POSITIVE_INFINITY] },
    { label: 'negative or zero', rorActual: [-140, -18, 0] },
])('keeps the fixed print RoR scale with $label samples', ({ rorActual }) => {
    const paper = buildRoastChartOption({ ...baseParams(), print: true, xs: [0, 30, 60], rorActual });
    expect(paper.yAxis).toMatchObject([{}, { min: -10, max: 20, interval: 10 }]);
});

it.each([true, false])('prints major roast events including TP (stored TP: %s)', (storedTp) => {
    const times = [0, 70, 230, 480, 520, 560, 600, 640];
    const temperatures = [200, 95, 153, 199, 204, 208, 211, 205];
    const events = ['Charge', 'TP', 'Yellow', 'FC Start', 'FC Rolling', 'FC End', 'Drop', 'End'];
    const option = buildRoastChartOption({
        ...baseParams(),
        print: true,
        xs: times,
        btActual: temperatures,
        turningPoints: storedTp ? [] : [{ timeSec: 70, temp: 95 }],
        eventMarkers: [
            ...events.flatMap((event, index) =>
                event === 'TP' && !storedTp
                    ? []
                    : [{ event, timeSec: times[index], tempC: temperatures[index], temp: '', timeStr: '', color: '' }],
            ),
            { event: 'Note', timeSec: 230, tempC: 153, temp: '', timeStr: '', color: '', note: 'Private note' },
        ],
    });
    const chart = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width: 538, height: 625 });
    try {
        chart.setOption(option);
        const svg = chart.renderToSVGString();
        for (const event of events.slice(0, -1)) expect(svg).toContain(`${event}|`);
        expect(svg).not.toContain('End|10:40');
        expect(svg).not.toContain('Private note');
        expect(svg.match(/TP\|/g)).toHaveLength(1);
    } finally {
        chart.dispose();
    }
});

it.each([
    {
        label: 'no recorded controls',
        values: { heatPower: [null, null, null], fanSpeed: [null, null, null], drumTemp: [null, null, null] },
        names: [],
    },
    {
        label: 'a recorded zero fan value',
        values: { heatPower: [null, null, null], fanSpeed: [0, 0, null], drumTemp: [null, null, null] },
        names: ['Fan'],
    },
    {
        label: 'gas commands without feedback',
        values: {
            heatPower: [null, null, null],
            heatSet: [0, null, null],
            fanSpeed: [null, null, null],
            drumTemp: [null, null, null],
        },
        names: ['Heat set'],
    },
    {
        label: 'separate physical-unit controls',
        values: { heatPower: [null, null, null], fanSpeed: [700, 900, 5_000_000], drumTemp: [1200, 1350, 9999] },
        names: ['Fan', 'Drum'],
    },
    {
        label: 'controls recorded only after Drop',
        values: { heatPower: [null, null, 50], fanSpeed: [null, null, 30], drumTemp: [null, null, 60] },
        names: [],
    },
    {
        label: 'acknowledged commands without feedback',
        values: {
            heatPower: [null, null, null],
            fanSpeed: [null, null, null],
            drumTemp: [null, null, null],
            changes: [
                { timeSec: 10, values: { heater: 25, fan: 0, drum: 60 } },
                { timeSec: 40, values: { fan: 30 } },
            ],
        },
        names: ['Heat set', 'Fan set', 'Drum set'],
    },
])('prints only $label', ({ values, names }) => {
    const controlData: ControlData = {
        xs: [0, 30, 90],
        ...values,
        readUnits: [
            { fan: 'Pa', drum: 'RPM' },
            { fan: 'Pa', drum: 'RPM' },
        ],
    };
    const option = buildRoastChartOption({
        ...baseParams(),
        print: true,
        xs: [0, 30, 90],
        controlData,
        showControlDrum: false,
        showControlHeat: false,
        showControlFan: false,
        eventMarkers: [{ event: 'Drop', timeSec: 60, timeStr: '1:00', temp: '185°C', color: '#777' }],
    });
    expect(option.grid).toHaveLength(names.length + 1);
    const series = (Array.isArray(option.series) ? option.series : []).filter((item) =>
        ['Heat set', 'Heat', 'Fan', 'Drum', 'Fan set', 'Drum set'].includes(String(item.name)),
    );
    expect(series.map((item) => item.name)).toEqual(names);
    const printedNames: readonly string[] = names;
    if (printedNames.includes('Drum')) {
        expect(series.find((item) => item.name === 'Fan')).toMatchObject({
            data: [
                [0, 700],
                [30, 900],
            ],
        });
        expect(option.yAxis).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ name: 'Fan (Pa)', gridIndex: 1 }),
                expect.objectContaining({ name: 'Drum (RPM)', gridIndex: 2 }),
            ]),
        );
    }
    if (printedNames.includes('Fan set')) {
        expect(series.find((item) => item.name === 'Fan set')).toMatchObject({
            data: [
                [10, 0],
                [40, 30],
                [60, 30],
            ],
            step: 'end',
        });
    }
});

describe('imported chart ticks', () => {
    it.each([false, true])('renders minor ticks on every time axis (controls: %s)', (controls) => {
        const option = buildRoastChartOption({
            ...baseParams(),
            controlData: controls ? { xs: [], drumTemp: [], heatPower: [], fanSpeed: [] } : undefined,
            axisSettings: {
                timeTickIntervalSec: 60,
                timeMinorTickIntervalSec: 15,
                tempLabelInterval: 50,
            },
        });
        const xAxes = option.xAxis as { interval: number; minorTick: { splitNumber: number } }[];
        expect(xAxes).toHaveLength(controls ? 2 : 1);
        for (const axis of xAxes) {
            expect(axis.interval).toBe(60);
            expect(axis.minorTick.splitNumber).toBe(4);
        }
        const yAxes = option.yAxis as { interval: number; axisLabel: { formatter: (value: number) => string } }[];
        expect(yAxes[0].interval).toBe(10);
        expect(yAxes[0].axisLabel.formatter(50)).toBe('50');
        expect(yAxes[0].axisLabel.formatter(60)).toBe('');
    });

    it('keeps usable subdivisions when the major tick is later changed', () => {
        const option = buildRoastChartOption({
            ...baseParams(),
            axisSettings: {
                timeTickIntervalSec: 30,
                timeMinorTickIntervalSec: 20,
                tempLabelInterval: 50,
            },
        });
        expect(option.xAxis).toMatchObject([{ minorTick: { splitNumber: 2 } }]);
    });
});

describe('buildRoastChartOption font scale', () => {
    it.each([5 / 6, 1, 1.01, 1.13, 1.25, 1.5, 1.75, 1.99, 2])(
        'scales chart labels by %s without moving the axes',
        (fontScale) => {
            const option = buildRoastChartOption({
                ...baseParams(),
                fontScale,
                bbpRange: { start: 0, end: 60, label: 'PREHEAT' },
            });
            const yAxis = option.yAxis as { axisLabel?: { fontSize?: number } }[];
            expect(yAxis[0]?.axisLabel?.fontSize).toBe(14 * Math.min(1, fontScale));
            expect(option.grid).toMatchObject([
                { left: CHART_GRID_LEFT, right: CHART_GRID_RIGHT_WITH_ROR, bottom: 65 },
            ]);
            const series = option.series as {
                id?: string;
                z?: number;
                name?: string;
                markArea?: {
                    z?: number;
                    label?: { show?: boolean; fontSize?: number; fontFamily?: string; fontWeight?: number };
                };
            }[];
            const bbp = series.find((item) => item.id === 'bbp-label');
            expect(bbp?.markArea).toMatchObject({
                z: CHART_LABEL_Z,
                label: {
                    show: true,
                    fontSize: 14 * fontScale,
                    fontFamily: 'Inconsolata',
                    fontWeight: 500,
                },
            });
            expect(series.find((item) => item.id === 'bbp-background')?.markArea?.label?.show).toBe(false);
            expect(series.find((item) => item.name === 'BT Actual')?.z).toBeLessThan(CHART_LABEL_Z);
            expect(series.find((item) => item.id === 'event-curve-labels')?.z).toBe(CHART_LABEL_Z);
            expect(markerLabelFont(fontScale)).toBe(`600 ${12 * fontScale}px Inconsolata`);
        },
    );
});

describe('time axis labels', () => {
    const labeled = (option: ReturnType<typeof buildRoastChartOption>) => {
        const axes = (Array.isArray(option.xAxis) ? option.xAxis : [option.xAxis]) as {
            axisLabel?: { show?: boolean; rotate?: number; align?: string };
        }[];
        return axes.find((axis) => axis?.axisLabel?.show !== false)?.axisLabel;
    };

    it('keeps screen and report time ticks horizontal', () => {
        const withControls = buildRoastChartOption({
            ...baseParams(),
            controlData: { xs: [0, 60], drumTemp: [50, 50], heatPower: [80, 60], fanSpeed: [20, 30] },
        });
        expect(labeled(withControls)?.rotate ?? 0).toBe(0);
        expect(labeled(buildRoastChartOption(baseParams()))?.rotate ?? 0).toBe(0);
        expect(labeled(buildRoastChartOption({ ...baseParams(), report: true }))?.rotate ?? 0).toBe(0);
    });

    it('tilts print time ticks 45 degrees', () => {
        expect(labeled(buildRoastChartOption({ ...baseParams(), print: true }))).toMatchObject({
            rotate: roastPdfLayout.timeLabelRotate,
            align: 'right',
        });
        expect(
            labeled(
                buildRoastChartOption({
                    ...baseParams(),
                    print: true,
                    controlData: { xs: [0, 60], drumTemp: [50, 50], heatPower: [80, 60], fanSpeed: [20, 30] },
                }),
            ),
        ).toMatchObject({ rotate: roastPdfLayout.timeLabelRotate, align: 'right' });
    });
});

describe('phase line', () => {
    const drying = {
        name: 'Drying',
        startSec: 0,
        endSec: 180,
        durationSec: 180,
        pct: 100,
        color: '#fff',
    };

    it('keeps the plot where it was and still draws the phase line', () => {
        const option = buildRoastChartOption({ ...baseParams(), phaseSegments: [drying] });
        expect(option.grid).toMatchObject([{ bottom: 65 }]);
        const phase = (option.series as { id?: string; data?: unknown[] }[]).find(
            (series) => series.id === 'phase-bar',
        );
        expect(phase?.data).toEqual([[0, 180, 180, 'Drying']]);
    });

    it('does not shrink the temperature grid when a control chart is below', () => {
        const option = buildRoastChartOption({
            ...baseParams(),
            phaseSegments: [drying],
            controlData: { xs: [0, 60], drumTemp: [50, 50], heatPower: [80, 60], fanSpeed: [20, 30] },
        });
        expect(option.grid).toMatchObject([{ height: '76%' }, { top: '79%', bottom: 30 }]);
    });
});

describe('buildRoastChartOption', () => {
    it.each(['C', 'F'] as const)(
        'keeps print temperature ticks 50 degrees apart in °%s even for narrow ranges',
        (temperatureUnit) => {
            for (const controls of [false, true]) {
                const paper = buildRoastChartOption({
                    ...baseParams(),
                    print: true,
                    temperatureUnit,
                    tempMinC: 180,
                    tempMaxC: 210,
                    xs: [0, 60],
                    btActual: [185, 205],
                    controlData: controls
                        ? { xs: [0, 60], drumTemp: [50, 50], heatPower: [80, 60], fanSpeed: [20, 30] }
                        : undefined,
                });
                expect(paper.yAxis).toEqual(
                    expect.arrayContaining([
                        expect.objectContaining({
                            gridIndex: 0,
                            interval: 50,
                            min: temperatureUnit === 'F' ? 350 : 150,
                            max: temperatureUnit === 'F' ? 450 : 250,
                        }),
                    ]),
                );
            }
        },
    );

    it('separates three recorded control plots even when screen controls are merged', () => {
        const params = {
            ...baseParams(),
            mergeControlChart: true,
            controlData: { xs: [0, 60], drumTemp: [50, 50], heatPower: [80, 60], fanSpeed: [20, 30] },
        };
        const screen = buildRoastChartOption(params);
        const paper = buildRoastChartOption({ ...params, print: true });
        expect(screen.grid).toMatchObject([{ bottom: 30 }]);
        expect(paper.grid).toMatchObject([
            { left: 40, right: 40 },
            { left: 40, right: 40 },
            { left: 40, right: 40 },
            { left: 40, right: 40 },
        ]);
        const grids = Array.isArray(paper.grid) ? paper.grid : [];
        expect(Number(grids[1].height)).toBeGreaterThan(Number(grids[2].height));
        for (let index = 1; index < grids.length; index++) {
            expect(grids[index].show).not.toBe(true);
            expect(
                Number(grids[index].top) - Number(grids[index - 1].top) - Number(grids[index - 1].height),
            ).toBeCloseTo(roastPdfLayout.plotGap + roastPdfLayout.axisSpace);
        }
        expect(paper.xAxis).toMatchObject([
            {
                gridIndex: 0,
                name: 'Time',
                axisLabel: {
                    show: true,
                    fontFamily: 'SUIT',
                    fontSize: 8,
                    rotate: roastPdfLayout.timeLabelRotate,
                    align: 'right',
                },
                splitLine: { show: false },
            },
            {
                gridIndex: 1,
                name: 'Time',
                axisLabel: {
                    show: true,
                    fontFamily: 'SUIT',
                    fontSize: 8,
                    rotate: roastPdfLayout.timeLabelRotate,
                    align: 'right',
                },
                splitLine: { show: false },
            },
            {
                gridIndex: 2,
                name: 'Time',
                axisLabel: {
                    show: true,
                    fontFamily: 'SUIT',
                    fontSize: 8,
                    rotate: roastPdfLayout.timeLabelRotate,
                    align: 'right',
                },
                splitLine: { show: false },
            },
            {
                gridIndex: 3,
                name: 'Time',
                axisLabel: {
                    show: true,
                    formatter: expect.any(Function),
                    fontFamily: 'SUIT',
                    fontSize: 8,
                    rotate: roastPdfLayout.timeLabelRotate,
                    align: 'right',
                },
                splitLine: { show: false },
            },
        ]);
        expect(paper.yAxis).toMatchObject([
            { name: 'BT / ET (°C)', splitLine: { show: true }, axisLabel: { fontFamily: 'SUIT', fontSize: 8 } },
            { name: 'RoR (°C/min)', splitLine: { show: false } },
            {
                name: 'Heat',
                gridIndex: 1,
                interval: 10,
                splitLine: { show: true, lineStyle: { type: 'dashed', opacity: 0.5 } },
            },
            { name: 'Fan', gridIndex: 2, interval: 10, splitLine: { show: true } },
            { name: 'Drum', gridIndex: 3, interval: 10, splitLine: { show: true } },
        ]);
        expect(paper.series).toEqual(
            expect.arrayContaining([
                expect.objectContaining({ name: 'Heat', xAxisIndex: 1, yAxisIndex: 2 }),
                expect.objectContaining({ name: 'Fan', xAxisIndex: 2, yAxisIndex: 3 }),
                expect.objectContaining({ name: 'Drum', xAxisIndex: 3, yAxisIndex: 4 }),
            ]),
        );
    });

    it('covers the full supported Fahrenheit ranges with one-unit number spacing', () => {
        const option = buildRoastChartOption({
            ...baseParams(),
            temperatureUnit: 'F',
            tempMinC: 0,
            tempMaxC: 500,
            rorYMin: -100,
            rorYMax: 300,
            axisSettings: {
                tempLabelInterval: 1,
                rorLabelInterval: 5 / 9,
                horizontalGridInterval: 5,
                timeTickIntervalSec: 60,
            },
        });
        expect(option.yAxis).toMatchObject([
            { axisLabel: { customValues: expect.arrayContaining([30, 900, 940]) } },
            { axisLabel: { customValues: expect.arrayContaining([-180, 0, 540]) } },
        ]);
    });

    it.each([false, true])('draws only the shared horizontal grid (controls: %s)', (controls) => {
        const option = buildRoastChartOption({
            ...baseParams(),
            rorYMin: -10,
            rorYMax: 20,
            controlData: controls ? { xs: [], drumTemp: [], heatPower: [], fanSpeed: [] } : undefined,
            axisSettings: {
                tempLabelInterval: 50,
                timeTickIntervalSec: 60,
                horizontalGridInterval: 10,
                rorLabelInterval: 1,
            },
        });
        const ror = (
            option.yAxis as {
                gridIndex: number;
                position?: string;
                interval?: number;
                splitLine?: { show?: boolean };
                axisLabel?: { hideOverlap?: boolean; customValues?: number[]; formatter?: (value: number) => string };
            }[]
        ).find((axis) => axis.gridIndex === 0 && axis.position === 'right');
        expect(ror?.interval).toBe(1);
        expect(ror?.splitLine?.show).toBe(false);
        expect(ror?.axisLabel?.hideOverlap).toBe(true);
        expect(ror?.axisLabel?.customValues).toEqual(Array.from({ length: 31 }, (_, index) => index - 10));
        expect(ror?.axisLabel?.formatter?.(5.5)).toBe('');
        expect(ror?.axisLabel?.formatter?.(5)).toBe('5');

        const collect = (height: number) => {
            const chart = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width: 900, height });
            try {
                chart.setOption(option);
                const yOf = (value: number) => chart.convertToPixel({ yAxisIndex: 0 }, value) as number;
                const displayList = chart.getZr().storage.getDisplayList() as {
                    type: string;
                    style?: { text?: string };
                    shape?: { x1?: number; x2?: number; y1?: number; y2?: number };
                }[];
                const top = yOf(250);
                const bottom = yOf(50);
                const horizontalYs = displayList.flatMap((el) => {
                    const { y1, y2, x1, x2 } = el.shape ?? {};
                    return y1 != null &&
                        y2 === y1 &&
                        x1 != null &&
                        x2 != null &&
                        Math.abs(x2 - x1) > 20 &&
                        y1 > top + 1 &&
                        y1 < bottom - 1
                        ? [y1]
                        : [];
                });
                const gridYs = Array.from({ length: 21 }, (_, index) => yOf(50 + index * 10));
                expect(horizontalYs.length).toBeGreaterThan(0);
                expect(
                    horizontalYs
                        .filter((y) => !gridYs.some((gridY) => Math.abs(gridY - y) < 1.5))
                        .map((y) => chart.convertFromPixel({ yAxisIndex: 0 }, y)),
                ).toEqual([]);
                const hasHorizontalAt = (y: number) =>
                    displayList.some((el) => {
                        const { y1, y2, x1, x2 } = el.shape ?? {};
                        return (
                            y1 != null &&
                            y2 != null &&
                            x1 != null &&
                            x2 != null &&
                            Math.abs(y1 - y) < 1.5 &&
                            Math.abs(y2 - y) < 1.5 &&
                            Math.abs(x2 - x1) > 20
                        );
                    });
                const labels = new Set(
                    displayList.filter((el) => el.type === 'tspan' && el.style?.text).map((el) => el.style?.text),
                );
                return { chart, yOf, hasHorizontalAt, labels };
            } catch (error) {
                chart.dispose();
                throw error;
            }
        };

        const compact = collect(400);
        const tall = collect(800);
        try {
            for (const value of [60, 70, 120, 180, 240]) {
                expect(compact.hasHorizontalAt(compact.yOf(value))).toBe(true);
                expect(tall.hasHorizontalAt(tall.yOf(value))).toBe(true);
            }
            const rorLabels = (labels: Set<string | undefined>) =>
                [...labels].filter(
                    (text) => text != null && /^-?\d+$/.test(text) && Number(text) <= 20 && Number(text) >= -10,
                );
            expect(rorLabels(compact.labels).length).toBeLessThan(rorLabels(tall.labels).length);
            expect(
                [...compact.labels, ...tall.labels].filter(
                    (text) => text != null && /^-?\d+\.\d+$/.test(text) && Number(text) <= 20 && Number(text) >= -10,
                ),
            ).toEqual([]);
            expect(tall.labels.has('19')).toBe(true);
            expect(tall.labels.has('18')).toBe(true);
            const mid = collect(640);
            try {
                expect(mid.labels.has('19')).toBe(true);
                expect(mid.labels.has('18')).toBe(true);
            } finally {
                mid.chart.dispose();
            }
        } finally {
            compact.chart.dispose();
            tall.chart.dispose();
        }
    });

    it.each(['C', 'F'] as const)(
        'aligns rendered custom RoR labels with their tick coordinates in %s',
        (temperatureUnit) => {
            const chart = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width: 600, height: 400 });
            try {
                chart.setOption(
                    buildRoastChartOption({
                        ...baseParams(),
                        temperatureUnit,
                        axisSettings: {
                            tempLabelInterval: 50,
                            timeTickIntervalSec: 60,
                            rorTicksC: [1, 3, 7],
                        },
                    }),
                );
                type TextSpan = {
                    type: string;
                    style?: { text?: string };
                    getBoundingRect: () => { x: number; y: number; width: number; height: number };
                    transformCoordToGlobal: (x: number, y: number) => number[];
                };
                const elements = chart.getZr().storage.getDisplayList() as unknown as TextSpan[];
                for (const celsius of [1, 3, 7]) {
                    const value = Number((temperatureUnit === 'F' ? celsius * 1.8 : celsius).toFixed(6));
                    const label = elements.find((el) => el.type === 'tspan' && el.style?.text === String(value));
                    expect(label).toBeDefined();
                    if (!label) continue;
                    const box = label.getBoundingRect();
                    const center = label.transformCoordToGlobal(box.x + box.width / 2, box.y + box.height / 2);
                    expect(center[1]).toBeCloseTo(chart.convertToPixel({ yAxisIndex: 1 }, value) as number, 1);
                }
            } finally {
                chart.dispose();
            }
        },
    );

    it('uses native custom temperature ticks and clears them when returning to a custom interval', () => {
        for (const temperatureUnit of ['C', 'F'] as const) {
            for (const controls of [false, true]) {
                const params = {
                    ...baseParams(),
                    temperatureUnit,
                    controlData: controls
                        ? { xs: [0, 120], drumTemp: [50, 50], heatPower: [80, 40], fanSpeed: [30, 40] }
                        : undefined,
                };
                const chart = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width: 600, height: 400 });
                try {
                    const custom = buildRoastChartOption({
                        ...params,
                        axisSettings: {
                            tempLabelInterval: 75,
                            timeTickIntervalSec: 60,
                            tempTicksC: [100, 181.5, 210],
                        },
                    });
                    chart.setOption(custom);
                    const axis = (
                        custom.yAxis as {
                            axisTick: { customValues: number[] };
                            axisLabel: { customValues: number[]; formatter: (value: number) => string };
                        }[]
                    )[0];
                    const expected = temperatureUnit === 'C' ? [100, 181.5, 210] : [212, 358.7, 410];
                    expect(axis.axisTick.customValues).toEqual(expected);
                    expect(axis.axisLabel.customValues).toEqual(expected);
                    expect(axis.axisLabel.formatter(expected[1])).toBe(String(expected[1]));
                    const restored = buildRoastChartOption({
                        ...params,
                        axisSettings: {
                            tempLabelInterval: 2.5,
                            timeTickIntervalSec: 60,
                            tempTicksC: [],
                        },
                    });
                    chart.setOption(restored);
                    const reset = (
                        chart.getOption().yAxis as {
                            interval: number;
                            axisTick: { customValues?: number[] };
                            axisLabel: { customValues?: number[] };
                        }[]
                    )[0];
                    expect(reset.interval).toBe(10);
                    expect(reset.axisTick.customValues).toBeUndefined();
                    expect(reset.axisLabel.customValues).toEqual(expect.arrayContaining([150, 152.5]));
                    expect(
                        (
                            restored.yAxis as { axisLabel: { formatter: (value: number) => string } }[]
                        )[0].axisLabel.formatter(102.5),
                    ).toBe('102.5');
                } finally {
                    chart.dispose();
                }
            }
        }
    });

    it.each(['C', 'F'] as const)('keeps shared grid spacing independent of number lists (%s)', (temperatureUnit) => {
        const option = buildRoastChartOption({
            ...baseParams(),
            temperatureUnit,
            axisSettings: {
                tempLabelInterval: 50,
                timeTickIntervalSec: 60,
                horizontalGridInterval: 1,
                rorTicksC: [-5, 0, 10],
            },
        });
        expect(option.yAxis).toMatchObject([
            { interval: temperatureUnit === 'F' ? 1.8 : 1, splitLine: { show: true } },
            { splitLine: { show: false } },
        ]);
    });

    it.each([
        { showRoR: false, showRoRET: false, report: false },
        { showRoR: false, showRoRET: true, report: false },
        { showRoR: true, showRoRET: false, report: true },
    ])('uses the left temperature grid for visibility and reports: %o', (presentation) => {
        const option = buildRoastChartOption({
            ...baseParams(),
            ...presentation,
            axisSettings: {
                tempLabelInterval: 50,
                timeTickIntervalSec: 60,
                horizontalGridInterval: 1,
            },
        });
        expect(option.yAxis).toMatchObject([
            { interval: 1, splitLine: { show: true } },
            { splitLine: { show: false } },
        ]);
    });

    it('uses a RoR tick list and restores interval labels', () => {
        const chart = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width: 600, height: 400 });
        try {
            const listed = buildRoastChartOption({
                ...baseParams(),
                temperatureUnit: 'F',
                axisSettings: {
                    tempLabelInterval: 50,
                    timeTickIntervalSec: 60,
                    rorTicksC: [-5, 0, 10],
                    horizontalGridInterval: 5,
                },
            });
            chart.setOption(listed);
            const ror = (
                listed.yAxis as {
                    gridIndex: number;
                    position?: string;
                    axisTick: { customValues?: number[] };
                    axisLabel: { formatter: (value: number) => string };
                    splitLine?: { show?: boolean };
                }[]
            ).find((axis) => axis.gridIndex === 0 && axis.position === 'right');
            expect(ror?.axisTick.customValues).toEqual([-9, 0, 18]);
            expect(ror?.axisLabel.formatter(18)).toBe('18');
            expect(ror?.splitLine?.show).toBe(false);
            const restored = buildRoastChartOption({
                ...baseParams(),
                axisSettings: {
                    tempLabelInterval: 50,
                    timeTickIntervalSec: 60,
                    rorTicksC: [],
                    horizontalGridInterval: 4,
                    rorLabelInterval: 8,
                },
            });
            chart.setOption(restored);
            const reset = (
                chart.getOption().yAxis as {
                    gridIndex: number;
                    position?: string;
                    interval?: number;
                    axisTick: { customValues?: number[] };
                    axisLabel: { formatter?: (value: number) => string };
                    splitLine?: { show?: boolean };
                }[]
            ).find((axis) => axis.gridIndex === 0 && axis.position === 'right');
            expect(reset?.interval).toBe(8);
            expect(reset?.splitLine?.show).toBe(false);
            expect(reset?.axisTick.customValues).toBeUndefined();
            expect(reset?.axisLabel.formatter?.(0)).toBe('0');
            expect(reset?.axisLabel.formatter?.(4)).toBe('');
        } finally {
            chart.dispose();
        }
    });

    it('changes number spacing without changing axis ranges or grid intervals', () => {
        for (const temperatureUnit of ['C', 'F'] as const) {
            for (const controls of [false, true]) {
                for (const report of [false, true]) {
                    const params = {
                        ...baseParams(),
                        xs: [0, 30, 60],
                        btActual: [100, 110, 120],
                        tempMinC: 133,
                        tempMaxC: 237,
                        eventMarkers: [
                            { timeSec: 30, event: 'Note', color: '#888', timeStr: '', temp: '', note: 'Top' },
                        ],
                        temperatureUnit,
                        report,
                        controlData: controls
                            ? { xs: [0, 120], drumTemp: [50, 50], heatPower: [80, 40], fanSpeed: [30, 40] }
                            : undefined,
                    };
                    const configured = buildRoastChartOption({
                        ...params,
                        axisSettings: { tempLabelInterval: 50, timeTickIntervalSec: 30 },
                    });
                    expect(configured.xAxis).toEqual(
                        expect.arrayContaining([expect.objectContaining({ interval: 30 })]),
                    );
                    for (const axis of configured.xAxis as { interval: number }[]) expect(axis.interval).toBe(30);
                    const axis = (
                        configured.yAxis as {
                            interval: number;
                            min: number;
                            max: number;
                            axisLabel: { formatter: (value: number) => string; hideOverlap: boolean };
                        }[]
                    )[0];
                    const baseline = buildRoastChartOption({
                        ...params,
                        axisSettings: { tempLabelInterval: 25, timeTickIntervalSec: 60 },
                    }).yAxis as { interval: number; min: number; max: number }[];
                    expect([axis.min, axis.max, axis.interval]).toEqual([
                        baseline[0].min,
                        baseline[0].max,
                        baseline[0].interval,
                    ]);
                    expect(axis.axisLabel.formatter(100)).toBe('100');
                    expect(axis.axisLabel.formatter(125)).toBe('');
                    expect(axis.axisLabel.hideOverlap).toBe(true);
                    const coord = vi.fn(() => [50, 10]);
                    const labels = (
                        configured.series as { id?: string; renderItem?: (params: unknown, api: unknown) => unknown }[]
                    ).find((series) => series.id === 'event-curve-labels');
                    labels?.renderItem?.(
                        { dataIndex: 0, coordSys: { x: 0, y: 0, width: 300, height: 300 } },
                        { coord, getWidth: () => 300 },
                    );
                    expect(coord).toHaveBeenCalledWith([30, 110]);
                    const defaults = buildRoastChartOption({
                        ...params,
                        axisSettings: { tempLabelInterval: 50, timeTickIntervalSec: 60 },
                    });
                    expect((defaults.yAxis as { interval: number }[])[0].interval).toBe(axis.interval);
                    expect((defaults.xAxis as { interval: number }[])[0].interval).toBe(60);
                    const labelsDefault = (
                        defaults.yAxis as { axisLabel: { formatter: (value: number) => string } }[]
                    )[0].axisLabel;
                    expect(labelsDefault.formatter(150)).toBe('150');
                    expect(labelsDefault.formatter(160)).toBe('');
                }
            }
        }
    });

    it('keeps useful time and temperature ticks on a short report', () => {
        const option = buildRoastChartOption({
            ...baseParams(),
            report: true,
            xViewMax: 11,
            tempMinC: 180,
            tempMaxC: 200,
        });
        expect(option.xAxis).toEqual(expect.arrayContaining([expect.objectContaining({ interval: 5 })]));
        expect(option.yAxis).toEqual(
            expect.arrayContaining([expect.objectContaining({ interval: 10, min: 180, max: 200 })]),
        );
    });

    it('simplifies report axes in both layouts without changing recorded samples or instrument defaults', () => {
        for (const temperatureUnit of ['C', 'F'] as const) {
            for (const controls of [false, true]) {
                const params = {
                    ...baseParams(),
                    temperatureUnit,
                    tempMinC: 93,
                    tempMaxC: 217,
                    xs: [0, 60, 120],
                    btActual: [200, null, 150],
                    controlData: controls
                        ? { xs: [0, 120], drumTemp: [50, 50], heatPower: [80, 40], fanSpeed: [30, 40] }
                        : undefined,
                };
                const report = buildRoastChartOption({ ...params, report: true });
                const instrument = buildRoastChartOption(params);
                expect(report.xAxis).toEqual(
                    expect.arrayContaining([
                        expect.objectContaining({
                            axisLine: { show: false },
                            splitLine: { show: false },
                            minorSplitLine: { show: false },
                        }),
                    ]),
                );
                expect(report.yAxis).toEqual(
                    expect.arrayContaining([
                        expect.objectContaining({ interval: 50, splitLine: expect.objectContaining({ show: true }) }),
                        expect.objectContaining({
                            position: 'right',
                            interval: temperatureUnit === 'F' ? 10 : 5,
                            splitLine: expect.objectContaining({ show: false }),
                        }),
                    ]),
                );
                const tempAxis = (report.yAxis as { min: number; max: number }[])[0];
                expect(tempAxis.min % 50).toBe(0);
                expect(tempAxis.max % 50).toBe(0);
                const samples = (option: typeof report) =>
                    (option.series as { name?: string; data: unknown }[]).find((series) => series.name === 'BT Actual')
                        ?.data;
                expect(samples(report)).toEqual([
                    [0, 200],
                    [60, null],
                    [120, 150],
                ]);
                expect(samples(report)).toEqual(samples(instrument));
                expect(instrument.xAxis).toEqual(
                    expect.arrayContaining([
                        expect.objectContaining({ minorSplitLine: expect.objectContaining({ show: true }) }),
                    ]),
                );
            }
        }
    });

    it('shades only the visible BBP interval on both grids without shifting Charge', () => {
        const option = buildRoastChartOption({
            ...baseParams(),
            xs: [-92, -2, 0, 60],
            btActual: [210, 195, 195, 155],
            etActual: [220, 215, 215, 210],
            rorActual: [null, null, 0, 5],
            bbpRange: { start: -92, end: 0 },
            xViewMin: -60,
            xViewMax: 60,
            controlData: { xs: [-92, 0, 60], drumTemp: [50, 50, 50], heatPower: [20, 50, 45], fanSpeed: [30, 30, 30] },
        });
        const series = option.series as {
            id?: string;
            name?: string;
            xAxisIndex: number;
            data: unknown;
            markArea?: { data: unknown; itemStyle: unknown };
        }[];
        const backgrounds = series.filter((s) => s.id === 'bbp-background' || s.id === 'bbp-control-background');
        expect(backgrounds.map((s) => s.xAxisIndex)).toEqual([0, 1]);
        const axes = option.xAxis as { min: number; max: number }[];
        expect(axes.map((axis) => [axis.min, axis.max])).toEqual([
            [-60, 60],
            [-60, 60],
        ]);
        for (const s of backgrounds) {
            expect(s.markArea?.data).toEqual([[{ name: 'BBP', xAxis: -60 }, { xAxis: 0 }]]);
            expect(s.markArea?.itemStyle).toEqual({ color: mockColors.bbpFill });
        }
        expect(series.find((s) => s.name === 'BT Actual')?.data).toEqual([
            [-92, 210],
            [-2, 195],
            [0, 195],
            [60, 155],
        ]);
        const roastOnly = buildRoastChartOption({ ...baseParams(), bbpRange: { start: -92, end: 0 }, xViewMin: 0 });
        expect((roastOnly.series as typeof series).find((s) => s.id === 'bbp-background')?.markArea?.data).toEqual([]);
    });
    it('builds single-grid option for empty data', () => {
        const option = buildRoastChartOption(baseParams());
        const series = option.series as unknown[];
        const yAxis = option.yAxis as unknown[];

        // BT Actual, ET, RoR, and the always-on event label series (clears stale zoom labels).
        expect(series).toHaveLength(4);
        expect(yAxis).toHaveLength(2);
        expect(option.grid).toHaveLength(1);
        expect(option.dataZoom).toEqual([]);
    });

    it('hides axis tooltip past the last drawn sample when target continues', () => {
        const option = buildRoastChartOption({
            ...baseParams(),
            xs: [0, 71, 900],
            btActual: [195, 210, null],
            etActual: [200, 215, null],
            rorActual: [null, 4, null],
            targetXs: [0, 71, 120],
            targetBt: [195, 210.1, 210],
            charged: false,
            currentTimeSec: 71,
            controlData: {
                xs: [0, 71],
                drumTemp: [50, 50],
                heatPower: [20, 20],
                fanSpeed: [15, 15],
                heatSet: [20, 20],
            },
        });
        const tooltip = option.tooltip as {
            formatter: (params: unknown) => string;
            axisPointer?: { snap?: boolean };
        };
        expect(tooltip.axisPointer?.snap).toBe(false);
        expect(tooltip.formatter([{ axisValue: 71, seriesName: 'BT Target', value: [71, 210.1] }])).toBe('');
        expect(
            tooltip.formatter([
                { axisValue: 120, seriesName: 'BT Target', value: [120, 210.1] },
                { axisValue: 120, seriesName: 'Heat', value: [120, 20] },
            ]),
        ).toBe('');
        expect(
            tooltip.formatter([
                { axisValue: 71, seriesName: 'BT Actual', value: [71, 210] },
                { axisValue: 71, seriesName: 'BT Target', value: [71, 210.1] },
            ]),
        ).toContain('Bean Temp');
    });

    it('still shows history tooltip when currentTimeSec is 0', () => {
        const option = buildRoastChartOption({
            ...baseParams(),
            xs: [0, 300, 600],
            btActual: [100, 150, 200],
            etActual: [110, 160, 210],
            rorActual: [10, 12, 8],
            currentTimeSec: 0,
            targetXs: [0, 300, 600, 780],
            targetBt: [100, 150, 200, 210],
        });
        const formatter = (option.tooltip as { formatter: (params: unknown) => string }).formatter;
        expect(formatter([{ axisValue: 300, seriesName: 'BT Actual', value: [300, 150] }])).toContain('Bean Temp');
        expect(formatter([{ axisValue: 700, seriesName: 'BT Target', value: [700, 205] }])).toBe('');
    });

    it('draws a dashed Heat set series only when heatSet has values', () => {
        const controlData = { xs: [0, 60], drumTemp: [50, 55], heatPower: [40, 45], fanSpeed: [30, 35] };
        const heatSetSeries = (p: ChartOptionParams) =>
            (buildRoastChartOption(p).series as { name?: string; lineStyle?: { type?: string } }[]).filter(
                (s) => s.name === 'Heat set',
            );

        expect(heatSetSeries({ ...baseParams(), controlData })).toHaveLength(0);
        expect(heatSetSeries({ ...baseParams(), controlData: { ...controlData, heatSet: [null, null] } })).toHaveLength(
            0,
        );
        const [series] = heatSetSeries({ ...baseParams(), controlData: { ...controlData, heatSet: [70, null] } });
        expect(series?.lineStyle?.type).toBe('dashed');
    });

    it('draws the profile Heat target over the control timeline', () => {
        const option = buildRoastChartOption({
            ...baseParams(),
            controlData: {
                xs: [0, 60],
                drumTemp: [50, 55],
                heatPower: [40, 45],
                fanSpeed: [30, 35],
                heatTarget: { xs: [0, 120, 600], values: [80, 60, 60] },
            },
        });
        const target = (option.series as { name?: string; data?: number[][]; lineStyle?: { type?: string } }[]).find(
            (series) => series.name === 'Heat target',
        );
        expect(target?.data).toEqual([
            [0, 80],
            [120, 60],
            [600, 60],
        ]);
        expect(target?.lineStyle?.type).toBe('dotted');
    });

    it('adds dual grid and control series when controlData present', () => {
        const option = buildRoastChartOption({
            ...baseParams(),
            controlData: {
                xs: [0, 60],
                drumTemp: [50, 55],
                heatPower: [40, 45],
                fanSpeed: [30, 35],
            },
        });
        const series = option.series as { name?: string }[];
        const yAxis = option.yAxis as unknown[];

        expect(option.grid).toHaveLength(2);
        expect(yAxis).toHaveLength(4);
        expect(series.some((s) => s.name === 'Drum')).toBe(true);
        expect(series.some((s) => s.name === 'Heat')).toBe(true);
        expect(series.some((s) => s.name === 'Fan')).toBe(true);
    });

    it('includes NOW markLine when charged with current time in view', () => {
        const option = buildRoastChartOption({
            ...baseParams(),
            xs: [0, 60, 120],
            btActual: [100, 120, 140],
            etActual: [90, 100, 110],
            rorActual: [10, 12, 8],
            charged: true,
            currentTimeSec: 60,
            eventMarkers: [{ timeSec: 0, event: 'Charge', color: '#0', timeStr: '0:00', temp: '100.0°C' }],
        });
        const series = option.series as { name?: string; markLine?: { data?: unknown[] } }[];
        const bt = series.find((s) => s.name === 'BT Actual');
        expect(bt?.markLine?.data?.length).toBeGreaterThan(0);
    });

    it('shades FC Start–End band on BT series', () => {
        const option = buildRoastChartOption({
            ...baseParams(),
            xs: [0, 500, 600],
            btActual: [100, 196, 200],
            charged: true,
            currentTimeSec: 600,
            eventMarkers: [
                { timeSec: 480, event: 'FC Start', color: '#1b', timeStr: '8:00', temp: '196°C' },
                { timeSec: 540, event: 'FC End', color: '#1c', timeStr: '9:00', temp: '200°C' },
            ],
        });
        const series = option.series as { name?: string; markArea?: { data?: unknown[] } }[];
        const bt = series.find((s) => s.name === 'BT Actual');
        expect(bt?.markArea?.data).toEqual([[{ xAxis: 480 }, { xAxis: 540 }]]);
    });

    it('hides FC band when showFcBand is false', () => {
        const option = buildRoastChartOption({
            ...baseParams(),
            showFcBand: false,
            xs: [0, 500, 600],
            btActual: [100, 196, 200],
            charged: true,
            currentTimeSec: 600,
            eventMarkers: [
                { timeSec: 480, event: 'FC Start', color: '#1b', timeStr: '8:00', temp: '196°C' },
                { timeSec: 540, event: 'FC End', color: '#1c', timeStr: '9:00', temp: '200°C' },
            ],
        });
        const series = option.series as { name?: string; markArea?: unknown }[];
        const bt = series.find((s) => s.name === 'BT Actual');
        expect(bt?.markArea).toBeUndefined();
    });

    it('uses the decided live, reference, RoR, and control widths', () => {
        const option = buildRoastChartOption({
            ...baseParams(),
            xs: [0],
            btActual: [100],
            etActual: [110],
            rorActual: [10],
            rorEtActual: [9],
            showRoRET: true,
            targetXs: [0],
            targetBt: [100],
            controlData: { xs: [0], drumTemp: [50], heatPower: [40], fanSpeed: [30], heatSet: [45] },
        });
        const byName = Object.fromEntries(
            (option.series as { name?: string; lineStyle?: { width?: number; type?: string } }[]).map((series) => [
                series.name,
                series.lineStyle,
            ]),
        );
        expect(byName['BT Actual']?.width).toBe(TEMP_CURVE_WIDTH);
        expect(byName['ET Actual']?.width).toBe(TEMP_CURVE_WIDTH);
        expect(byName.RoR?.width).toBe(TEMP_CURVE_WIDTH);
        expect(byName['ET RoR']?.width).toBe(TEMP_CURVE_WIDTH);
        expect(byName['BT Target']).toMatchObject({ width: TEMP_CURVE_WIDTH, type: 'solid' });
        expect(byName.Drum?.width).toBe(CONTROL_CURVE_WIDTH);
        expect(byName.Heat?.width).toBe(CONTROL_CURVE_WIDTH);
        expect(byName.Fan?.width).toBe(CONTROL_CURVE_WIDTH);
        expect(byName['Heat set']?.width).toBe(CONTROL_CURVE_WIDTH);
    });

    it.each([
        ['Heat', { showControlDrum: false, showControlHeat: true, showControlFan: false }],
        ['Fan', { showControlDrum: false, showControlHeat: false, showControlFan: true }],
    ] as const)('attaches lower event guides once to a %s-only control plot', (ownerName, visibility) => {
        const option = buildRoastChartOption({
            ...baseParams(),
            ...visibility,
            charged: true,
            currentTimeSec: 60,
            eventMarkerStyle: 'line',
            eventMarkers: [{ timeSec: 30, event: 'Yellow', color: '#old', timeStr: '', temp: '100°C' }],
            controlData: { xs: [0, 60], drumTemp: [50, 55], heatPower: [40, 45], fanSpeed: [30, 35] },
        });
        const series = option.series as { name?: string; markLine?: { data: { xAxis?: number }[] } }[];
        expect(series.find((item) => item.name === ownerName)?.markLine?.data).toEqual(
            expect.arrayContaining([expect.objectContaining({ xAxis: 30 })]),
        );
        expect(series.filter((item) => item.markLine).map((item) => item.name)).toEqual(['BT Actual', ownerName]);
    });

    it('keeps tempLine event guides on the temperature plot only', () => {
        const option = buildRoastChartOption({
            ...baseParams(),
            xs: [0, 30, 60],
            btActual: [100, 110, 120],
            eventMarkerStyle: 'tempLine',
            eventMarkers: [{ timeSec: 30, event: 'Yellow', color: '#old', timeStr: '', temp: '110°C' }],
            controlData: { xs: [0, 60], drumTemp: [50, 55], heatPower: [40, 45], fanSpeed: [30, 35] },
        });
        const series = option.series as { name?: string; markLine?: { data: { xAxis?: number }[] } }[];
        expect(series.find((item) => item.name === 'BT Actual')?.markLine?.data).toEqual(
            expect.arrayContaining([expect.objectContaining({ xAxis: 30 })]),
        );
        expect(series.filter((item) => item.markLine).map((item) => item.name)).toEqual(['BT Actual']);
        expect(series.some((item) => item.name === 'Event marker lines')).toBe(false);
    });

    it.each([false, true])('draws major event labels beside BT with a leader (print: %s)', (print) => {
        const option = buildRoastChartOption({
            ...baseParams(),
            xs: [0, 60],
            btActual: [100, 185],
            print,
            eventMarkerStyle: print ? 'line' : 'callout',
            eventMarkers: [{ timeSec: 60, event: 'FC Start', color: '#old', timeStr: '', temp: '185°C' }],
        });
        const labelSeries = (
            option.series as {
                name?: string;
                yAxisIndex?: number;
                data?: unknown[];
                renderItem?: (
                    params: unknown,
                    api: unknown,
                ) => { type: string; children: { type: string; x: number; y: number; style?: { font?: string } }[] };
            }[]
        ).find((series) => series.name === 'Event curve labels');
        expect(labelSeries?.yAxisIndex).toBe(0);
        expect(labelSeries?.data).toEqual([[0]]);
        const result = labelSeries?.renderItem?.(
            { dataIndex: 0, coordSys: { x: 0, y: 0, width: 400, height: 300 } },
            { coord: (value: number[]) => [value[0] * 2, 250 - value[1]], getWidth: () => 440 },
        );
        const text = result?.children.find((child) => child.type === 'text');
        expect(text).toMatchObject({
            type: 'text',
            x: print ? 130 : 136,
            y: print ? 47 : 43,
            style: { font: print ? '400 8px SUIT' : MARKER_LABEL_FONT },
        });
        expect(result?.children.some((child) => child.type === 'line')).toBe(true);
        expect(result?.children.some((child) => child.type === 'circle')).toBe(false);
    });

    it('hides curve annotations when their BT anchor or time leaves the plot', () => {
        const option = buildRoastChartOption({
            ...baseParams(),
            xs: [0, 60],
            btActual: [100, 185],
            eventMarkerStyle: 'callout',
            eventMarkers: [{ timeSec: 60, event: 'FC Start', color: '#old', timeStr: '', temp: '185°C' }],
        });
        const renderItem = (
            option.series as {
                name?: string;
                renderItem?: (params: unknown, api: unknown) => { children?: unknown[] } | undefined;
            }[]
        ).find((series) => series.name === 'Event curve labels')?.renderItem;
        const grid = { dataIndex: 0, coordSys: { x: 40, y: 10, width: 400, height: 300 } };
        expect(renderItem?.(grid, { coord: () => [-20, 80], getWidth: () => 800 })).toBeUndefined();
        const outsideBt = renderItem?.(grid, { coord: () => [120, 400], getWidth: () => 800 });
        expect(outsideBt).toBeUndefined();
    });

    it('clears a label left outside the window on the next merged frame and restores it when zoom resets', () => {
        const full = buildRoastChartOption({
            ...baseParams(),
            xs: [0, 122, 660],
            btActual: [100, 141.7, 197],
            etActual: [110, 150, 200],
            rorActual: [5, 4, 2],
            showET: true,
            showRoR: true,
            showTargetCurve: true,
            targetXs: [0, 660],
            targetBt: [100, 197],
            charged: true,
            currentTimeSec: 660,
            eventMarkerStyle: 'line',
            turningPoints: [{ timeSec: 122, temp: 141.7 }],
        });
        const zoomed = buildRoastChartOption({
            ...baseParams(),
            xs: [600, 660],
            btActual: [196, 197],
            etActual: [200, 201],
            rorActual: [2, 2],
            showET: true,
            showRoR: true,
            showTargetCurve: true,
            targetXs: [600, 660],
            targetBt: [197, 197],
            charged: true,
            currentTimeSec: 660,
            eventMarkerStyle: 'line',
            turningPoints: [{ timeSec: 122, temp: 141.7 }],
            xViewMin: 600,
            xViewMax: 660,
        });
        const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 800, height: 420 });
        chart.setOption(full);
        expect(chart.renderToSVGString()).toContain('TP|02:02');
        chart.setOption(zoomed);
        expect(chart.renderToSVGString()).not.toContain('TP|02:02');
        chart.setOption(full);
        expect(chart.renderToSVGString()).toContain('TP|02:02');
        chart.dispose();
    });

    const fullReference = {
        xs: [0, 60],
        btActual: [100, 140],
        etActual: [110, 150],
        rorActual: [8, 6],
        rorEtActual: [4, 3],
        showRoRET: true,
        targetXs: [0, 30, 60],
        targetBt: [100, 120, 140],
        targetEt: [110, null, 150],
        targetRor: [8, 6, null],
        targetEtRor: [4, 3, null],
        controlData: {
            xs: [0, 60],
            drumTemp: [40, 45],
            heatPower: [50, 55],
            fanSpeed: [20, 25],
            heatSet: [50, 55],
            heatTarget: { xs: [0, 60], values: [70, 70] },
            reference: {
                xs: [0, 30, 60],
                drum: [40, null, 42],
                heater: [60, 60, null],
                fan: [0, null, 12],
            },
        },
    };

    type NamedSeries = {
        name?: string;
        connectNulls?: boolean;
        xAxisIndex?: number;
        yAxisIndex?: number;
        z?: number;
        data?: unknown;
        lineStyle?: { color?: string; width?: number; type?: string; opacity?: number };
    };
    const seriesByName = (params: ChartOptionParams) => {
        const byName: Record<string, NamedSeries> = {};
        for (const series of buildRoastChartOption(params).series as NamedSeries[]) {
            if (series.name) byName[series.name] = series;
        }
        return byName;
    };

    it('draws stored reference channels as the parent curve at reference opacity without filling gaps', () => {
        const byName = seriesByName({ ...baseParams(), ...fullReference });
        expect(byName['ET Target']).toMatchObject({
            connectNulls: false,
            yAxisIndex: 0,
            z: 1,
            data: [
                [0, 110],
                [30, null],
                [60, 150],
            ],
            lineStyle: {
                color: mockColors.etActual,
                width: TEMP_CURVE_WIDTH,
                type: 'solid',
                opacity: REFERENCE_CURVE_OPACITY,
            },
        });
        expect(byName['RoR Target']).toMatchObject({
            yAxisIndex: 1,
            connectNulls: false,
            data: [
                [0, 8],
                [30, 6],
                [60, null],
            ],
            lineStyle: {
                color: mockColors.rorActual,
                width: TEMP_CURVE_WIDTH,
                type: 'solid',
                opacity: REFERENCE_CURVE_OPACITY,
            },
        });
        expect(byName['BT Target']).toMatchObject({
            lineStyle: {
                color: mockColors.btActual,
                width: TEMP_CURVE_WIDTH,
                type: 'solid',
                opacity: REFERENCE_CURVE_OPACITY,
            },
        });
        expect(byName['Drum Target']).toMatchObject({
            xAxisIndex: 1,
            yAxisIndex: 2,
            data: [
                [0, 40],
                [30, null],
                [60, 42],
            ],
            lineStyle: { color: mockColors.controlDrum, type: 'solid', opacity: REFERENCE_CURVE_OPACITY },
        });
        expect(byName['Heater Target']).toMatchObject({
            yAxisIndex: 3,
            data: [
                [0, 60],
                [30, 60],
                [60, null],
            ],
            lineStyle: {
                color: mockColors.controlHeat,
                width: CONTROL_CURVE_WIDTH,
                type: 'solid',
                opacity: REFERENCE_CURVE_OPACITY,
            },
        });
        expect(byName['Fan Target']).toMatchObject({
            data: [
                [0, 0],
                [30, null],
                [60, 12],
            ],
            lineStyle: { color: mockColors.controlFan, opacity: REFERENCE_CURVE_OPACITY },
        });
        expect(byName['Heat target']).toMatchObject({
            data: [
                [0, 70],
                [60, 70],
            ],
            lineStyle: { type: 'dotted', color: mockColors.controlHeat },
        });
        expect(byName['Heat set']?.lineStyle).toMatchObject({ type: 'dashed', color: mockColors.controlHeat });
        expect(byName['ET RoR Target']).toMatchObject({
            yAxisIndex: 1,
            connectNulls: false,
            data: [
                [0, 4],
                [30, 3],
                [60, null],
            ],
            lineStyle: {
                color: mockColors.etRorActual,
                width: TEMP_CURVE_WIDTH,
                type: 'solid',
                opacity: REFERENCE_CURVE_OPACITY,
            },
        });
        const names = Object.keys(byName);
        expect(names.indexOf('Heater Target')).toBeLessThan(names.indexOf('Heat target'));
        expect(names.indexOf('Heat target')).toBeLessThan(names.indexOf('Heat set'));
        expect(names.indexOf('Heat set')).toBeLessThan(names.indexOf('Heat'));

        const chart = echarts.init(null, null, { renderer: 'svg', ssr: true, width: 800, height: 480 });
        chart.setOption(
            buildRoastChartOption({
                ...baseParams(),
                ...fullReference,
                colors: { ...mockColors, btActual: '#123456' },
            }),
        );
        const svg = chart.renderToSVGString();
        chart.dispose();
        expect(svg).toContain('#123456');
        expect(svg).toContain('stroke-opacity="0.2"');
        expect(svg).toContain('stroke-dasharray');
    });

    it('applies user curve styles per channel without changing data, gaps, or the heat step roles', () => {
        const curveStyles = {
            ...DEFAULT_CURVE_STYLES,
            bt: { ...DEFAULT_CURVE_STYLES.bt, color: '#ff0000' },
            ror: { ...DEFAULT_CURVE_STYLES.ror, lineType: 'dashed' as const, backgroundWidth: 3 },
            heat: { ...DEFAULT_CURVE_STYLES.heat, color: '#112233', width: 2.5, lineType: 'dotted' as const },
        };
        const plain = seriesByName({ ...baseParams(), ...fullReference });
        const styled = seriesByName({ ...baseParams(), ...fullReference, curveStyles });

        expect(styled['BT Actual']?.lineStyle).toEqual({ color: '#ff0000', width: TEMP_CURVE_WIDTH, type: 'solid' });
        expect(styled['BT Target']?.lineStyle).toEqual({
            color: '#ff0000',
            width: TEMP_CURVE_WIDTH,
            type: 'solid',
            opacity: REFERENCE_CURVE_OPACITY,
        });
        const gray = seriesByName({ ...baseParams(), ...fullReference, curveStyles, targetCurveTone: 'gray' });
        expect(gray['BT Actual']?.lineStyle).toEqual({ color: '#ff0000', width: TEMP_CURVE_WIDTH, type: 'solid' });
        expect(gray['BT Target']?.lineStyle).toEqual({
            color: mockColors.reference,
            width: TEMP_CURVE_WIDTH,
            type: 'solid',
            opacity: REFERENCE_CURVE_OPACITY,
        });
        expect(gray['Heater Target']?.lineStyle).toMatchObject({
            color: mockColors.reference,
            opacity: REFERENCE_CURVE_OPACITY,
        });
        expect(styled['RoR Target']?.lineStyle).toEqual({
            color: mockColors.rorActual,
            width: TEMP_CURVE_WIDTH,
            type: 'dashed',
            opacity: REFERENCE_CURVE_OPACITY,
        });
        expect(styled.RoR?.lineStyle).toEqual({
            color: mockColors.rorActual,
            width: TEMP_CURVE_WIDTH,
            type: 'dashed',
        });
        expect(styled['ET Actual']?.lineStyle).toEqual(plain['ET Actual']?.lineStyle);
        expect(styled.Heat?.lineStyle).toEqual({ color: '#112233', width: 2.5, type: 'dotted' });
        expect(styled['Heat set']).toMatchObject({ step: 'end', lineStyle: { color: '#112233', type: 'dashed' } });
        expect(styled['Heat target']).toMatchObject({ step: 'end', lineStyle: { color: '#112233', type: 'dotted' } });
        const lineNames = Object.keys(plain).filter((name) => (plain[name] as { type?: string }).type === 'line');
        expect(lineNames).toContain('RoR Target');
        for (const name of lineNames) {
            const {
                lineStyle: _a,
                color: _c,
                markPoint: _e,
                ...rest
            } = plain[name] as NamedSeries & {
                color?: string;
                markPoint?: unknown;
            };
            const {
                lineStyle: _b,
                color: _d,
                markPoint: _f,
                ...styledRest
            } = styled[name] as NamedSeries & {
                color?: string;
                markPoint?: unknown;
            };
            expect(styledRest).toEqual(rest);
        }
    });

    it('draws no hover dot on axis highlight', () => {
        const curveStyles = {
            ...DEFAULT_CURVE_STYLES,
            bt: { ...DEFAULT_CURVE_STYLES.bt, color: '#ff0000' },
        };
        const byName = seriesByName({ ...baseParams(), ...fullReference, curveStyles });
        for (const name of ['BT Actual', 'BT Target', 'ET Actual', 'RoR', 'Heat', 'Heat set', 'Drum Target']) {
            expect(byName[name]).toMatchObject({
                showSymbol: false,
                symbol: 'none',
                symbolSize: 0,
                emphasis: { disabled: true, scale: false },
            });
            expect(byName[name]).not.toHaveProperty('itemStyle');
        }
        const changeDot = (
            byName.Heat as {
                markPoint?: { data: { symbolSize: number; itemStyle: { color: string } }[] };
            }
        ).markPoint?.data[0];
        expect(changeDot).toMatchObject({ symbol: 'circle', symbolSize: 4, itemStyle: { color: 'transparent' } });

        const option = buildRoastChartOption({
            ...baseParams(),
            ...fullReference,
            curveStyles,
            xs: [0, 30, 60],
            btActual: [100, 140, 180],
            etActual: [110, 150, 190],
            rorActual: [8, 6, 4],
        });
        const chart = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width: 800, height: 480 });
        chart.setOption(option);
        const series = option.series as { name?: string }[];
        for (const name of ['BT Actual', 'BT Target', 'ET Actual', 'RoR', 'Heat']) {
            chart.dispatchAction({
                type: 'highlight',
                seriesIndex: series.findIndex((item) => item.name === name),
                dataIndex: 1,
            });
        }
        const hovered = chart.renderToSVGString();
        chart.dispose();
        expect(hovered).toContain('stroke="#ff0000"');
        expect(hovered).not.toContain('fill="#ff0000"');
        expect(hovered).not.toContain('fill-opacity="0.3"');
    });

    it('labels only acknowledged app writes and the current measurement, including zero and decimals', () => {
        const byName = seriesByName({
            ...baseParams(),
            fontScale: 1.5,
            controlData: {
                xs: [0, 30, 60, 90],
                drumTemp: [40, 41, 42, 43],
                heatPower: [39, 39.2, 32, 31.9],
                fanSpeed: [70, 69.4, 70.6, 70],
                heatSet: [39, 39, 32, 32],
                changes: [{ timeSec: 42.5, values: { heater: 0, fan: 1.2, drum: 55 } }],
                reference: { xs: [0, 90], drum: [40, 45], heater: [70, 60], fan: [39, 13] },
            },
        });
        const marks = (name: string) =>
            (
                byName[name] as {
                    markPoint?: { data: { coord: number[]; label: { formatter: string; fontSize: number } }[] };
                }
            ).markPoint?.data ?? [];
        expect(marks('Heat').map((mark) => [mark.coord, mark.label.formatter])).toEqual([
            [[42.5, 0], '0'],
            [[90, 31.9], '31.9'],
        ]);
        expect(marks('Fan').map((mark) => mark.label.formatter)).toEqual(['1.2', '70']);
        expect(marks('Drum').map((mark) => mark.label.formatter)).toEqual(['55', '43']);
        expect(marks('Heat')[0].label.fontSize).toBe(18);
        for (const name of ['Drum Target', 'Heater Target', 'Fan Target']) expect(marks(name)).toEqual([]);
        expect(byName['Heat set']).not.toHaveProperty('markPoint');
    });

    it.each([1, 1.5, 2])('keeps current control values above their own lines at scale %s', (fontScale) => {
        const byName = seriesByName({
            ...baseParams(),
            fontScale,
            controlData: {
                xs: [0, 60],
                drumTemp: [28, 38],
                heatPower: [38, 28],
                fanSpeed: [100, 100],
            },
        });
        for (const name of ['Drum', 'Heat', 'Fan']) {
            const marks = (
                byName[name] as {
                    markPoint: { data: { label: { position: string; distance: number; align: string } }[] };
                }
            ).markPoint.data;
            const tail = marks[marks.length - 1];
            expect(tail?.label.position).toBe('top');
            expect(tail?.label.distance).toBe(2);
            expect(tail?.label.align).toBe('right');
        }
    });

    it.each([1, 1.5, 2])(
        'renders legible tail labels above the control lines, including the upper boundary (%s)',
        (fontScale) => {
            const chart = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width: 1000, height: 600 });
            chart.setOption(
                buildRoastChartOption({
                    ...baseParams(),
                    fontScale,
                    currentTimeSec: 60,
                    controlData: { xs: [0, 60], drumTemp: [28, 28], heatPower: [38, 38], fanSpeed: [100, 100] },
                }) as echarts.EChartsOption,
            );
            const display = chart.getZr().storage.getDisplayList();
            for (const [name, value, axis, color] of [
                ['Drum', 28, 2, mockColors.controlDrum],
                ['Heat', 38, 3, mockColors.controlHeat],
                ['Fan', 100, 3, mockColors.controlFan],
            ] as const) {
                const label = display.find((item) => {
                    const style = item.style as { text?: string; fill?: string };
                    return style.text === String(value) && style.fill === color;
                });
                expect(label, name).toBeDefined();
                if (!label) continue;
                const box = label.getBoundingRect().clone();
                if (label.transform) box.applyTransform(label.transform);
                const point = chart.convertToPixel({ xAxisIndex: 1, yAxisIndex: axis }, [60, value]);
                expect(box.y + box.height).toBeLessThan(point[1] - 1);
                expect(box.y).toBeGreaterThan(0);
                expect(box.x + box.width).toBeLessThanOrEqual(chart.getWidth());
            }
            chart.dispose();
        },
    );

    it('omits the end control value when tail labels are hidden', () => {
        const byName = seriesByName({
            ...baseParams(),
            showControlTailLabels: false,
            controlData: {
                xs: [0, 60],
                drumTemp: [20, 20],
                heatPower: [60, 60],
                fanSpeed: [50, 50],
                changes: [{ timeSec: 10, values: { heater: 60, fan: 50, drum: 20 } }],
            },
        });
        const times = (name: string) =>
            (byName[name] as { markPoint?: { data: { coord: number[] }[] } }).markPoint?.data.map(
                (mark) => mark.coord[0],
            );
        expect(times('Heat')).toEqual([10]);
        expect(times('Fan')).toEqual([10]);
        expect(times('Drum')).toEqual([10]);
    });

    it('holds a change label until 5s after the write', () => {
        const heatMarks = (tailSec: number) => {
            const byName = seriesByName({
                ...baseParams(),
                controlData: {
                    xs: [0, tailSec],
                    drumTemp: [40, 40],
                    heatPower: [70, 70],
                    fanSpeed: [30, 30],
                    changes: [{ timeSec: 60, values: { heater: 70 } }],
                },
            });
            return (
                byName.Heat as { markPoint?: { data: { coord: number[]; label: { formatter: string } }[] } }
            ).markPoint?.data.map((mark) => mark.coord[0]);
        };
        expect(heatMarks(64.9)).toEqual([64.9]);
        expect(heatMarks(65)).toEqual([60, 65]);
    });

    it('does not label a heater write that repeats the previous setpoint', () => {
        const byName = seriesByName({
            ...baseParams(),
            controlData: {
                xs: [0, 30, 60],
                drumTemp: [40, 41, 42],
                heatPower: [15, 15, 15],
                fanSpeed: [30, 30, 30],
                changes: [
                    { timeSec: 4, values: { heater: 15 } },
                    { timeSec: 8, values: { heater: 15 } },
                    { timeSec: 20, values: { heater: 20 } },
                    { timeSec: 30, values: { heater: 15 } },
                ],
            },
        });
        const marks = (byName.Heat as { markPoint?: { data: { coord: number[]; label: { formatter: string } }[] } })
            .markPoint?.data;
        expect(marks?.map((mark) => [mark.coord[0], mark.label.formatter])).toEqual([
            [4, '15'],
            [20, '20'],
            [30, '15'],
            [60, '15'],
        ]);
    });

    it('never turns PLC noise into change labels without app writes', () => {
        const byName = seriesByName({
            ...baseParams(),
            controlData: {
                xs: [0, 1, 2, 3],
                drumTemp: [55.49, 55.51, 55.49, 55.51],
                heatPower: [80, 60, 70, 60],
                fanSpeed: [30, 31, 30, null],
            },
        });
        expect((byName.Drum as { markPoint: { data: unknown[] } }).markPoint.data).toHaveLength(1);
        expect((byName.Heat as { markPoint: { data: unknown[] } }).markPoint.data).toHaveLength(1);
        expect((byName.Fan as { markPoint: { data: unknown[] } }).markPoint.data).toHaveLength(0);
    });

    it('omits reference channels that were not stored', () => {
        const names = Object.keys(
            seriesByName({
                ...baseParams(),
                targetXs: [0, 60],
                targetBt: [100, 140],
                targetEt: [null, null],
                targetRor: [null, null],
                controlData: {
                    xs: [0, 60],
                    drumTemp: [40, 45],
                    heatPower: [50, 55],
                    fanSpeed: [20, 25],
                    heatTarget: { xs: [0, 60], values: [70, 70] },
                    reference: {
                        xs: [0, 60],
                        drum: [null, null],
                        heater: [null, null],
                        fan: [null, null],
                    },
                },
            }),
        );
        expect(names).toContain('BT Target');
        expect(names).toContain('Heat target');
        for (const name of ['ET Target', 'RoR Target', 'Drum Target', 'Heater Target', 'Fan Target', 'ET RoR Target']) {
            expect(names).not.toContain(name);
        }
    });

    it('hides reference curves from the profile channel toggles, not the live series toggles', () => {
        const hidden = Object.keys(seriesByName({ ...baseParams(), ...fullReference, showTargetCurve: false }));
        for (const name of [
            'BT Target',
            'ET Target',
            'RoR Target',
            'ET RoR Target',
            'Drum Target',
            'Heater Target',
            'Fan Target',
        ]) {
            expect(hidden).not.toContain(name);
        }
        expect(hidden).toContain('Heat target');
        expect(hidden).toContain('Heat set');
        expect(hidden).toContain('ET RoR');

        const etOff = Object.keys(seriesByName({ ...baseParams(), ...fullReference, showET: false }));
        expect(etOff).toContain('ET Target');
        expect(etOff).not.toContain('ET Actual');

        const profileEtOff = Object.keys(seriesByName({ ...baseParams(), ...fullReference, showProfileEt: false }));
        expect(profileEtOff).not.toContain('ET Target');
        expect(profileEtOff).toContain('ET Actual');
        expect(profileEtOff).toContain('BT Target');

        const rorOff = Object.keys(seriesByName({ ...baseParams(), ...fullReference, showRoR: false }));
        expect(rorOff).toContain('RoR Target');
        expect(rorOff).not.toContain('RoR');
        expect(rorOff).toContain('ET RoR');

        const profileRorOff = Object.keys(seriesByName({ ...baseParams(), ...fullReference, showProfileRor: false }));
        expect(profileRorOff).not.toContain('RoR Target');
        expect(profileRorOff).toContain('RoR');
        expect(profileRorOff).toContain('ET RoR Target');

        const profileEtRorOff = Object.keys(
            seriesByName({ ...baseParams(), ...fullReference, showProfileEtRor: false }),
        );
        expect(profileEtRorOff).not.toContain('ET RoR Target');
        expect(profileEtRorOff).toContain('ET RoR');
        expect(profileEtRorOff).toContain('RoR Target');

        const heatOff = Object.keys(seriesByName({ ...baseParams(), ...fullReference, showControlHeat: false }));
        expect(heatOff).toContain('Heater Target');
        expect(heatOff).not.toContain('Heat');
        expect(heatOff).not.toContain('Heat set');
        expect(heatOff).not.toContain('Heat target');

        const profileHeatOff = Object.keys(seriesByName({ ...baseParams(), ...fullReference, showProfileHeat: false }));
        expect(profileHeatOff).not.toContain('Heater Target');
        expect(profileHeatOff).toContain('Heat');
        expect(profileHeatOff).toContain('Fan Target');

        const fanOff = Object.keys(seriesByName({ ...baseParams(), ...fullReference, showProfileFan: false }));
        expect(fanOff).not.toContain('Fan Target');
        expect(fanOff).toContain('Fan');

        const drumOff = Object.keys(seriesByName({ ...baseParams(), ...fullReference, showProfileDrum: false }));
        expect(drumOff).not.toContain('Drum Target');
        expect(drumOff).toContain('Drum');

        const profileBtOff = Object.keys(seriesByName({ ...baseParams(), ...fullReference, showProfileBt: false }));
        expect(profileBtOff).not.toContain('BT Target');
        expect(profileBtOff).toContain('BT Actual');
    });
});

it.each([false, true])(
    'keeps raw Pa/Hz feedback visible outside percent chart bounds (merged: %s)',
    (mergeControlChart) => {
        const option = buildRoastChartOption({
            ...baseParams(),
            mergeControlChart,
            controlData: {
                xs: [0],
                heatPower: [42.25],
                fanSpeed: [1234.56],
                drumTemp: [31.25],
                readUnits: [{ heater: '%', fan: 'Pa', drum: 'Hz' }],
            },
        });
        const axes = option.yAxis as { min: number; max: number }[];
        expect(axes[2].max).toBeGreaterThanOrEqual(1234.56);
        expect(axes[3].max).toBeGreaterThanOrEqual(1234.56);
        expect(option.series).toEqual(
            expect.arrayContaining([expect.objectContaining({ name: 'Fan', data: [[0, 1234.56]] })]),
        );
    },
);

describe('merged control chart', () => {
    it.each([
        [0, 100],
        [-20, 80],
        [20, 80],
    ])(
        'fits control range %s–%s in the bottom quarter without changing temperature or RoR axes',
        (controlYMin, controlYMax) => {
            const params = {
                ...baseParams(),
                controlYMin,
                controlYMax,
                controlData: { xs: [0], drumTemp: [controlYMin], heatPower: [controlYMax], fanSpeed: [50] },
            };
            const merged = buildRoastChartOption({ ...params, mergeControlChart: true });
            expect(merged.yAxis).toMatchObject([
                { min: 50, max: 250 },
                { min: -5, max: 20 },
                { min: controlYMin },
                { min: controlYMin },
            ]);
            const chart = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width: 1000, height: 600 });
            try {
                chart.setOption(merged);
                const bottom = chart.convertToPixel({ yAxisIndex: 0 }, 50);
                const height = bottom - chart.convertToPixel({ yAxisIndex: 0 }, 250);
                for (const yAxisIndex of [2, 3]) {
                    expect(chart.convertToPixel({ yAxisIndex }, controlYMin)).toBeCloseTo(bottom);
                    expect(chart.convertToPixel({ yAxisIndex }, controlYMax)).toBeCloseTo(bottom - height * 0.25);
                }
            } finally {
                chart.dispose();
            }
        },
    );

    it.each(['C', 'F'] as const)(
        'renders all control curves on a shared time axis with independent values (%s)',
        (temperatureUnit) => {
            const params: ChartOptionParams = {
                ...baseParams(),
                temperatureUnit,
                mergeControlChart: true,
                charged: true,
                currentTimeSec: 60,
                xs: [0, 60],
                btActual: [180, 190],
                controlYMin: 0,
                controlYMax: 100,
                bbpRange: { start: 0, end: 30 },
                controlData: {
                    xs: [0, 60],
                    drumTemp: [40, 50],
                    heatPower: [60, 70],
                    fanSpeed: [20, 30],
                    heatSet: [60, 70],
                    heatTarget: { xs: [0, 60], values: [65, 75] },
                    reference: { xs: [0, 60], drum: [40, 50], heater: [60, 70], fan: [20, 30] },
                },
            };
            const option = buildRoastChartOption(params);
            expect(option.grid).toHaveLength(1);
            expect(option.xAxis).toMatchObject([{ gridIndex: 0, axisLine: { onZero: false } }]);
            expect(option.yAxis).toMatchObject([
                { gridIndex: 0 },
                { gridIndex: 0 },
                { gridIndex: 0, min: 0, max: 400, splitLine: { show: false } },
                { gridIndex: 0, min: 0, max: 400, splitLine: { show: false } },
            ]);
            expect(option.series).toEqual(
                expect.arrayContaining(
                    [
                        'Drum',
                        'Heat',
                        'Fan',
                        'Heat set',
                        'Heat target',
                        'Drum Target',
                        'Heater Target',
                        'Fan Target',
                    ].map((name) => expect.objectContaining({ name, xAxisIndex: 0 })),
                ),
            );
            expect(option.series).not.toEqual(
                expect.arrayContaining([expect.objectContaining({ id: 'bbp-control-background' })]),
            );
            expect(option.series).not.toEqual(
                expect.arrayContaining([expect.objectContaining({ name: 'Drum', markLine: expect.anything() })]),
            );
            const chart = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width: 1000, height: 600 });
            try {
                chart.setOption(option);
                expect(chart.renderToSVGString()).toContain('<path');
                expect(chart.convertToPixel({ yAxisIndex: 2 }, 50)).toBeCloseTo(
                    chart.convertToPixel({ yAxisIndex: 3 }, 50),
                );
            } finally {
                chart.dispose();
            }
        },
    );

    it('keeps a single temperature grid when all controls are hidden', () => {
        const option = buildRoastChartOption({
            ...baseParams(),
            mergeControlChart: true,
            showControlDrum: false,
            showControlHeat: false,
            showControlFan: false,
            controlData: { xs: [], drumTemp: [], heatPower: [], fanSpeed: [] },
        });
        expect(option.grid).toHaveLength(1);
        expect(option.yAxis).toHaveLength(2);
    });
});

it('preserves PDF sensor and control channels regardless of screen visibility without changing samples', () => {
    const params: ChartOptionParams = {
        ...baseParams(),
        xs: [0, 60],
        btActual: [190, 95],
        etActual: [200, 210],
        rorActual: [-2, 5],
        rorEtActual: [3, null],
        showET: false,
        showRoR: false,
        showRoRET: false,
        showControlHeat: false,
        showControlDrum: false,
        showControlFan: true,
        controlData: { xs: [0, 60], heatPower: [10, 20], fanSpeed: [30, 40], drumTemp: [50, 60] },
    };
    const snapshot = structuredClone(params);
    const print = buildRoastChartOption({ ...params, print: true });
    const series = Array.isArray(print.series) ? print.series : [];
    expect(series.map((s) => s.name)).toEqual([
        'BT Actual',
        'ET Actual',
        'RoR',
        'ET RoR',
        'Heat',
        'Fan',
        'Drum',
        'Event curve labels',
    ]);
    expect(params).toEqual(snapshot);
});

describe('withoutReferenceSeries', () => {
    const referenceParams = (bt: number[]): ChartOptionParams => ({
        ...baseParams(),
        charged: true,
        xs: bt.map((_, i) => i),
        btActual: bt,
        etActual: bt.map((v) => v + 20),
        rorActual: bt.map(() => 8),
        rorEtActual: bt.map(() => 2),
        targetXs: [0, 1, 2, 3],
        targetBt: [100, 110, 120, 130],
        targetEt: [200, 205, 210, 215],
        controlData: {
            xs: bt.map((_, i) => i),
            drumTemp: bt.map(() => 50),
            heatPower: bt.map(() => 60),
            fanSpeed: bt.map(() => 30),
            reference: { xs: [0, 1, 2, 3], drum: [40, 40, 40, 40], heater: [70, 70, 70, 70], fan: [20, 20, 20, 20] },
        },
    });
    const seriesData = (chart: echarts.ECharts) =>
        Object.fromEntries(
            (chart.getOption().series as { id?: string; name?: string; data: unknown[] }[]).map((s) => [
                s.id ?? s.name,
                s.data,
            ]),
        );

    it('drops only the stored reference curves', () => {
        const option = buildRoastChartOption(referenceParams([100, 101]));
        const ids = (option.series as { id?: string }[]).map((s) => s.id).filter((id) => id?.startsWith('ref-'));
        expect(ids.length).toBeGreaterThan(0);
        const live = withoutReferenceSeries(option).series as { id?: string }[];
        expect(live.some((s) => s.id?.startsWith('ref-'))).toBe(false);
        expect(live).toHaveLength((option.series as unknown[]).length - ids.length);
    });

    it('changes the series keys when a live series appears, so that update sends every series', () => {
        const before = referenceParams([100, 101]);
        const next = referenceParams([100, 101, 102]);
        expect(chartSeriesKeys(buildRoastChartOption(next))).toBe(chartSeriesKeys(buildRoastChartOption(before)));
        if (next.controlData) next.controlData.heatTarget = { xs: [0, 1, 2], values: [55, 55, 55] };
        expect(chartSeriesKeys(buildRoastChartOption(next))).not.toBe(chartSeriesKeys(buildRoastChartOption(before)));
    });

    it('keeps reference curves when a full merge adds a live series', () => {
        const chart = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width: 800, height: 500 });
        try {
            chart.setOption(buildRoastChartOption(referenceParams([100, 101])), { notMerge: true });
            const before = seriesData(chart);
            const next = referenceParams([100, 101, 102]);
            if (next.controlData) next.controlData.heatTarget = { xs: [0, 1, 2], values: [55, 55, 55] };
            chart.setOption(buildRoastChartOption(next));
            const after = seriesData(chart);
            for (const key of Object.keys(before).filter((k) => k.startsWith('ref-'))) {
                expect(after[key]).toEqual(before[key]);
            }
            expect(after['Heat target']).toHaveLength(3);
        } finally {
            chart.dispose();
        }
    });

    it('keeps reference curves loaded while a merge updates the live curves', () => {
        const chart = echarts.init(null, undefined, { renderer: 'svg', ssr: true, width: 800, height: 500 });
        try {
            chart.setOption(buildRoastChartOption(referenceParams([100, 101])), { notMerge: true });
            const before = seriesData(chart);
            chart.setOption(withoutReferenceSeries(buildRoastChartOption(referenceParams([100, 101, 102]))));
            const after = seriesData(chart);
            expect(Object.keys(after).sort()).toEqual(Object.keys(before).sort());
            for (const key of Object.keys(before).filter((k) => k.startsWith('ref-'))) {
                expect(after[key]).toEqual(before[key]);
            }
            expect(after['BT Actual']).toHaveLength((before['BT Actual'] as unknown[]).length + 1);
            expect(after.Heat).toHaveLength((before.Heat as unknown[]).length + 1);
        } finally {
            chart.dispose();
        }
    });
});
