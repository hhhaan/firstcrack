import {
    EVENT_MARK_LINE_WIDTH,
    isControlEvent,
    MARKER_LABEL_CANVAS_GUTTER_PX,
    MARKER_LABEL_CHAR_WIDTH_PX,
    MARKER_LABEL_DISTANCE_PX,
    MARKER_LABEL_FONT_SIZE,
    MARKER_LABEL_GAP_PX,
    MARKER_LABEL_LEADER_X_PX,
    MARKER_LABEL_LEADER_Y_PX,
    MARKER_LABEL_MAX_WIDTH_PX,
    MARKER_LABEL_MIN_WIDTH_PX,
    MARKER_LABEL_STACK_PX,
    MARKER_LABEL_X_OFFSET_PX,
    REFERENCE_EVENT_OPACITY,
    scaleChartPx,
} from '@features/active-roast/lib/chart-config';
import { controlChangeLabel, formatRoastNote } from '@features/active-roast/lib/roast-note';
import { formatTemp, toDisplayTemp } from '@features/active-roast/lib/temperature';
import { roastEventLabel } from '@shared/i18n/roast-event-label';
import { maxOf } from '@shared/lib/extent';
import type { EventMarkerStyle, TemperatureUnit } from '../../model/settings';
import { TP_MARKER_ID } from '../constants';
import type { TurningPoint } from '../turningPoints';
import { buildTargetDeltaMarkPoint } from './target-delta-label';
import type { ResolvedChartColors, RoastEventMarker } from './types';

/**
 * Live samples are ~0.5–1s apart. Farther than this is not this event's BT
 * (a zoomed slice's nearest point can be minutes away).
 * ponytail: fixed gap, not median dt — widen the constant if polls get sparser than 5s.
 */
export const NEAREST_BT_MAX_SEC = 5;

type BtLookup = {
    /** 시간축에서 가장 가까운 BT 표시값. 허용 거리 밖이면 null. */
    near: (timeSec: number) => number | null;
    empty: boolean;
};

/** Reads the curve once. Each lookup after that is a binary search, so thousands of marks stay cheap. */
export const btLookup = (xs: number[], btActual: (number | null)[]): BtLookup => {
    const samples: { x: number; bt: number }[] = [];
    let sorted = true;
    for (let i = 0; i < xs.length; i++) {
        const x = xs[i];
        const bt = btActual[i];
        if (!Number.isFinite(x) || bt == null || !Number.isFinite(bt)) continue;
        if (samples.length > 0 && x < samples[samples.length - 1].x) sorted = false;
        samples.push({ x, bt });
    }
    if (!sorted) samples.sort((a, b) => a.x - b.x);
    /** First sample at or after a time. */
    const firstFrom = (timeSec: number) => {
        let lo = 0;
        let hi = samples.length;
        while (lo < hi) {
            const mid = (lo + hi) >> 1;
            if (samples[mid].x < timeSec) lo = mid + 1;
            else hi = mid;
        }
        return lo;
    };
    return {
        empty: samples.length === 0,
        near: (timeSec) => {
            if (!Number.isFinite(timeSec)) return null;
            const from = firstFrom(timeSec);
            const after = samples[from];
            // The first of several samples at one time wins, and the earlier side wins a tie.
            const before = from > 0 ? samples[firstFrom(samples[from - 1].x)] : undefined;
            const best = before && (!after || timeSec - before.x <= after.x - timeSec) ? before : after;
            return best && Math.abs(best.x - timeSec) <= NEAREST_BT_MAX_SEC ? best.bt : null;
        },
    };
};

export const nearestBtAt = (xs: number[], btActual: (number | null)[], timeSec: number): number | null =>
    btLookup(xs, btActual).near(timeSec);

/** In-window marker with a nearby BT sample, or an in-window marker on an empty curve. */
export const isCurveMarkerVisible = (
    timeSec: number,
    xMin: number,
    xMax: number,
    xs: number[],
    btActual: (number | null)[],
    bt = btLookup(xs, btActual),
): boolean => {
    if (!Number.isFinite(timeSec) || timeSec < xMin || timeSec > xMax) return false;
    return bt.empty || bt.near(timeSec) != null;
};

