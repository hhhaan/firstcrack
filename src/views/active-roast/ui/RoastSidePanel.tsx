import { PHASE_COLORS } from '@features/active-roast/lib/colors';
import { fcButtonStage, nextFcMark } from '@features/active-roast/lib/constants';
import { effectiveCustomShortcuts } from '@features/active-roast/lib/event-buttons';
import {
    isReviewDeletableEvent,
    isReviewEditableEvent,
    reviewMarkToAdd,
} from '@features/active-roast/lib/review-record-events';
import type { RoastAlertKind } from '@features/active-roast/lib/roastAlerts';
import { formatTemp, tempUnitLabel, toDisplayTemp } from '@features/active-roast/lib/temperature';
import { type TemperatureUnit, useRoastSettings } from '@features/active-roast/model/settings';
import { useCurveStyles } from '@features/active-roast/model/useCurveStyles';
import { isRoastEventMarkEnabled } from '@features/active-roast/model/useRoastKeyboardShortcuts';
import { type RoastLogEditOptions, RoastLogEntryEditor } from '@features/active-roast/ui/RoastLogEntryEditor';
import { endRoastLabel, markDropLabel, roastEventLabel, roastReadyLabel } from '@shared/i18n/roast-event-label';
import { formatElapsed } from '@shared/lib/format';
import { isCommitEnter } from '@shared/lib/ime';
import { useShortcutStore } from '@shared/store/keyboard-shortcuts';
import type { LogEntry } from '@shared/types/roast';
import { Play, Square } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { RoastLogDisplayEntry, TargetDeltaResult } from '../lib/display-derivatives';
import { EventButtons } from './EventButtons';
import { RoastAlertBanner } from './RoastAlertBanner';
import type { ReferenceRoastLog } from './RoastLogViewer';
import { RoastSidePanelLayout } from './RoastSidePanelLayout';

const READING_FIGURE =
    "font-inconsolata font-medium tabular-nums leading-none [font-feature-settings:'kern'_1,'tnum'_1,'lnum'_1,'zero'_0]";

const formatProbe = (celsius: number | null, unit: TemperatureUnit) =>
    celsius == null ? '—' : toDisplayTemp(celsius, unit).toFixed(1);

const formatSigned = (value: number) => `${value <= -0.05 ? '−' : '+'}${Math.abs(value).toFixed(1)}`;

const MetricColumn = ({
    metric,
    testId,
    label,
    value,
    // detailLabel,
    // detail,
    color,
    className = '',
}: {
    metric?: string;
    testId?: string;
    label: string;
    value: string;
    // detailLabel?: string;
    // detail?: string;
    color: string;
    className?: string;
}) => (
    <div
        data-roast-metric={metric}
        data-testid={testId}
        className={`flex min-w-0 flex-col items-end gap-1 text-right ${className}`}
    >
        <div className="text-[10px] font-medium leading-none text-muted">{label}</div>
        <div className={`${READING_FIGURE} ${metric === 'Time' ? 'text-[34px]' : 'text-[36px]'}`} style={{ color }}>
            {value}
        </div>
        {/*{detailLabel != null && (
            <>
                <div className="mt-1.5 text-[11px] font-medium leading-none text-muted">{detailLabel}</div>
                <div className={`${READING_FIGURE} text-[22px]`} style={{ color }}>
                    {detail}
                </div>
            </>
        )} */}
    </div>
);

const SummaryCell = ({
    testId,
    label,
    value,
    color,
    pill,
    prominent = false,
    compact = false,
}: {
    testId?: string;
    label: string;
    value: string;
    color?: string;
    /** Background and text classes that carry a status. */
    pill?: string;
    prominent?: boolean;
    compact?: boolean;
}) => (
    <div data-testid={testId} className="flex min-w-0 flex-col items-end gap-1 text-right odd:last:col-span-2">
        <span
            className={`flex min-h-[22px] items-end justify-end font-medium leading-none text-muted ${label.startsWith('Δ') ? 'text-[11px]' : 'text-[10px]'}`}
        >
            {label}
        </span>
        <span
            className={`${READING_FIGURE} whitespace-nowrap ${
                prominent
                    ? compact
                        ? 'text-[22px] @min-[232px]/readings:text-[28px]'
                        : 'text-[28px] @min-[232px]/readings:text-[32px]'
                    : 'text-[22px]'
            } ${pill ? `rounded-full px-2 py-1 ${pill}` : ''}`}
            style={{ color }}
        >
            {value}
        </span>
    </div>
);

