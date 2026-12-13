import { computePhaseSegments, formatTemp, useRoastSettings } from '@features/active-roast';
import { detectTurningPoints, turningPointGapSec } from '@features/active-roast/lib/turningPoints';
import { manualNotesToControlChanges, virtualControlLinesAllowed } from '@features/active-roast/lib/virtual-controls';
import type { selectReviewSnapshot } from '@features/active-roast/model/batch';
import type { useAutoDetection } from '@features/active-roast/model/useAutoDetection';
import { editedHeatSet } from '@features/machine-control/lib/heater-events';
import { formatElapsed } from '@shared/lib/format';
import { logEntryTimeSec } from '@shared/lib/time-edit';
import { useThemeStore } from '@shared/store/theme';
import type { LogEntry } from '@shared/types/roast';
import { useMemo } from 'react';
import { buildChartFrame } from '../lib/active-roast-screen';
import { buildEventMarkers } from '../lib/display-derivatives';
import type { DisplayedRoastTimeline } from './useDisplayedRoastTimeline';
import type { useReferenceRoast } from './useReferenceRoast';
import type { useReviewCurveEdit } from './useReviewCurveEdit';

type Params = {
    isFullscreen: boolean;
    charged: boolean;
    bbpActive: boolean;
    bbpRecording: boolean;
    awaitingNextCharge: boolean;
    turningPoints: ReturnType<typeof useAutoDetection>['turningPoints'];
    timeline: Pick<DisplayedRoastTimeline, 'chart' | 'frame' | 'entries'>;
    reference: Pick<
        ReturnType<typeof useReferenceRoast>,
        'referenceId' | 'referenceLog' | 'referenceDropBtC' | 'replayDropTime' | 'backgroundCurvePoints' | 'heatTarget'
    >;
    /** The log the curve draws: the saved record while reviewing, else the live log. */
    curve: { entries: LogEntry[]; elapsed: number; durationSec: number | null };
    review: {
        snapshot: ReturnType<typeof selectReviewSnapshot>;
        heaterEvents: ReturnType<typeof useReviewCurveEdit>['reviewHeaterEvents'];
    };
    machineRoasterKey: string | null | undefined;
};

/**
 * Everything the live chart draws besides the curves: markers, phases, turning points, the control
 * band. Memo dependencies are load-bearing: the chart skips a per-tick setOption only while these
 * identities hold.
 */