/**
 * Dot anchor. Nearby BT wins so the point sits on the curve; stored temp is the fallback.
 * The axis max is not a temperature reading.
 */
export const markerCurveY = (
    nearest: number | null,
    tempC: number | null | undefined,
    temperatureUnit: TemperatureUnit,
): number | null => {
    if (nearest != null) return nearest;
    if (typeof tempC === 'number' && Number.isFinite(tempC)) return toDisplayTemp(tempC, temperatureUnit);
    return null;
};

/** Pixels a note label sits below the top of the temperature axis. */
export const NOTE_LABEL_TOP_INSET_PX = 8;

export const noteLabelTopInsetPx = (atTop: boolean, scale = 1) =>
    atTop ? scaleChartPx(NOTE_LABEL_TOP_INSET_PX, scale) : 0;

/** Notes stay on the time axis ahead of the live curve. Other events need a nearby BT sample. */
export const isEventMarkerVisible = (
    event: string,
    timeSec: number,
    xMin: number,
    xMax: number,
    xs: number[],
    btActual: (number | null)[],
    bt = btLookup(xs, btActual),
): boolean => {
    if (!Number.isFinite(timeSec) || timeSec < xMin || timeSec > xMax) return false;
    if (event === 'Note' || event === 'Fan' || event === 'Drum') return true;
    return isCurveMarkerVisible(timeSec, xMin, xMax, xs, btActual, bt);
};

const formatMarkerTime = (timeSec: number) => {
    const sign = timeSec < 0 ? '-' : '';
    const sec = Math.floor(Math.abs(timeSec));
    return `${sign}${String(Math.floor(sec / 60)).padStart(2, '0')}:${String(sec % 60).padStart(2, '0')}`;
};

const hasMarkerTemp = (temp: string) => {
    const value = temp.trim();
    return value !== '' && value !== '—' && value !== '-' && value !== '–';
};

export const eventLabelText = (event: string, timeSec: number, temp: string, note?: string) => {
    if (event === 'Fan' || event === 'Drum') {
        const value = Number(note);
        const body = Number.isFinite(value)
            ? controlChangeLabel(event === 'Fan' ? 'fan' : 'drum', value)
            : note?.trim() || event;
        return `${body}|${formatMarkerTime(timeSec)}`;
    }
    let name: string;
    if (event === 'Note') {
        name = note?.trim() || event;
    } else if (event === 'Heater' && note) {
        name = note;
    } else {
        name = roastEventLabel(event);
    }
    // Charge is always t=0, so the time carries no information.
    if (event === 'Charge') return hasMarkerTemp(temp) ? `${name}|${temp}` : name;
    const time = formatMarkerTime(timeSec);
    if (event === 'Note' && name.includes('\n')) {
        return `${hasMarkerTemp(temp) ? `${time} | ${temp}` : time}\n${name}`;
    }
    return hasMarkerTemp(temp) ? `${name}|${time}|${temp}` : `${name}|${time}`;
};

export const markerLabelDy = (below: boolean, rank = 0, scale = 1) => {
    const distance = scaleChartPx(MARKER_LABEL_DISTANCE_PX, scale);
    const stack = scaleChartPx(MARKER_LABEL_STACK_PX, scale);
    return (below ? distance : -distance) - stack * rank;
};

/** ASCII is 6px; Hangul and other non-ASCII are one em so the hit box matches the canvas glyph. */
const markerLabelAdvance = (text: string) => {
    let px = 0;
    for (const ch of text) {
        px += (ch.codePointAt(0) ?? 0) > 0xff ? MARKER_LABEL_FONT_SIZE : MARKER_LABEL_CHAR_WIDTH_PX;
    }
    return px;
};