const TARGET_DELTA_PILL: Record<TargetDeltaResult['status'], string> = {
    within: 'bg-success-bg text-success-text',
    over: 'bg-danger-bg text-danger-text',
    under: 'bg-surface text-secondary',
};

interface RoastSidePanelProps {
    rawBT: number | null;
    rawET: number | null;
    displayRoR: string;
    timeStr: string;
    unit: TemperatureUnit;
    /** machine lifecycle phase (preheating/standby/roasting/ended) — control buttons */
    phase: string;
    readFeedback?: ReactNode;
    readingsStale?: boolean;
    charged: boolean;
    roastEnded: boolean;
    // deltaBT: string | null;
    // deltaET: string | null;
    targetDelta: TargetDeltaResult | null;
    activeAlerts: RoastAlertKind[];
    dtrPct: number | null;
    devTimeStr: string;
    logEntries: LogEntry[];
    pressedButtons: Set<string>;
    roastLogDisplayEntries: RoastLogDisplayEntry[];
    referenceLog?: ReferenceRoastLog;
    /** Machine whose control names and units label the live log. */
    machineId?: string | null;
    noteInput: string;
    onNoteChange: (value: string) => void;
    onNoteSubmit: () => void;
    onMarkEvent: (event: string, note: string, pressKey?: string) => void;
    onAddEvent?: (event: string, timeSec: number, tempC?: number) => void;
    onHandleDrop: () => void;
    onRemoveLogEntry: (id: string) => void;
    logEditOptions?: RoastLogEditOptions;
    onEnterStandby: () => void;
    onManualCharge: () => void;
    /** The shared return/charge slot ignores repeats for a few seconds. */
    chargeLocked?: boolean;
    /** Saved curve is on screen. The charge slot returns to the wait chart instead of charging. */
    reviewing?: boolean;
    onDismissReview?: () => void;
    reviewSaveError?: string | null;
    onEndRoast: () => void;
    /** Pro BBP cooldown — null when inactive or plan-gated */
    bbpTimer: string | null;
    /** End→Charge wait. First-batch preheat is not this. */
    bbpChargeWait: boolean;
}

