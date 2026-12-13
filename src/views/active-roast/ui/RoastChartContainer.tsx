import { ChartZoomSurface } from '@features/active-roast/ui/ChartZoomSurface';
import {
    RoastTempChart,
    type RoastTempChartHandle,
    type RoastTempChartProps,
} from '@features/active-roast/ui/RoastTempChart';
import { type Ref, useRef, useState } from 'react';
import { ChartLegend } from './ChartLegend';

const applyMarkerPointer = (surface: HTMLElement, on: boolean) => {
    const cursor = on ? 'pointer' : '';
    surface.style.cursor = cursor;
    for (const canvas of surface.querySelectorAll('canvas')) {
        canvas.style.cursor = cursor;
    }
};

/** Chart inputs the screen supplies. The container sets the rest: height, visible time range, Charge label. */
type ChartInputs = Omit<
    RoastTempChartProps,
    'height' | 'currentTimeSec' | 'xViewMin' | 'xViewMax' | 'hideChargeLabel' | 'charged' | 'showTargetCurve'
>;

interface RoastChartContainerProps extends ChartInputs {
    chartAreaRef: Ref<HTMLDivElement | null>;
    mainChartHeight: number;
    minTime: number;
    maxTime: number;
    effectiveZoomRange: { start: number; end: number } | null;
    isChartDragging: boolean;
    handleChartPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
    handleChartPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
    endChartDrag: (event: React.PointerEvent<HTMLDivElement>) => void;
    elapsed: number;
    charged: boolean;
    showTargetCurve: boolean;
    tempMinC: number;
    tempMaxC: number;
}

export const RoastChartContainer = ({
    chartAreaRef,
    mainChartHeight,
    minTime,
    maxTime,
    effectiveZoomRange,
    isChartDragging,
    handleChartPointerDown,
    handleChartPointerMove,
    endChartDrag,
    elapsed,
    charged,
    showTargetCurve,
    showFcBand = true,
    savedReview = false,
    ...chart
}: RoastChartContainerProps) => {
    'use memo';
    const { bbpRange, onEventMarkerDrag, onEventMarkerEdit } = chart;
    const chartRef = useRef<RoastTempChartHandle>(null);
    const markerPointerId = useRef<number | null>(null);
    const markerDragStart = useRef<{ x: number; y: number } | null>(null);
    const markerMoved = useRef(false);
    const markerCursorRef = useRef(false);
    const [markerCursor, setMarkerCursor] = useState(false);

    const setMarkerPointer = (surface: HTMLElement, on: boolean) => {
        const changed = markerCursorRef.current !== on;
        markerCursorRef.current = on;
        if (changed) setMarkerCursor(on);
        if (on) {
            applyMarkerPointer(surface, true);
            requestAnimationFrame(() => {
                if (markerCursorRef.current) applyMarkerPointer(surface, true);
            });
        } else if (changed) {
            applyMarkerPointer(surface, false);
        }
    };

    const pointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
        if (
            (event.target as Element).closest(
                'button,input,select,textarea,[data-chart-note-form],[data-chart-marker-edit]',
            )
        )
            return;
        if (chartRef.current?.beginMarkerDrag(event)) {
            markerPointerId.current = event.pointerId;
            markerDragStart.current = { x: event.clientX, y: event.clientY };
            markerMoved.current = false;
            setMarkerPointer(event.currentTarget, true);
            event.currentTarget.setPointerCapture(event.pointerId);
            event.currentTarget.focus();
            event.preventDefault();
            event.stopPropagation();
            return;
        }
        handleChartPointerDown(event);
    };

    const pointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
        if (markerPointerId.current === event.pointerId) {
            if (!markerMoved.current && markerDragStart.current) {
                const dx = event.clientX - markerDragStart.current.x;
                const dy = event.clientY - markerDragStart.current.y;
                if (Math.hypot(dx, dy) < 5) {
                    event.preventDefault();
                    return;
                }
                markerMoved.current = true;
            }
            if (chartRef.current?.moveMarkerDrag(event)) {
                setMarkerPointer(event.currentTarget, true);
                event.preventDefault();
                return;
            }
        }
        if (!isChartDragging) {
            setMarkerPointer(
                event.currentTarget,
                Boolean((onEventMarkerDrag || onEventMarkerEdit) && chartRef.current?.hitTestMarker(event)),
            );
        }
        handleChartPointerMove(event);
    };

    const pointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
        if (markerPointerId.current === event.pointerId) {
            const wasClick = !markerMoved.current && event.type === 'pointerup';
            chartRef.current?.endMarkerDrag(event.pointerId);
            markerPointerId.current = null;
            markerDragStart.current = null;
            if (event.currentTarget.hasPointerCapture(event.pointerId)) {
                event.currentTarget.releasePointerCapture(event.pointerId);
            }
            if (wasClick) chartRef.current?.openMarkerEdit(event);
            setMarkerPointer(
                event.currentTarget,
                Boolean((onEventMarkerDrag || onEventMarkerEdit) && chartRef.current?.hitTestMarker(event)),
            );
            return;
        }
        endChartDrag(event);
    };

    // Charge sits on the left axis once the batch is charged, so its label carries the charge temperature.
    // Before Charge there is no such mark to name (#493); a recorded BBP keeps its own joined Charge.
    const hideChargeLabel = !bbpRange && !charged && !savedReview;

    return (
        <ChartZoomSurface
            chartAreaRef={chartAreaRef}
            effectiveZoomRange={effectiveZoomRange}
            isChartDragging={isChartDragging}
            handleChartPointerDown={pointerDown}
            handleChartPointerMove={pointerMove}
            endChartDrag={pointerEnd}
            className="relative flex-1 flex flex-col min-w-0 min-h-0 outline-none"
            idleCursorClassName="cursor-default"
            cursorOverrideClassName={markerCursor ? 'cursor-pointer' : undefined}
            onPointerLeave={(event) => {
                if (markerPointerId.current == null) setMarkerPointer(event.currentTarget, false);
            }}
            ariaLabel="Temperature curve chart. Use wheel or plus and minus to zoom, drag or use left and right arrows to pan, and 0 to reset zoom."
        >
            <ChartLegend showTargetCurve={showTargetCurve} />

            <RoastTempChart
                ref={chartRef}
                {...chart}
                currentTimeSec={elapsed}
                charged={charged}
                hideChargeLabel={hideChargeLabel}
                height={mainChartHeight}
                savedReview={savedReview}
                showTargetCurve={showTargetCurve}
                showFcBand={showFcBand}
                xViewMin={effectiveZoomRange?.start ?? minTime}
                xViewMax={effectiveZoomRange?.end ?? maxTime}
            />
        </ChartZoomSurface>
    );
};