export const estimateLabelWidth = (text: string, scale = 1) =>
    Math.min(
        scaleChartPx(MARKER_LABEL_MAX_WIDTH_PX, scale),
        maxOf(
            scaleChartPx(MARKER_LABEL_MIN_WIDTH_PX, scale),
            text.split('\n').map((line) => scaleChartPx(markerLabelAdvance(line), scale)),
        ),
    );

/** Wrap canvas text explicitly so packing and pointer hit boxes use the same lines. */
export const wrapMarkerLabel = (text: string, width: number, scale = 1): string =>
    text
        .split('\n')
        .flatMap((line) => {
            const lines: string[] = [];
            let current = '';
            for (const char of line) {
                if (current && scaleChartPx(markerLabelAdvance(current + char), scale) > width) {
                    lines.push(current);
                    current = '';
                }
                current += char;
            }
            lines.push(current);
            return lines;
        })
        .join('\n');

export interface CurveLabelItem {
    /** Source identity also used by chart editing; reference events remain read-only. */
    marker?: RoastEventMarker;
    showLeader?: boolean;
    timeSec: number;
    y: number;
    text: string;
    color: string;
    opacity?: number;
    below: boolean;
    showDot: boolean;
    /** Event text starts at the plot top; its point stays at y. */
    labelAtTop?: boolean;
    /** Extra pixels below the anchor. Notes use this to clear the top axis line. */
    topInsetPx?: number;
}

export interface CurveLabelLayoutInput {
    showLeader?: boolean;
    timeSec: number;
    xPx: number;
    yPx: number;
    text: string;
    below: boolean;
    color: string;
    opacity?: number;
    showDot: boolean;
    labelTopPx?: number;
    topInsetPx?: number;
}

export interface CurveLabelBox {
    showLeader: boolean;
    /** Box sits left of its anchor. Text is right-aligned so it stays next to the line. */
    flipped: boolean;
    x: number;
    textY: number;
    left: number;
    right: number;
    top: number;
    bottom: number;
    below: boolean;
    text: string;
    /** Complete original content; oversized labels have a compact canvas preview. */
    fullText: string;
    color: string;
    opacity: number;
    showDot: boolean;
    labelAtTop: boolean;
    anchorX: number;
    anchorY: number;
    timeSec: number;
}

const labelsNeedStacking = (a: CurveLabelBox, b: CurveLabelBox, scale: number) => {
    const gap = scaleChartPx(MARKER_LABEL_GAP_PX, scale);
    if (a.bottom <= a.top || b.bottom <= b.top) return false;
    if (a.labelAtTop && b.labelAtTop) return true;
    if (a.left >= b.right + gap || a.right + gap <= b.left) return false;
    return a.top < b.bottom + gap && a.bottom + gap > b.top;
};

const moveLabelBox = (box: CurveLabelBox, top: number) => {
    const offset = top - box.top;
    box.top = top;
    box.bottom += offset;
    box.textY += offset;
};