export const RoastSidePanel = ({
    rawBT,
    rawET,
    displayRoR,
    timeStr,
    unit,
    phase,
    readFeedback,
    readingsStale = false,
    charged,
    roastEnded,
    // deltaBT,
    // deltaET,
    targetDelta,
    activeAlerts,
    dtrPct,
    devTimeStr,
    logEntries,
    pressedButtons,
    roastLogDisplayEntries,
    referenceLog,
    machineId,
    noteInput,
    onNoteChange,
    onNoteSubmit,
    onMarkEvent,
    onAddEvent,
    onHandleDrop,
    onRemoveLogEntry,
    logEditOptions,
    onEnterStandby,
    onManualCharge,
    chargeLocked = false,
    reviewing = false,
    onDismissReview,
    reviewSaveError,
    onEndRoast,
    bbpTimer,
    bbpChargeWait,
}: RoastSidePanelProps) => {
    'use memo';
    const { t } = useTranslation();
    const { eventButtons, hiddenReadings } = useRoastSettings();
    const compactDevelopment = devTimeStr.length > 5;
    const showStartDev = dtrPct != null || (devTimeStr !== '' && devTimeStr !== '—');
    const summaryCells: {
        id: string;
        testId?: string;
        label: string;
        value: string;
        color?: string;
        pill?: string;
        prominent?: boolean;
        compact?: boolean;
    }[] = [];
    if (showStartDev) {
        summaryCells.push(
            {
                id: 'dtr',
                testId: 'dtr-row',
                prominent: true,
                label: 'DTR',
                value: dtrPct != null ? `${dtrPct}%` : '—',
                color: PHASE_COLORS.development,
            },
            {
                id: 'dev',
                testId: 'dev-row',
                prominent: true,
                label: 'Dev',
                value: devTimeStr,
                color: PHASE_COLORS.development,
            },
        );
    }
    if (targetDelta != null) {
        summaryCells.push({
            id: 'target-delta',
            testId: 'target-delta',
            prominent: true,
            compact: true,
            label: 'Δ Target',
            value: formatSigned(targetDelta.deltaDisplay),
            pill: TARGET_DELTA_PILL[targetDelta.status],
        });
    }
    if (bbpTimer != null) {
        summaryCells.push({
            id: 'bbp',
            testId: 'bbp-timer',
            label: t('activeRoast.sidebar.bbp'),
            value: bbpTimer,
            color: 'var(--color-primary)',
        });
    }
    const canMark = isRoastEventMarkEnabled(phase);
    const marksEnabled = reviewing ? Boolean(onAddEvent && logEditOptions) : canMark;
    const [eventDraft, setEventDraft] = useState<LogEntry | null>(null);
    const requestMark = (event: string, note: string, pressKey: string) => {
        if (!marksEnabled) return;
        if (!reviewing) {
            onMarkEvent(event, note, pressKey);
            return;
        }
        const next = reviewMarkToAdd(logEntries, event);
        if (!next) return;
        setEventDraft({
            id: crypto.randomUUID(),
            event: next,
            time: formatElapsed(logEditOptions?.maxTimeSec ?? 0),
            timeSec: logEditOptions?.maxTimeSec ?? 0,
            temp: '',
            tempC: null,
            note: '',
        });
    };
    const chargeWait = bbpChargeWait && !charged && !roastEnded;
    const hideRoastClock = chargeWait || (roastEnded && bbpTimer != null);
    // BBP charge wait: some roasters fire the burner when the falling BT RoR crosses a value.
    const showRoR = charged || chargeWait;
    const endDisabled = reviewing || (!charged && !roastEnded);
    const curves = useCurveStyles();
    const visibleSummaryCells = summaryCells.filter((cell) => !hiddenReadings.includes(cell.id));
    const readings = [
        {
            id: 'et',
            metric: 'ET',
            label: `ET (${tempUnitLabel(unit)})`,
            value: formatProbe(rawET, unit),
            narrowValue: formatTemp(rawET, unit),
            color: curves.et.current.color,
            available: true,
        },
        {
            id: 'bt',
            metric: 'BT',
            label: 'BT',
            value: formatProbe(rawBT, unit),
            narrowValue: formatTemp(rawBT, unit),
            color: curves.bt.current.color,
            available: true,
        },
        {
            id: 'ror',
            metric: 'RoR',
            label: 'RoR',
            value: displayRoR,
            narrowValue: displayRoR,
            color: curves.ror.current.color,
            available: showRoR,
        },
        {
            id: 'time',
            metric: 'Time',
            label: 'Time',
            value: timeStr,
            narrowValue: timeStr,
            color: 'var(--color-primary)',
            available: !hideRoastClock,
        },
    ].filter((reading) => reading.available && !hiddenReadings.includes(reading.id));
    const defaultReadingLayout = !['et', 'bt', 'ror', 'time'].some((id) => hiddenReadings.includes(id));
    const fcMark = nextFcMark(logEntries);
    const fcStage = fcButtonStage(logEntries);
    const shortcutBindings = useShortcutStore((state) => state.bindings);
    const customShortcuts = effectiveCustomShortcuts(eventButtons.custom, Object.values(shortcutBindings).flat());
    const customShortcutById = new Map(eventButtons.custom.map((item, index) => [item.id, customShortcuts[index]]));

    return (
        <RoastSidePanelLayout
            roastLogDisplayEntries={roastLogDisplayEntries}
            referenceLog={referenceLog}
            machineId={machineId}
            readingsAtTop={readings.length > 0 && activeAlerts.length === 0}
            onRemoveLogEntry={onRemoveLogEntry}
            logEditOptions={logEditOptions}
            deletableEvent={reviewing ? isReviewDeletableEvent : undefined}
            editableEvent={reviewing ? isReviewEditableEvent : undefined}
            actions={
                <>
                    {/* Rows that come and go sit on top: the group is pinned to the bottom, so nothing below moves. */}
                    {phase === 'preheating' && !chargeWait && (
                        <button
                            data-testid="roast-ready"
                            onClick={onEnterStandby}
                            className="flex shrink-0 items-center justify-center gap-1 py-2 rounded-md border-none text-xs font-semibold cursor-pointer"
                            style={{ background: PHASE_COLORS.readyBg, color: PHASE_COLORS.ready }}
                            type="button"
                        >
                            <Play size={12} />
                            {roastReadyLabel()}
                        </button>
                    )}
                    {(phase === 'standby' || chargeWait) &&
                        (reviewing ? (
                            <button
                                data-testid="return-to-charge-wait"
                                onClick={onDismissReview}
                                disabled={chargeLocked}
                                className={`flex shrink-0 items-center justify-center gap-1 rounded-md border border-border bg-main-bg px-2 py-2 text-xs font-semibold text-primary ${
                                    chargeLocked ? 'cursor-default opacity-60' : 'cursor-pointer'
                                }`}
                                type="button"
                            >
                                {t('activeRoast.review.return')}
                            </button>
                        ) : (
                            <button
                                data-testid="roast-charge"
                                onClick={onManualCharge}
                                disabled={chargeLocked}
                                className={`flex shrink-0 items-center justify-center gap-1 py-2 rounded-md border-none text-xs font-semibold ${
                                    chargeLocked ? 'cursor-default opacity-60' : 'cursor-pointer'
                                }`}
                                style={{ background: 'oklch(0.86 0.11 155)', color: 'oklch(0.4 0.16 155)' }}
                                type="button"
                            >
                                <Play size={12} />
                                {roastEventLabel('Charge')}
                            </button>
                        ))}
                    {reviewing && reviewSaveError && (
                        <p role="alert" className="shrink-0 text-xs text-secondary">
                            {reviewSaveError}
                        </p>
                    )}
                    {reviewing && eventDraft && logEditOptions && onAddEvent && (
                        <div
                            className="shrink-0 rounded border border-border-subtle p-2"
                            role="group"
                            aria-label={roastEventLabel(eventDraft.event)}
                        >
                            <p className="m-0 text-xs text-primary">{roastEventLabel(eventDraft.event)}</p>
                            <RoastLogEntryEditor
                                key={eventDraft.id}
                                entry={eventDraft}
                                options={{
                                    ...logEditOptions,
                                    onEditEntry: (_id, patch) => {
                                        if (patch.timeSec != null)
                                            onAddEvent(eventDraft.event, patch.timeSec, patch.tempC);
                                    },
                                }}
                                onClose={() => setEventDraft(null)}
                            />
                        </div>
                    )}
                    <div className="min-h-0 overflow-y-auto [scrollbar-width:none]">
                        <EventButtons
                            variant="sidebar"
                            logEntries={logEntries}
                            pressedButtons={pressedButtons}
                            disabled={!marksEnabled}
                            buttons={[
                                ...(eventButtons.yellow
                                    ? [
                                          {
                                              label: roastEventLabel('Yellow'),
                                              event: 'Yellow',
                                              shortcutId: 'yellow' as const,
                                              pressKey: 'Mark Yellow',
                                              disabled: reviewing && reviewMarkToAdd(logEntries, 'Yellow') == null,
                                              onClick: () =>
                                                  requestMark('Yellow', 'Color change visible', 'Mark Yellow'),
                                          },
                                      ]
                                    : []),
                                ...(eventButtons.fcStart || eventButtons.fcEnd
                                    ? [
                                          {
                                              // Start → End (half) → End (done) → clear: the third press drops both marks.
                                              label: roastEventLabel(fcStage === 0 ? 'FC Start' : 'FC End'),
                                              event: fcMark.event,
                                              stage: fcStage,
                                              shortcutId: 'fcStart' as const,
                                              pressKey: fcMark.pressKey,
                                              disabled: reviewing && reviewMarkToAdd(logEntries, fcMark.event) == null,
                                              onClick: () => requestMark(fcMark.event, fcMark.note, fcMark.pressKey),
                                          },
                                      ]
                                    : []),
                                ...(eventButtons.scStart
                                    ? [
                                          {
                                              label: roastEventLabel('SC Start'),
                                              event: 'SC Start',
                                              shortcutId: 'scStart' as const,
                                              pressKey: 'Mark SC Start',
                                              disabled: reviewing && reviewMarkToAdd(logEntries, 'SC Start') == null,
                                              onClick: () =>
                                                  requestMark('SC Start', 'Second crack started', 'Mark SC Start'),
                                          },
                                      ]
                                    : []),
                                ...eventButtons.custom
                                    .filter((item) => item.enabled)
                                    .map((item) => {
                                        const shortcut = customShortcutById.get(item.id);
                                        return {
                                            label: item.name,
                                            event: item.name,
                                            pressKey: item.id,
                                            ...(shortcut ? { shortcutKeys: [shortcut] } : {}),
                                            onClick: () => {
                                                requestMark(item.name, '', item.id);
                                            },
                                        };
                                    }),
                                {
                                    label: markDropLabel(),
                                    event: 'Drop',
                                    shortcutId: 'drop' as const,
                                    pressKey: 'Mark Drop',
                                    disabled: reviewing || !canMark,
                                    onClick: () => {
                                        if (reviewing || !canMark) return;
                                        onHandleDrop();
                                    },
                                },
                            ]}
                        />
                    </div>
                    <button
                        data-testid="roast-end"
                        onClick={onEndRoast}
                        disabled={endDisabled}
                        aria-label={endRoastLabel()}
                        type="button"
                        className={`flex shrink-0 items-center justify-center gap-1 py-2 rounded-md border-none text-xs font-semibold transition-colors duration-100 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary ${
                            endDisabled
                                ? 'bg-surface dark:bg-surface-elevated text-muted cursor-default'
                                : 'bg-action text-on-action hover:bg-action/85 active:bg-secondary cursor-pointer'
                        }`}
                    >
                        <Square size={12} />
                        {endRoastLabel()}
                    </button>
                </>
            }
        >
            <RoastAlertBanner alerts={activeAlerts} />
            {readings.length > 0 && (
                <div data-testid="roast-readings">
                    {readingsStale &&
                        !reviewing &&
                        readings.some((reading) => reading.id !== 'time' && reading.value !== '—') && (
                            <p role="status" className="mb-2 text-right text-[11px] text-warning">
                                {t('activeRoast.readings.lastReading')}
                            </p>
                        )}
                    <div className="flex flex-col @min-[232px]/readings:hidden">
                        {readings.map((reading, index) => (
                            <div
                                key={reading.id}
                                data-testid={reading.id === 'time' ? 'roast-time' : undefined}
                                className={`flex items-baseline justify-between ${index === 0 ? '' : 'border-t border-border-subtle'}`}
                            >
                                <div
                                    className={`text-[10px] font-medium text-muted ${reading.id === 'ror' ? '' : 'uppercase'}`}
                                >
                                    {reading.metric}
                                </div>
                                <div
                                    className={`font-inconsolata font-medium leading-[46px] whitespace-nowrap ${reading.id === 'time' ? 'text-[34px]' : 'text-[36px]'}`}
                                    style={{ color: reading.color }}
                                >
                                    {reading.narrowValue}
                                </div>
                            </div>
                        ))}
                    </div>
                    <div className="hidden grid-cols-2 gap-x-3 gap-y-4 @min-[232px]/readings:grid">
                        {readings.map((reading) => (
                            <MetricColumn
                                key={reading.id}
                                metric={reading.metric}
                                testId={reading.id === 'time' ? 'roast-time-wide' : undefined}
                                label={reading.label}
                                value={reading.value}
                                color={reading.color}
                                className={
                                    readings.length === 1
                                        ? 'col-span-2'
                                        : reading.id === 'time' && defaultReadingLayout
                                          ? 'col-start-2'
                                          : ''
                                }
                            />
                        ))}
                    </div>
                </div>
            )}
            {visibleSummaryCells.length > 0 && (
                <div
                    data-testid="roast-summary"
                    className={`grid grid-cols-2 gap-x-1 gap-y-2.5 @min-[232px]/readings:gap-x-3 ${readings.length > 0 ? 'border-t border-border-subtle pt-2.5' : ''}`}
                >
                    {visibleSummaryCells.map((cell) => (
                        <SummaryCell key={cell.id} {...cell} compact={cell.compact || compactDevelopment} />
                    ))}
                </div>
            )}
            {readFeedback}

            {/* Add Note */}
            <div className="flex flex-col gap-1.5">
                <textarea
                    value={noteInput}
                    onChange={(e) => onNoteChange(e.target.value)}
                    onKeyDown={(e) => {
                        if (isCommitEnter(e) && !e.shiftKey && noteInput.trim()) {
                            e.preventDefault();
                            onNoteSubmit();
                        }
                    }}
                    placeholder={t('activeRoast.actions.addNotePlaceholder')}
                    className="h-16 resize-none rounded border border-transparent bg-surface px-2 py-1.5 text-xs text-primary outline-none placeholder:text-muted focus-visible:border-secondary dark:bg-surface-elevated"
                />
                <button
                    onClick={onNoteSubmit}
                    disabled={!noteInput.trim()}
                    className="px-2.5 py-1.5 rounded-md border-none text-xs font-semibold bg-surface dark:bg-surface-elevated text-muted hover:text-primary disabled:opacity-40 cursor-pointer"
                    type="button"
                >
                    +
                </button>
            </div>
        </RoastSidePanelLayout>
    );
};