export const useLiveChartFrame = ({
    isFullscreen,
    charged,
    bbpActive,
    bbpRecording,
    awaitingNextCharge,
    turningPoints,
    timeline,
    reference,
    curve,
    review,
    machineRoasterKey,
}: Params) => {
    const roastSettings = useRoastSettings();
    const unit = roastSettings.temperatureUnit;
    const resolvedTheme = useThemeStore((s) => s.resolvedTheme);
    const { chart, frame, entries: bbpChartEntries } = timeline;
    const { referenceId, referenceLog, referenceDropBtC, replayDropTime, backgroundCurvePoints, heatTarget } =
        reference;
    const { entries: curveEntries, elapsed: curveElapsed, durationSec: roastDurationSec } = curve;
    const { snapshot: reviewSnapshot, heaterEvents: reviewHeaterEvents } = review;
    const reviewing = reviewSnapshot != null;

    // Recorded Drop, else the end of the drawn reference curve (a profile without its source roast).
    const referenceDropSec = replayDropTime ?? backgroundCurvePoints[backgroundCurvePoints.length - 1]?.t ?? null;
    // biome-ignore lint/correctness/useExhaustiveDependencies: intentional dependency array
    const eventMarkers = useMemo(
        () => [
            ...buildEventMarkers(bbpChartEntries).map((marker) => ({
                ...marker,
                readOnly: !bbpActive && marker.timeSec < 0,
            })),
            ...((!bbpActive || reviewing) && roastSettings.showTargetCurve && roastSettings.showProfileHeat
                ? (referenceLog?.entries ?? []).flatMap((entry) =>
                      entry.event === 'Heater' && entry.timeSec != null
                          ? [
                                {
                                    reference: true,
                                    timeSec: entry.timeSec,
                                    event: entry.event,
                                    color: '',
                                    timeStr: entry.time,
                                    temp: entry.temp,
                                    tempC: entry.tempC,
                                    note: entry.note,
                                },
                            ]
                          : [],
                  )
                : []),
            // Reference Drop BT at the end of the reference curve: the value the discharge door uses.
            ...((!bbpActive || reviewing) &&
            roastSettings.showTargetCurve &&
            roastSettings.showProfileBt &&
            referenceDropBtC != null &&
            referenceDropSec != null
                ? [
                      {
                          reference: true,
                          timeSec: referenceDropSec,
                          event: 'Drop',
                          color: '',
                          timeStr: formatElapsed(referenceDropSec),
                          temp: formatTemp(referenceDropBtC, unit),
                          tempC: referenceDropBtC,
                      },
                  ]
                : []),
        ],
        [
            bbpChartEntries,
            bbpActive,
            reviewing,
            referenceLog,
            roastSettings.showTargetCurve,
            roastSettings.showProfileHeat,
            roastSettings.showProfileBt,
            referenceDropBtC,
            referenceDropSec,
            unit,
            resolvedTheme,
        ],
    );
    // biome-ignore lint/correctness/useExhaustiveDependencies: intentional dependency array
    const phaseSegments = useMemo(
        () =>
            roastSettings.showPhaseBar
                ? computePhaseSegments(curveEntries, roastDurationSec ?? curveElapsed, reviewing || charged)
                : [],
        [roastSettings.showPhaseBar, curveEntries, roastDurationSec, curveElapsed, charged, reviewing, resolvedTheme],
    );
    const reviewChartTurningPoints = useMemo(() => {
        if (!reviewSnapshot) return [];
        const logged = curveEntries.find((entry) => entry.event === 'TP' && entry.tempC != null);
        const loggedTime = logged ? logEntryTimeSec(logged) : null;
        if (logged?.tempC != null && loggedTime != null) return [{ timeSec: loggedTime, temp: logged.tempC }];
        const drop = curveEntries.find((entry) => entry.event === 'Drop');
        const limit = (drop ? logEntryTimeSec(drop) : null) ?? reviewSnapshot.elapsed;
        const xs: number[] = [];
        const bt: number[] = [];
        for (const point of reviewSnapshot.livePoints) {
            if (point.time < 0 || point.time > limit || !Number.isFinite(point.bt)) continue;
            xs.push(point.time);
            bt.push(point.bt);
        }
        return detectTurningPoints(xs, bt, turningPointGapSec(xs))
            .slice(0, 1)
            .map(({ timeSec, temp }) => ({ timeSec, temp }));
    }, [reviewSnapshot, curveEntries]);
    const reviewHeatSet = useMemo(() => {
        if (!reviewing || reviewHeaterEvents == null) return chart.visibleHeatSet;
        const drop = curveEntries.find((entry) => entry.event === 'Drop');
        const dropTime = (drop ? logEntryTimeSec(drop) : null) ?? curveElapsed;
        const points = chart.visibleControlXs.map((t, index) => ({
            t,
            heaterSet: chart.visibleHeatSet[index] ?? null,
        }));
        return editedHeatSet(points, dropTime, reviewHeaterEvents) ?? chart.visibleHeatSet;
    }, [reviewing, reviewHeaterEvents, curveEntries, curveElapsed, chart.visibleControlXs, chart.visibleHeatSet]);
    const controlChanges = useMemo(
        () => [
            ...bbpChartEntries.flatMap((entry) =>
                entry.event === 'Control' && entry.appliedControl
                    ? [{ timeSec: entry.timeSec ?? 0, values: entry.appliedControl }]
                    : [],
            ),
            ...(roastSettings.recordVirtualControls && virtualControlLinesAllowed(machineRoasterKey)
                ? manualNotesToControlChanges(bbpChartEntries)
                : []),
        ],
        [bbpChartEntries, roastSettings.recordVirtualControls, machineRoasterKey],
    );
    return useMemo(
        () =>
            buildChartFrame({
                isFullscreen,
                bbpActive: reviewing ? false : bbpActive,
                bbpNowSec: frame.bbpNowSec,
                bbpRange: frame.bbpRange,
                displayedElapsed: frame.displayedElapsed,
                bbpRecording,
                bbpRecorded: frame.bbpRecorded,
                awaitingNextCharge,
                showTargetCurve: roastSettings.showTargetCurve,
                targetProfileId: referenceId,
                targetPointCount: frame.targetPointCount,
                showTargetDeltaLabel: roastSettings.showTargetDeltaLabel,
                targetCurvePointCount: backgroundCurvePoints.length,
                showControlChart: roastSettings.showControlChart,
                showControlDrum: roastSettings.showControlDrum,
                showControlHeat: roastSettings.showControlHeat,
                showControlFan: roastSettings.showControlFan,
                showProfileDrum: roastSettings.showProfileDrum,
                showProfileHeat: roastSettings.showProfileHeat,
                showProfileFan: roastSettings.showProfileFan,
                readUnits: chart.visibleReadUnits,
                referenceReadUnits: chart.visibleTargetReadUnits,
                controlXs: chart.visibleControlXs,
                drumTemp: chart.visibleDrumTemp,
                heatPower: chart.visibleHeatPower,
                fanSpeed: chart.visibleFanSpeed,
                heatSet: reviewHeatSet,
                heatTarget,
                controlChanges,
                referenceXs: chart.visibleTargetXs,
                referenceDrum: chart.visibleTargetDrum,
                referenceHeater: chart.visibleTargetHeater,
                referenceFan: chart.visibleTargetFan,
                charged,
                eventMarkers,
                turningPoints: reviewing ? reviewChartTurningPoints : turningPoints,
                phaseSegments,
                showFcBand: roastSettings.showFcBand,
            }),
        [
            isFullscreen,
            reviewing,
            bbpActive,
            frame.bbpNowSec,
            frame.bbpRange,
            frame.displayedElapsed,
            bbpRecording,
            frame.bbpRecorded,
            awaitingNextCharge,
            roastSettings,
            referenceId,
            frame.targetPointCount,
            backgroundCurvePoints.length,
            chart.visibleReadUnits,
            chart.visibleTargetReadUnits,
            chart.visibleControlXs,
            chart.visibleDrumTemp,
            chart.visibleHeatPower,
            chart.visibleFanSpeed,
            reviewHeatSet,
            heatTarget,
            controlChanges,
            chart.visibleTargetXs,
            chart.visibleTargetDrum,
            chart.visibleTargetHeater,
            chart.visibleTargetFan,
            charged,
            eventMarkers,
            reviewChartTurningPoints,
            turningPoints,
            phaseSegments,
        ],
    );
};