const makeLabelBox = (
    item: CurveLabelLayoutInput,
    textY: number,
    canvasWidth: number,
    scale: number,
    canvasHeight: number,
    origin: { left: number; top: number },
): CurveLabelBox => {
    const gutter = scaleChartPx(MARKER_LABEL_CANVAS_GUTTER_PX, scale);
    const xOffset = scaleChartPx(MARKER_LABEL_X_OFFSET_PX, scale);
    const stack = scaleChartPx(MARKER_LABEL_STACK_PX, scale);
    const width = Math.min(estimateLabelWidth(item.text, scale), Math.max(0, canvasWidth - origin.left - gutter));
    const lines = wrapMarkerLabel(item.text, width, scale).split('\n');
    const maxLines = Math.max(0, Math.floor((canvasHeight - origin.top) / stack));
    // Oversized labels leave room for other marks. The event-details panel retains every value.
    let visible = lines;
    if (lines.length > maxLines) {
        visible = [];
        if (maxLines > 0) visible = [...lines.slice(0, Math.min(2, maxLines - 1)), '…'];
    }
    const text = visible.join('\n');
    const height = stack * visible.length;
    textY = item.below
        ? Math.max(origin.top, Math.min(textY, Math.max(origin.top, canvasHeight - height)))
        : Math.max(origin.top + height, Math.min(textY, canvasHeight));
    const side = item.showLeader ? scaleChartPx(MARKER_LABEL_LEADER_X_PX, scale) : xOffset;
    let rawX = item.xPx + side;
    // No room on the right: sit left of the own line. Sliding left detaches the label from its line.
    const flipped = rawX + width > canvasWidth - xOffset && item.xPx - side - width >= origin.left + xOffset;
    if (flipped) rawX = item.xPx - side - width;
    // Clamp only anchors already on the canvas. Off-chart anchors must stay off-chart.
    const anchorOnCanvas = item.xPx >= origin.left && item.xPx <= canvasWidth;
    const x = anchorOnCanvas
        ? Math.max(
              origin.left + xOffset,
              Math.min(rawX, Math.max(origin.left + xOffset, canvasWidth - xOffset - width)),
          )
        : rawX;
    const top = item.below ? textY : textY - height;
    const bottom = item.below ? textY + height : textY;
    return {
        x,
        textY,
        left: x,
        right: x + width,
        top,
        bottom,
        below: item.below,
        text,
        fullText: item.text,
        color: item.color,
        opacity: item.opacity ?? 1,
        showDot: item.showDot,
        labelAtTop: item.labelTopPx != null,
        showLeader: item.showLeader ?? false,
        flipped,
        anchorX: item.xPx,
        anchorY: item.yPx,
        timeSec: item.timeSec,
    };
};

const labelTextY = (item: CurveLabelLayoutInput, scale: number) =>
    (item.labelTopPx ?? item.yPx) +
    (item.showLeader
        ? (item.below ? 1 : -1) * scaleChartPx(MARKER_LABEL_LEADER_Y_PX, scale)
        : markerLabelDy(item.below, 0, scale)) +
    (item.topInsetPx ?? 0);

/**
 * Axis max converts to the plot top and can land a fraction above it.
 * Keep that edge so the 8px inset is measured from the axis line, not dropped.
 */
export const clampCurveLabelY = (yPx: number, plotY: number, plotHeight: number): number | null => {
    if (!Number.isFinite(yPx) || yPx > plotY + plotHeight) return null;
    if (yPx >= plotY) return yPx;
    return plotY - yPx <= 1 ? plotY : null;
};

/** Neighboring labels read chronologically from top to bottom while their curve anchors stay fixed. */
export const layoutCurveLabelBoxes = (
    items: CurveLabelLayoutInput[],
    canvasWidth = Infinity,
    scale = 1,
    canvasHeight = Infinity,
    origin = { left: 0, top: 0 },
): CurveLabelBox[] => {
    const gap = scaleChartPx(MARKER_LABEL_GAP_PX, scale);
    const order = items
        .map((item, index) => ({ item, index }))
        .filter(({ item }) => Number.isFinite(item.xPx) && Number.isFinite(item.yPx))
        .sort(
            (a, b) =>
                Number(b.item.labelTopPx != null) - Number(a.item.labelTopPx != null) ||
                a.item.timeSec - b.item.timeSec ||
                a.index - b.index,
        );
    const placed: CurveLabelBox[] = [];
    const byIndex: CurveLabelBox[] = [];
    for (const { item, index } of order) {
        const box = makeLabelBox(item, labelTextY(item, scale), canvasWidth, scale, canvasHeight, origin);
        for (const prior of [...placed].sort((a, b) => a.top - b.top)) {
            if (labelsNeedStacking(box, prior, scale)) {
                moveLabelBox(box, Math.max(box.top, prior.bottom + gap));
            }
        }
        placed.push(box);
        byIndex[index] = box;
    }
    // Clamp before checking collisions: moving an overflowing label back onto the
    // plot can create a new overlap with labels that already fit at the bottom.
    for (let index = placed.length - 1; index >= 0; index--) {
        const box = placed[index];
        const height = box.bottom - box.top;
        moveLabelBox(box, Math.max(origin.top, Math.min(box.top, canvasHeight - height)));
        for (const next of placed.slice(index + 1).sort((a, b) => b.top - a.top)) {
            if (labelsNeedStacking(box, next, scale)) {
                moveLabelBox(box, Math.max(origin.top, Math.min(box.top, next.top - gap - height)));
            }
        }
    }
    return items.map((_, index) => byIndex[index]).filter(Boolean);
};

