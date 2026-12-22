import { ROASTER_REGISTRY, useMachines } from '@entities/machine';
import { useBbpCurve, useHistoryChart } from '@entities/roast';
import { resolveSourceSession, useResolvedProfileCurve, useRoastProfiles } from '@entities/roast-profile';
import {
    computePhaseSegments,
    formatTemp,
    type TemperatureUnit,
    toDisplayRoR,
    toDisplayTemp,
    useRoastingStore,
    useRoastSettings,
} from '@features/active-roast';
import {
    referenceCurveFromPoints,
    referenceHasControls,
    toDisplayReferenceCurve,
} from '@features/active-roast/lib/reference-curve';
import { savedChartControls } from '@features/active-roast/lib/saved-chart-controls';
import { savedControlsVisible } from '@features/active-roast/lib/saved-chart-presentation';
import {
    parseStoredRoastEvents,
    storedEventsToControlChanges,
    storedEventsToLogEntries,
    storedEventsToMarkers,
} from '@features/active-roast/lib/serialize-roast-events';
import { manualNotesToControlChanges, virtualControlLinesAllowed } from '@features/active-roast/lib/virtual-controls';
import { RoastTempChart, type RoastTempChartHandle } from '@features/active-roast/ui/RoastTempChart';
import { SavedCurveLegend } from '@features/active-roast/ui/SavedCurveLegend';
import { profileHeaterBounds } from '@features/machine-control/lib/heater-events';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { formatDuration } from '@shared/lib/format';
import { sessionRoastMetrics } from '@shared/lib/roast-delta';
import type { TsvPoint } from '@shared/lib/tsv';
import { useThemeStore } from '@shared/store/theme';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { Button } from '@shared/ui/Button';
import { SurfaceButton } from '@shared/ui/SurfaceButton';
import { savedRoastCurve, savedRoastEvents } from '@widgets/saved-roast-curve';
import { ChartNoAxesCombined, Check, FileDown } from 'lucide-react';
import { type Ref, useCallback, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { useHistoryPdfExport } from '../hooks/useHistoryPdfExport';
import {
    curveStatusKey,
    historyPrintTempBounds,
    historyTargetVisible,
    historyXView,
    mergedBbpRange,
    orNull,
    profileForSession,
    referenceStatusKey,
    roastChartStatusKey,
} from '../lib/session-chart-view';
import { canShareRoast } from '../lib/share-card-data';
import { HistoryShareButton } from './HistoryShareButton';

function ChartMeta({
    session,
    unit,
    bbpStatus,
    roastStatus,
    referenceStatus,
    hasPoints,
}: {
    session: RoastSessionWithRelations;
    unit: TemperatureUnit;
    bbpStatus: string | null;
    roastStatus: string | null;
    referenceStatus: { name: string; key: string } | null;
    hasPoints: boolean;
}) {
    const { t } = useTranslation();
    const showBbp = session.bbp_seconds != null || Boolean(session.bbp_tsv_path);
    const showCharge = session.charge_temp_celsius != null;
    const showRoast = Boolean(roastStatus) && hasPoints;
    if (!showBbp && !showCharge && !showRoast && !referenceStatus) return null;
    return (
        <div className="flex flex-wrap gap-x-4 gap-y-1 text-[11px] text-muted">
            {showBbp && (
                <span>
                    {t('bbp.duration')}: {formatDuration(session.bbp_seconds)}
                </span>
            )}
            {showCharge && (
                <span>
                    {t('bbp.chargeTemp')}: {formatTemp(session.charge_temp_celsius, unit)}
                </span>
            )}
            {bbpStatus && session.bbp_tsv_path && <output>{t(bbpStatus)}</output>}
            {showRoast && roastStatus && <output>{t(roastStatus)}</output>}
            {referenceStatus && (
                <output>
                    {referenceStatus.name} · {t(referenceStatus.key)}
                </output>
            )}
        </div>
    );
}

// Temporarily hidden under the history chart.
// function PhaseShare({ phases }: { phases: PhaseSegment[] }) {
//     const { t } = useTranslation();
//     if (phases.length <= 1) return null;
//     return (
//         <div className="mt-4 border-t border-border-subtle pt-4">
//             <div aria-hidden="true" className="mb-3 flex h-1.5 gap-0.5 overflow-hidden rounded-full">
//                 {phases.map((phase) => (
//                     <span key={phase.name} style={{ flex: phase.durationSec, backgroundColor: phase.color }} />
//                 ))}
//             </div>
//             <div className="grid gap-3" style={{ gridTemplateColumns: `repeat(${phases.length}, minmax(0, 1fr))` }}>
//                 {phases.map((phase) => (
//                     <div key={phase.name} className="min-w-0">
//                         <div className="mb-1 text-[11px] text-muted">{t(`history.compare.phase${phase.name}`)}</div>
//                         <div className="flex flex-wrap items-baseline gap-x-2 text-[13px] text-primary">
//                             {formatDuration(phase.durationSec)}
//                             <span className="text-[11px] text-muted">{phase.pct}%</span>
//                         </div>
//                     </div>
//                 ))}
//             </div>
//         </div>
//     );
// }

/** Room between the temperature plot and the machine band (live chart: 3%). About 20px at the base height. */
const HISTORY_CONTROL_GAP_PCT = 3.5;

/** Lets a sibling point at a moment on the curve: a thin vertical line at that time, or none. */
export type HistoryChartGuide = { show: (timeSec: number | null) => void };

export function HistorySessionChart({
    session,
    exportContainer,
    guideRef,
}: {
    session: RoastSessionWithRelations;
    exportContainer: HTMLElement | null;
    guideRef?: Ref<HistoryChartGuide>;
}) {
    const { t } = useTranslation();
    const settings = useRoastSettings();
    const {
        temperatureUnit: unit,
        showTargetCurve,
        showProfileBt,
        showProfileEt,
        showProfileRor,
        showProfileEtRor,
        recordVirtualControls,
    } = settings;
    const [joinBbp, setJoinBbp] = useState(true);
    const resolvedTheme = useThemeStore((state) => state.resolvedTheme);
    const roast = useHistoryChart(orNull(session.tsv_path));
    const bbp = useBbpCurve(session.user_id, session.id, session.bbp_tsv_path);
    const { data: profiles = EMPTY_ARRAY } = useRoastProfiles(session.user_id);
    const profile = profileForSession(profiles, session);
    const source = resolveSourceSession(profile?.source_session);
    const { points: profileCurvePoints, source: targetSource } = useResolvedProfileCurve(profile);
    const targetBbp = useBbpCurve(session.user_id, orNull(profile?.source_session_id), source?.bbp_tsv_path);
    const hasBbpSource = Boolean(session.bbp_tsv_path || source?.bbp_tsv_path);
    const hasBbpData =
        (!bbp.isLoading && !bbp.isError && Boolean(bbp.data?.length)) ||
        (!targetBbp.isLoading && !targetBbp.isError && Boolean(targetBbp.data?.length));
    const actual = useMemo(
        () =>
            savedRoastCurve({
                points: roast.isError ? [] : roast.points,
                record: session,
                bbp: joinBbp
                    ? { points: bbp.isError ? [] : (bbp.data ?? []), seconds: session.bbp_seconds }
                    : undefined,
                editedHeat: true,
            }),
        [roast.points, roast.isError, session, bbp.data, bbp.isError, joinBbp],
    );
    // A recorded reference is drawn to its End/Drop mark; a synthetic one has no record behind it.
    // On screen the reference is measured only; the PDF historically fitted a synthetic one too.
    const targetCurve = useCallback(
        (points: TsvPoint[]) =>
            savedRoastCurve({
                points,
                record: targetSource === 'session' && source ? source : null,
                bbp: joinBbp
                    ? { points: targetBbp.isError ? [] : (targetBbp.data ?? []), seconds: source?.bbp_seconds }
                    : undefined,
            }),
        [targetSource, source, joinBbp, targetBbp.isError, targetBbp.data],
    );
    const target = useMemo(
        () => targetCurve(targetSource === 'synthetic' ? [] : profileCurvePoints),
        [targetCurve, targetSource, profileCurvePoints],
    );
    const printTarget = useMemo(() => targetCurve(profileCurvePoints).points, [targetCurve, profileCurvePoints]);
    const machines = useMachines((s) => s.machines);
    const heaterUnit = profileHeaterBounds(session, machines, ROASTER_REGISTRY).unit;
    const storedEvents = useMemo(() => parseStoredRoastEvents(session.events), [session.events]);
    const eventMarkers = useMemo(() => {
        void resolvedTheme;
        return storedEventsToMarkers(savedRoastEvents(session, heaterUnit), unit);
    }, [session, heaterUnit, unit, resolvedTheme]);
    const { points } = actual;
    const phases = useMemo(
        () =>
            computePhaseSegments(
                storedEventsToLogEntries(storedEvents, unit),
                sessionRoastMetrics(session).roastDurationSec ?? 0,
                true,
            ),
        [storedEvents, unit, session],
    );
    const referenceCurve = useMemo(() => referenceCurveFromPoints(target.points), [target.points]);
    const displayedTarget = useMemo(() => toDisplayReferenceCurve(referenceCurve, unit), [referenceCurve, unit]);
    const targetVisible = historyTargetVisible(showTargetCurve, target.points.length);
    const printTempBounds = historyPrintTempBounds(
        points,
        printTarget,
        historyTargetVisible(showTargetCurve, printTarget.length) ? { bt: showProfileBt, et: showProfileEt } : null,
        settings.tempMinC,
        settings.tempMaxC,
    );
    const referenceControls = referenceHasControls(referenceCurve);
    const { heatSet } = actual;
    const { controlData } = savedChartControls({
        changes: [
            ...storedEventsToControlChanges(storedEvents),
            ...(recordVirtualControls && virtualControlLinesAllowed(session.machine_roaster_key)
                ? manualNotesToControlChanges(
                      storedEvents.map((event) => ({
                          event: event.type,
                          timeSec: event.time_sec,
                          gas: event.gas,
                          airflow: event.airflow,
                          drum: event.drum,
                      })),
                  )
                : []),
        ],
        points,
        heatSet,
        heatSetUnit: heaterUnit,
        referenceControls,
        displayedTarget,
    });
    const showControlBand = savedControlsVisible(controlData, settings, targetVisible);
    const bbpRange = mergedBbpRange(actual.bbpRange, target.bbpRange);
    const xView = historyXView({
        bbpStart: bbpRange?.start,
        durationSec: session.duration_seconds,
        lastT: points[points.length - 1]?.t,
        targetT: target.points[target.points.length - 1]?.t,
    });
    const bbpStatus = curveStatusKey({
        isLoading: bbp.isLoading,
        isError: bbp.isError,
        empty: !bbp.data?.length,
    });
    const roastStatus = roastChartStatusKey(roast.isLoading, roast.isError);
    const referenceStatus = referenceStatusKey(orNull(profile?.name), targetBbp.isLoading, targetBbp.isError);
    const chartRef = useRef<RoastTempChartHandle>(null);
    const [guideX, setGuideX] = useState<number | null>(null);
    useImperativeHandle(
        guideRef,
        () => ({ show: (timeSec) => setGuideX(timeSec == null ? null : (chartRef.current?.timeToX(timeSec) ?? null)) }),
        [],
    );
    // 로스팅 중 PDF 비활성화는 임시. 나중에 변경 예정.
    const roasting = useRoastingStore((s) => s.phase === 'roasting');
    const { canExport, onExportPdf } = useHistoryPdfExport({
        session,
        chartRef,
        canCapture: points.length > 0,
        roasting,
    });
    // Tall enough to read the curve without the live screen's crowding; the machine band adds its own room.
    const baseHeight = showControlBand ? 580 : 460;
    const [slot, setSlot] = useState<HTMLDivElement | null>(null);
    const [slotHeight, setSlotHeight] = useState(0);
    useEffect(() => {
        if (!slot) return;
        const observer = new ResizeObserver((entries) => {
            const next = entries[0]?.contentRect.height;
            if (next) setSlotHeight(Math.round(next));
        });
        observer.observe(slot);
        return () => observer.disconnect();
    }, [slot]);
    const bbpToggle = hasBbpSource && (
        <SurfaceButton
            aria-pressed={joinBbp}
            disabled={!hasBbpData}
            onClick={() => setJoinBbp((shown) => !shown)}
            icon={joinBbp && <Check size={14} strokeWidth={2} aria-hidden="true" />}
        >
            {t('history.showBbp')}
        </SurfaceButton>
    );

    return (
        <section
            className="flex min-w-0 flex-col overflow-hidden rounded-2xl border border-border-subtle bg-(--color-roast-bg) px-5 pt-5 pb-4"
            aria-label={t('history.compare.tempAndRor')}
        >
            <div className="mb-3 flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
                <ChartMeta
                    session={session}
                    unit={unit}
                    bbpStatus={bbpStatus}
                    roastStatus={roastStatus}
                    referenceStatus={referenceStatus}
                    hasPoints={points.length > 0}
                />
                {exportContainer &&
                    createPortal(
                        <>
                            {bbpToggle}
                            <Button
                                data-testid="history-export-pdf"
                                variant="outline"
                                size="sm"
                                onClick={() => void onExportPdf()}
                                disabled={!canExport}
                                icon={<FileDown size={14} strokeWidth={2} aria-hidden="true" />}
                            >
                                {t('history.exportPdf')}
                            </Button>
                            <HistoryShareButton
                                session={session}
                                points={points}
                                disabled={!canShareRoast(session, points) || roasting}
                            />
                        </>,
                        exportContainer,
                    )}
                <div className="ms-auto flex min-w-0 flex-wrap items-center justify-end gap-x-6 gap-y-3">
                    <SavedCurveLegend
                        points={points}
                        settings={settings}
                        showTarget={
                            targetVisible &&
                            (showProfileBt ||
                                (showProfileEt && target.points.some((p) => p.et != null)) ||
                                (showProfileRor && target.points.some((p) => p.ror != null)) ||
                                (showProfileEtRor && displayedTarget.rorEt.some((value) => value != null)))
                        }
                        profileName={profile?.name || t('history.table.profile')}
                    />
                    {!exportContainer && bbpToggle}
                </div>
            </div>
            {points.length > 0 && (
                <div ref={setSlot} className="relative flex-1" style={{ minHeight: baseHeight }}>
                    <div className="absolute inset-0">
                        <RoastTempChart
                            ref={chartRef}
                            showTooltip={false}
                            xs={points.map((p) => p.t)}
                            btActual={points.map((p) => toDisplayTemp(p.bt, unit))}
                            etActual={points.map((p) => (p.et == null ? null : toDisplayTemp(p.et, unit)))}
                            rorActual={points.map((p) => (p.ror == null ? null : toDisplayRoR(p.ror, unit)))}
                            rorEtActual={points.map((p) => (p.rorEt == null ? null : toDisplayRoR(p.rorEt, unit)))}
                            targetXs={displayedTarget.xs}
                            targetBt={displayedTarget.bt}
                            targetEt={displayedTarget.et}
                            targetRor={displayedTarget.ror}
                            targetEtRor={displayedTarget.rorEt}
                            showTargetCurve={targetVisible}
                            currentTimeSec={0}
                            eventMarkers={eventMarkers}
                            machineId={session.machine_id}
                            xViewMin={xView.min}
                            xViewMax={xView.max}
                            showControlTailLabels={false}
                            bbpRange={bbpRange}
                            controlData={showControlBand ? controlData : undefined}
                            printControlData={controlData}
                            printTempBounds={printTempBounds}
                            phaseSegments={settings.showPhaseBar ? phases : []}
                            height={Math.max(baseHeight, slotHeight)}
                            controlGapPct={HISTORY_CONTROL_GAP_PCT}
                        />
                    </div>
                    {guideX != null && (
                        <div
                            data-testid="history-chart-guide"
                            aria-hidden="true"
                            className="pointer-events-none absolute inset-y-0 w-px bg-primary/50"
                            style={{ left: guideX }}
                        />
                    )}
                </div>
            )}
            {points.length === 0 && (
                <div
                    className="flex min-h-56 flex-col items-center justify-center gap-3 text-[13px] text-muted"
                    role="status"
                >
                    <ChartNoAxesCombined size={28} strokeWidth={1} className="opacity-50" />
                    {t(roastStatus || 'history.compare.noCurveData')}
                </div>
            )}
            {/* <PhaseShare phases={phases} /> */}
        </section>
    );
}
