import { MIN_VISIBLE_SECS } from '@features/active-roast/model/useChartZoom';
import { isRoastShortcutBaseEnabled } from '@features/active-roast/model/useRoastKeyboardShortcuts';
import { useBoundShortcut } from '@shared/lib/useDoubleShortcut';
import { useShortcutKeys, useShortcutStore } from '@shared/store/keyboard-shortcuts';
import type { RefObject } from 'react';

interface UseChartKeyboardParams {
    isActive: boolean;
    showEndRoastModal: boolean;
    showSummaryModal: boolean;
    showContinueModal: boolean;
    minTime: number;
    maxTime: number;
    /** 현재 줌 범위 (null = 전체) */
    zoomRange: { start: number; end: number } | null;
    setZoomRange: (range: { start: number; end: number } | null) => void;
    /** 줌/패닝 중심 계산용 — 현재 가시 영역 데이터 */
    visibleChartData: { time: number }[];
    hoveredChartIndexRef: RefObject<number | null>;
}

export const useChartKeyboard = ({
    isActive,
    showEndRoastModal,
    showSummaryModal,
    showContinueModal,
    minTime,
    maxTime,
    zoomRange,
    setZoomRange,
    visibleChartData,
    hoveredChartIndexRef,
}: UseChartKeyboardParams) => {
    const recording = useShortcutStore((state) => state.recording);
    const dialogOpen = useShortcutStore((state) => state.dialogOpen);
    const zoomInKeys = useShortcutKeys('zoomIn');
    const zoomOutKeys = useShortcutKeys('zoomOut');
    const resetZoomKeys = useShortcutKeys('resetZoom');
    const panLeftKeys = useShortcutKeys('panLeft');
    const panRightKeys = useShortcutKeys('panRight');
    const chartKeysEnabled =
        isRoastShortcutBaseEnabled({ isActive, showEndRoastModal, showSummaryModal, showContinueModal }) &&
        !recording &&
        !dialogOpen;

    const zoomChart = (zoomFactor: number) => {
        if (maxTime <= 0) return;
        const currentStart = zoomRange?.start ?? minTime;
        const currentEnd = zoomRange?.end ?? maxTime;
        const currentDuration = currentEnd - currentStart;
        const nextDuration = Math.max(MIN_VISIBLE_SECS, Math.min(maxTime - minTime, currentDuration * zoomFactor));
        if (nextDuration >= maxTime - minTime) {
            setZoomRange(null);
            return;
        }
        const hoveredChartIndex = hoveredChartIndexRef.current;
        const focusTime =
            hoveredChartIndex != null
                ? (visibleChartData[hoveredChartIndex]?.time ?? (currentStart + currentEnd) / 2)
                : (currentStart + currentEnd) / 2;
        const ratio = currentDuration > 0 ? (focusTime - currentStart) / currentDuration : 0.5;
        let nextStart = focusTime - ratio * nextDuration;
        let nextEnd = nextStart + nextDuration;
        if (nextStart < minTime) {
            nextStart = minTime;
            nextEnd = minTime + nextDuration;
        }
        if (nextEnd > maxTime) {
            nextEnd = maxTime;
            nextStart = maxTime - nextDuration;
        }
        setZoomRange({ start: nextStart, end: nextEnd });
    };

    const panChart = (direction: -1 | 1) => {
        if (!zoomRange) return;
        const duration = zoomRange.end - zoomRange.start;
        const step = Math.max(1, duration * 0.2);
        const nextStart = Math.max(minTime, Math.min(maxTime - duration, zoomRange.start + step * direction));
        setZoomRange({ start: nextStart, end: nextStart + duration });
    };

    useBoundShortcut(
        zoomInKeys,
        (e) => {
            e.preventDefault();
            zoomChart(0.8);
        },
        { enabled: chartKeysEnabled, preventDefault: true },
        [chartKeysEnabled, maxTime, zoomChart],
    );
    useBoundShortcut(
        zoomOutKeys,
        (e) => {
            e.preventDefault();
            zoomChart(1.25);
        },
        { enabled: chartKeysEnabled, preventDefault: true },
        [chartKeysEnabled, maxTime, zoomChart],
    );
    useBoundShortcut(
        resetZoomKeys,
        (e) => {
            e.preventDefault();
            setZoomRange(null);
        },
        { enabled: chartKeysEnabled, preventDefault: true },
        [chartKeysEnabled, setZoomRange],
    );
    useBoundShortcut(
        panLeftKeys,
        (e) => {
            e.preventDefault();
            panChart(-1);
        },
        { enabled: chartKeysEnabled, preventDefault: true },
        [chartKeysEnabled, panChart],
    );
    useBoundShortcut(
        panRightKeys,
        (e) => {
            e.preventDefault();
            panChart(1);
        },
        { enabled: chartKeysEnabled, preventDefault: true },
        [chartKeysEnabled, panChart],
    );
};