export interface MarkerBuildParams {
    charged: boolean;
    currentTimeSec: number;
    xMin: number;
    xMax: number;
    eventMarkerStyle: EventMarkerStyle;
    eventMarkers: RoastEventMarker[];
    turningPoints: TurningPoint[];
    temperatureUnit: TemperatureUnit;
    unitLabel: string;
    xs: number[];
    btActual: (number | null)[];
    colors: ResolvedChartColors;
    tempYMin: number;
    tempYMax: number;
    hasControlSeries: boolean;
    showFcBand?: boolean;
    showTargetDeltaLabel?: boolean;
    targetXs?: number[];
    targetBt?: (number | null)[];
    hideChargeLabel?: boolean;
    /** 1, 1.5, or 2. Label inset and the target-delta mark use this. */
    fontScale?: number;
    /** Machine whose manual-control names and units label note markers. */
    machineId?: string | null;
}

export interface MarkerBuildResult {
    allMarkLines: object[];
    markPointData: object[];
    curveLabels: CurveLabelItem[];
    /** FC Start–End vertical band (null if incomplete / invalid range) */
    fcMarkArea: object | null;
    controlGuideMarkLines: object[];
    tempBottomBorderLine: object | null;
}

type CurveLabelBuildParams = Pick<
    MarkerBuildParams,
    | 'eventMarkerStyle'
    | 'eventMarkers'
    | 'turningPoints'
    | 'temperatureUnit'
    | 'unitLabel'
    | 'xs'
    | 'btActual'
    | 'xMin'
    | 'xMax'
    | 'tempYMax'
    | 'hideChargeLabel'
    | 'fontScale'
    | 'machineId'
> & { colors?: ResolvedChartColors };

/**
 * Label layout compares every pair and measures every character, on each render. Both limits are far above what a
 * chart can show; the event list keeps every row and the whole note.
 */
export const MAX_CHART_MARKERS = 500;
export const MAX_LABEL_TEXT = 2000;
/** Counts only markers that will be drawn, so hidden ones never use up the limit. */
const drawnMarkers = (
    markers: RoastEventMarker[],
    { xMin, xMax, xs, btActual }: Pick<MarkerBuildParams, 'xMin' | 'xMax' | 'xs' | 'btActual'>,
    hideCharge: boolean,
    bt = btLookup(xs, btActual),
) => {
    const drawn: RoastEventMarker[] = [];
    for (const marker of markers) {
        if (drawn.length >= MAX_CHART_MARKERS) break;
        if (hideCharge && marker.event === 'Charge') continue;
        const visible = marker.reference
            ? Number.isFinite(marker.timeSec) && marker.timeSec >= xMin && marker.timeSec <= xMax
            : isEventMarkerVisible(marker.event, marker.timeSec, xMin, xMax, xs, btActual, bt);
        if (visible) drawn.push(marker);
    }
    return drawn;
};
const labelNote = (text: string | undefined) =>
    text && text.length > MAX_LABEL_TEXT ? `${text.slice(0, MAX_LABEL_TEXT)}…` : text;

