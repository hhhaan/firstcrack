import type { ControlData, RoastEventMarker } from '@features/active-roast/lib/chart-option';
import type { EventMarkerPatch } from '@features/active-roast/lib/event-marker-drag';
import type { ManualControlId } from '@features/active-roast/lib/manual-controls';
import type { PhaseSegment } from '@features/active-roast/lib/phases';
import { ChartZoomSurface } from '@features/active-roast/ui/ChartZoomSurface';
import { RoastTempChart, type RoastTempChartHandle } from '@features/active-roast/ui/RoastTempChart';
import type { RoastNoteControls } from '@shared/types/roast';
import { type Ref, useRef, useState } from 'react';
import { ChartLegend } from './ChartLegend';

const applyMarkerPointer = (surface: HTMLElement, on: boolean) => {
    const cursor = on ? 'pointer' : '';
    surface.style.cursor = cursor;
    for (const canvas of surface.querySelectorAll('canvas')) {
        canvas.style.cursor = cursor;
    }
};

interface RoastChartContainerProps {
    chartAreaRef: Ref<HTMLDivElement | null>;
    mainChartHeight: number;
    minTime: number;
    maxTime: number;
    effectiveZoomRange: { start: number; end: number } | null;
    isChartDragging: boolean;
    handleChartPointerDown: (event: React.PointerEvent<HTMLDivElement>) => void;
    handleChartPointerMove: (event: React.PointerEvent<HTMLDivElement>) => void;
    endChartDrag: (event: React.PointerEvent<HTMLDivElement>) => void;
    xs: number[];
    btActual: (number | null)[];
    etActual: (number | null)[];
    rorActual: (number | null)[];
    rorEtActual: (number | null)[];
    targetXs: number[];
    targetBt: number[];
    targetEt?: (number | null)[];
    targetRor?: (number | null)[];
    targetEtRor?: (number | null)[];
    showTargetCurve: boolean;
    showTargetDeltaLabel?: boolean;
    controlData?: ControlData;
    tempMinC: number;
    tempMaxC: number;
    elapsed: number;
    charged: boolean;
    eventMarkers: RoastEventMarker[];
    turningPoints: { timeSec: number; temp: number }[];
    phaseSegments: PhaseSegment[];
    showFcBand?: boolean;
    bbpRange?: { start: number; end: number; label?: string };
    onCursorIdx: (idx: number | null) => void;
    onEventMarkerDrag?: (logId: string, newTimeSec: number) => void;
    onEventMarkerEdit?: (logId: string, patch: EventMarkerPatch) => void;
    onEventMarkerDelete?: (logId: string) => void;
    savedReview?: boolean;
    onAddNote?: (body: string, timeSec: number, controls?: RoastNoteControls) => void;
    /** Gas, airflow, and drum fields. The chart right-click records them. */
    recordManualControls?: boolean;
    noteControlIds?: readonly ManualControlId[];
    /** Machine whose name, unit, and range apply to those fields. */
    machineId?: string | null;
    onAddEvent?: (event: string, timeSec: number) => void;
    onMoveEvent?: (event: string, timeSec: number) => void;
    /** Roast screen hidden behind another tab. Recording and machine control keep running. */
    paused?: boolean;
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
    xs,
    btActual,
    etActual,
    rorActual,
    rorEtActual,
    targetXs,
    targetBt,
    targetEt,
    targetRor,
    targetEtRor,
    showTargetCurve,
    showTargetDeltaLabel = false,
    controlData,
    tempMinC,
    tempMaxC,
    elapsed,
    charged,
    eventMarkers,
    turningPoints,
    phaseSegments,
    showFcBand = true,
    bbpRange,
    onCursorIdx,
    onEventMarkerDrag,
    onEventMarkerEdit,
    onEventMarkerDelete,
    savedReview = false,
    onAddNote,
    onAddEvent,
    onMoveEvent,
    recordManualControls = true,
    noteControlIds,
    machineId,
    paused,
}: RoastChartContainerProps) => {
    'use memo';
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
                xs={xs}
                targetXs={targetXs}
                targetBt={targetBt}
                targetEt={targetEt}
                targetRor={targetRor}
                targetEtRor={targetEtRor}
                btActual={btActual}
                etActual={etActual}
                rorActual={rorActual}
                currentTimeSec={elapsed}
                charged={charged}
                eventMarkers={eventMarkers}
                hideChargeLabel={hideChargeLabel}
                turningPoints={turningPoints}
                height={mainChartHeight}
                onCursorIdx={onCursorIdx}
                onEventMarkerDrag={onEventMarkerDrag}
                onEventMarkerEdit={onEventMarkerEdit}
                onEventMarkerDelete={onEventMarkerDelete}
                savedReview={savedReview}
                onAddNote={onAddNote}
                recordManualControls={recordManualControls}
                noteControlIds={noteControlIds}
                machineId={machineId}
                paused={paused}
                onAddEvent={onAddEvent}
                onMoveEvent={onMoveEvent}
                showTargetCurve={showTargetCurve}
                showTargetDeltaLabel={showTargetDeltaLabel}
                rorEtActual={rorEtActual}
                xViewMin={effectiveZoomRange?.start ?? minTime}
                xViewMax={effectiveZoomRange?.end ?? maxTime}
                bbpRange={bbpRange}
                controlData={controlData}
                phaseSegments={phaseSegments}
                showFcBand={showFcBand}
                tempMinC={tempMinC}
                tempMaxC={tempMaxC}
            />
        </ChartZoomSurface>
    );
};