/** One source for rendered annotations and their click/drag targets. */
export const buildCurveLabels = ({
    eventMarkerStyle,
    eventMarkers,
    turningPoints,
    temperatureUnit,
    unitLabel,
    xs,
    btActual,
    xMin,
    xMax,
    tempYMax,
    hideChargeLabel = false,
    fontScale = 1,
    machineId,
    colors,
}: CurveLabelBuildParams): CurveLabelItem[] => {
    const callout = eventMarkerStyle === 'callout';
    // callout: every event with a BT sample sits on that sample (TP·Drop·End below, others above).
    // line/tempLine, and events with no sample, stay at the plot top.
    const markerTemp = (m: RoastEventMarker, nearest: number | null) => {
        if (typeof m.tempC === 'number' && Number.isFinite(m.tempC)) return formatTemp(m.tempC, temperatureUnit);
        if (nearest != null) return `${nearest.toFixed(1)}${unitLabel}`;
        return m.temp?.trim() || '—';
    };
    const bt = btLookup(xs, btActual);
    return [
        ...drawnMarkers(eventMarkers, { xMin, xMax, xs, btActual }, hideChargeLabel, bt).map(
            (marker): CurveLabelItem => {
                const nearest = marker.reference ? null : bt.near(marker.timeSec);
                const onCurve = markerCurveY(nearest, marker.tempC, temperatureUnit);
                const labelAtTop = !callout || onCurve == null;
                return {
                    marker,
                    timeSec: marker.timeSec,
                    y: onCurve ?? tempYMax,
                    text: eventLabelText(
                        marker.event,
                        marker.timeSec,
                        markerTemp(marker, nearest),
                        labelNote(marker.event === 'Note' ? formatRoastNote(marker, '\n', machineId) : marker.note),
                    ),
                    color: (isControlEvent(marker.event) ? colors?.eventControl : colors?.markerLabelColor) ?? '',
                    opacity: marker.reference ? REFERENCE_EVENT_OPACITY : 1,
                    below: labelAtTop || ['TP', 'Drop', 'End'].includes(marker.event),
                    showDot: false,
                    labelAtTop,
                    showLeader: callout && !labelAtTop,
                    topInsetPx: noteLabelTopInsetPx(labelAtTop, fontScale),
                };
            },
        ),
        ...turningPoints
            .filter((tp) => isCurveMarkerVisible(tp.timeSec, xMin, xMax, xs, btActual, bt))
            .map((tp) => ({
                marker: {
                    logId: TP_MARKER_ID,
                    event: 'TP',
                    timeSec: tp.timeSec,
                    tempC: tp.temp,
                    temp: formatTemp(tp.temp, temperatureUnit),
                    timeStr: '',
                    color: '',
                },
                timeSec: tp.timeSec,
                y: bt.near(tp.timeSec) ?? toDisplayTemp(tp.temp, temperatureUnit),
                text: eventLabelText('TP', tp.timeSec, formatTemp(tp.temp, temperatureUnit)),
                color: colors?.markerLabelColor ?? '',
                below: true,
                showDot: false,
                labelAtTop: !callout,
                showLeader: callout,
            })),
    ];
};

export const buildMarkers = (params: MarkerBuildParams): MarkerBuildResult => {
    const {
        charged,
        currentTimeSec,
        xMin,
        xMax,
        eventMarkerStyle,
        eventMarkers,
        turningPoints,
        temperatureUnit,
        xs,
        btActual,
        colors,
        tempYMin,
        hasControlSeries,
        showFcBand = true,
        showTargetDeltaLabel = false,
        targetXs,
        targetBt,
        fontScale = 1,
    } = params;

    // Charge: t=0 = 좌단 축 (#451). 세로선 없음. 라벨은 투입 뒤에만 그린다 (hideChargeLabel).
    // NOW: 세로 markLine 가이드 (항상)
    // 라벨은 custom series로 표시한다. 이벤트 점 렌더링은 비활성화 상태로 유지한다.
    // tempLine: 온도 차트만. line: 온도 차트와 컨트롤 차트.
    const guideMarkLines: object[] = [];
    const controlGuideMarkLines: object[] = [];
    const lineEvents = drawnMarkers(eventMarkers, { xMin, xMax, xs, btActual }, true);
    if (charged && Number.isFinite(currentTimeSec) && currentTimeSec >= xMin && currentTimeSec <= xMax) {
        const nowLineStyle = {
            color: colors.currentTimeLine,
            width: 1,
            type: [3, 3] as number[],
            opacity: 1,
        };
        guideMarkLines.push({
            xAxis: currentTimeSec,
            lineStyle: nowLineStyle,
            label: { show: false },
        });
        controlGuideMarkLines.push({
            xAxis: currentTimeSec,
            lineStyle: nowLineStyle,
            label: { show: false },
        });
    }

    const markerColor = (event: string) => (isControlEvent(event) ? colors.eventControl : colors.eventMark);

    // ── line mode: unlabeled verticals (labels are drawn on BT via custom series)
    const eventMarkLines = lineEvents.map((m) => ({
        xAxis: m.timeSec,
        lineStyle: {
            color: markerColor(m.event),
            width: EVENT_MARK_LINE_WIDTH,
            type: 'solid' as const,
            opacity: m.reference ? REFERENCE_EVENT_OPACITY : 1,
        },
        label: { show: false },
    }));

    const visibleTurningPoints = turningPoints.filter((tp) =>
        isCurveMarkerVisible(tp.timeSec, xMin, xMax, xs, btActual),
    );
    const tpMarkLines = visibleTurningPoints.map((tp) => ({
        xAxis: tp.timeSec,
        lineStyle: {
            color: colors.eventMark,
            width: EVENT_MARK_LINE_WIDTH,
            type: 'solid' as const,
            opacity: 1,
        },
        label: { show: false },
    }));

    const curveLabels = buildCurveLabels(params);

    const markPointData: object[] = [];

    const targetDeltaPoint = buildTargetDeltaMarkPoint({
        show: showTargetDeltaLabel && currentTimeSec >= xMin && currentTimeSec <= xMax,
        charged,
        currentTimeSec,
        xs,
        btActual,
        targetXs,
        targetBt,
        temperatureUnit,
        colors: {
            within: colors.targetDeltaWithin,
            over: colors.targetDeltaOver,
            under: colors.targetDeltaUnder,
        },
        fontScale,
    });
    if (targetDeltaPoint) markPointData.push(targetDeltaPoint);

    const showTempLine = eventMarkerStyle === 'line' || eventMarkerStyle === 'tempLine';
    const allMarkLines = showTempLine ? [...guideMarkLines, ...eventMarkLines, ...tpMarkLines] : guideMarkLines;
    if (eventMarkerStyle === 'line') {
        controlGuideMarkLines.push(
            ...[...eventMarkLines, ...tpMarkLines].map(({ xAxis, lineStyle }) => ({
                xAxis,
                lineStyle,
                label: { show: false },
            })),
        );
    }

    // FC Start → FC End 세로 밴드 (End 없으면 live currentTime까지).
    let fcMarkArea: object | null = null;
    if (showFcBand) {
        const fcStart = eventMarkers.find((m) => m.event === 'FC Start');
        const fcEnd = eventMarkers.find((m) => m.event === 'FC End');
        if (fcStart) {
            const endSec = fcEnd?.timeSec ?? (charged ? currentTimeSec : null);
            if (endSec != null && endSec > fcStart.timeSec) {
                fcMarkArea = {
                    silent: true,
                    z: 0,
                    itemStyle: {
                        color: colors.fcBandFill,
                    },
                    data: [[{ xAxis: fcStart.timeSec }, { xAxis: endSec }]],
                };
            }
        }
    }

    // dual-grid: bottom edge of temp plot (axisLine is unreliable on value xAxis)
    const tempBottomBorderLine = hasControlSeries
        ? {
              yAxis: tempYMin,
              silent: true,
              symbol: 'none' as const,
              lineStyle: { color: colors.axisLabel, width: 1, type: 'solid' as const },
              label: { show: false },
          }
        : null;

    return {
        allMarkLines,
        markPointData: markPointData as object[],
        curveLabels,
        fcMarkArea,
        controlGuideMarkLines,
        tempBottomBorderLine,
    };
};
