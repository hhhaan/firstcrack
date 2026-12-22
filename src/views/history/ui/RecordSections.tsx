import { ROASTER_REGISTRY, useMachines } from '@entities/machine';
import { useHistoryChart } from '@entities/roast';
import { tempUnitLabel, useRoastSettings } from '@features/active-roast';
import { formatEditTime, profileHeaterBounds } from '@features/machine-control/lib/heater-events';
import { roastEventLabel } from '@shared/i18n/roast-event-label';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { Button } from '@shared/ui/Button';
import { SegmentedControl } from '@shared/ui/SegmentedControl';
import { useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useRoastRecordSave } from '../hooks/useRoastRecordSave';
import { toEventDrafts } from '../lib/record-edit';
import { sessionHeatPlan } from '../lib/record-heat';
import { recordedNotes } from '../lib/recorded-notes';
import { RecordEventsEditor } from './RecordEventsEditor';
import { RecordHeaterEditor } from './RecordHeaterEditor';

type Kind = 'event' | 'heat' | 'note';
type Filter = 'all' | Kind;
type TimelineRow = { key: string; t: number; kind: Kind; order: number; time: string; label: string; detail: string };

/** Same second: the mark first, then the heat step, then the note. */
const kindRank: Record<Kind, number> = { event: 0, heat: 1, note: 2 };

const kindDot: Record<Kind, string> = {
    event: 'bg-(--color-event-mark)',
    heat: 'bg-(--color-event-control)',
    note: 'bg-(--color-sensor-bt)',
};

const eventSec = (raw: unknown, index: number): number => {
    const row = Array.isArray(raw) ? (raw[index] as { time_sec?: unknown } | undefined) : undefined;
    return typeof row?.time_sec === 'number' ? row.time_sec : 0;
};

const cellCls = 'px-2 py-1.5 align-baseline';

/**
 * Key marks, Heat set steps and timed notes of a saved record in one time-ordered table.
 * Display only: marks and heat still save through their own dialogs; notes stay edited in the notes panel.
 */
export const RecordSections = ({
    session,
    onHoverTime,
}: {
    session: RoastSessionWithRelations;
    /** The hovered row's time, or null when the pointer leaves the table. */
    onHoverTime?: (timeSec: number | null) => void;
}) => {
    const { t } = useTranslation();
    const unit = useRoastSettings().temperatureUnit;
    const machines = useMachines((s) => s.machines);
    const heaterUnit = profileHeaterBounds(session, machines, ROASTER_REGISTRY).unit;
    const curve = useHistoryChart(session.tsv_path ?? null);
    const samples = useMemo(() => curve.points.map((point) => ({ time: point.t, bt: point.bt })), [curve.points]);
    const [open, setOpen] = useState<{
        section: 'events' | 'heat';
        session: RoastSessionWithRelations;
    } | null>(null);
    const [filter, setFilter] = useState<Filter>('all');
    const record = useRoastRecordSave(open?.session ?? session);
    const eventsBtn = useRef<HTMLButtonElement>(null);
    const heatBtn = useRef<HTMLButtonElement>(null);

    const marks = toEventDrafts(session.events, unit);
    const heat = sessionHeatPlan(session, curve.points);
    const notes = recordedNotes(session.events);
    const readOnlyTitle = record.canWrite ? undefined : t('history.edit.readOnly');

    const rows: TimelineRow[] = [
        ...marks.map((m, i) => ({
            key: `event-${m.index}`,
            t: eventSec(session.events, m.index),
            kind: 'event' as const,
            order: i,
            time: m.time,
            label: roastEventLabel(m.type),
            detail: m.temp ? `${m.temp}${tempUnitLabel(unit)}` : '—',
        })),
        ...heat.events.map((e, i) => ({
            key: `heat-${i}-${e.t}`,
            t: e.t,
            kind: 'heat' as const,
            order: i,
            time: formatEditTime(e.t),
            label: `${e.heater}${heaterUnit}`,
            detail: '',
        })),
        ...notes.map((n, i) => ({
            key: `note-${n.id ?? n.index}`,
            t: n.timeSec,
            kind: 'note' as const,
            order: i,
            time: n.time,
            label: n.comment,
            detail: '',
        })),
    ].sort((a, b) => a.t - b.t || kindRank[a.kind] - kindRank[b.kind] || a.order - b.order);

    const kindLabel: Record<Kind, string> = {
        event: t('history.timeline.events'),
        heat: t('history.timeline.heat'),
        note: t('history.timeline.notes'),
    };
    const count = (kind: Kind) => rows.filter((row) => row.kind === kind).length;
    const shown = filter === 'all' ? rows : rows.filter((row) => row.kind === filter);

    const close = () => {
        const back = open?.section === 'heat' ? heatBtn.current : eventsBtn.current;
        setOpen(null);
        requestAnimationFrame(() => back?.focus());
    };

    const canEditEvents = record.canWrite && !record.isPending && marks.length > 0 && !curve.isLoading;
    const canEditHeat = record.canWrite && !record.isPending && !curve.isLoading;
    const canOpen: Record<Kind, boolean> = { event: canEditEvents, heat: canEditHeat, note: record.canWrite };
    /** A mark or heat row opens its editor; a note row jumps to the notes panel. */
    const openRow = (kind: Kind) => {
        if (!canOpen[kind]) return;
        if (kind === 'note') document.querySelector<HTMLInputElement>('[data-testid="history-note-add"]')?.focus();
        else setOpen({ section: kind === 'event' ? 'events' : 'heat', session });
    };

    return (
        <section
            data-testid="history-record-timeline"
            aria-label={t('history.timeline.label')}
            className="flex max-h-full min-h-0 min-w-0 flex-col"
        >
            <div className="mb-2 flex shrink-0 flex-wrap items-center justify-between gap-2">
                <SegmentedControl<Filter>
                    aria-label={t('history.timeline.label')}
                    value={filter}
                    onValueChange={(value) => value && setFilter(value)}
                    options={[
                        { value: 'all' as const, label: `${t('history.timeline.all')} ${rows.length}` },
                        // A kind with no rows has nothing to filter to.
                        ...(['event', 'heat', 'note'] as const)
                            .filter((kind) => count(kind) > 0)
                            .map((kind) => ({ value: kind, label: `${kindLabel[kind]} ${count(kind)}` })),
                    ]}
                />
                <div className="flex flex-wrap items-center gap-2">
                    {heat.source && (
                        <span className="text-[11px] font-medium text-muted">
                            {t(
                                heat.source === 'session'
                                    ? 'heaterEventsEditor.sourceSession'
                                    : 'heaterEventsEditor.sourceTsv',
                            )}
                        </span>
                    )}
                    <Button
                        ref={eventsBtn}
                        data-testid="history-edit-events"
                        variant="outline"
                        size="sm"
                        disabled={!canEditEvents}
                        title={readOnlyTitle}
                        onClick={() => setOpen({ section: 'events', session })}
                    >
                        {t('history.edit.editEvents')}
                    </Button>
                    <Button
                        ref={heatBtn}
                        data-testid="history-edit-heat"
                        variant="outline"
                        size="sm"
                        disabled={!canEditHeat}
                        title={readOnlyTitle}
                        onClick={() => setOpen({ section: 'heat', session })}
                    >
                        {t('history.edit.editHeat')}
                    </Button>
                </div>
            </div>
            <div className="max-h-80 min-h-0 overflow-y-auto rounded-xl border border-border-subtle @min-[1100px]:max-h-none">
                {/* Time, then what happened with its value beside it: no wide gap between a mark and its temperature. */}
                <table className="w-full table-fixed border-collapse text-[13px]">
                    <colgroup>
                        <col className="w-16" />
                        <col />
                    </colgroup>
                    <thead className="sr-only">
                        <tr>
                            <th scope="col">{t('history.edit.time')}</th>
                            <th scope="col">{t('history.timeline.label')}</th>
                        </tr>
                    </thead>
                    <tbody onMouseLeave={() => onHoverTime?.(null)}>
                        {shown.map((row) => (
                            <tr
                                key={row.key}
                                data-kind={row.kind}
                                onMouseEnter={() => onHoverTime?.(row.t)}
                                onClick={() => openRow(row.kind)}
                                className={`border-t border-border-subtle first:border-t-0 hover:bg-surface-elevated ${canOpen[row.kind] ? 'cursor-pointer' : ''}`}
                            >
                                <td className={`${cellCls} text-xs text-secondary`}>{row.time}</td>
                                <td
                                    className={`${cellCls} truncate`}
                                    title={row.kind === 'note' ? row.label : undefined}
                                >
                                    <span
                                        aria-hidden="true"
                                        className={`me-2 inline-block size-1.5 rounded-sm align-middle ${kindDot[row.kind]}`}
                                    />
                                    {row.kind === 'heat' && (
                                        <span className="me-1.5 text-secondary">{kindLabel.heat}</span>
                                    )}
                                    <span
                                        className={row.kind === 'event' ? 'font-medium text-primary' : 'text-primary'}
                                    >
                                        {row.label}
                                    </span>
                                    {row.detail && <span className="ms-2 text-xs text-muted">{row.detail}</span>}
                                </td>
                            </tr>
                        ))}
                    </tbody>
                </table>
                {curve.isLoading && (
                    <p className="m-0 border-t border-border-subtle px-2 py-1.5 text-[13px] text-muted" role="status">
                        {t('history.expanded.chartLoading')}
                    </p>
                )}
                {shown.length === 0 && !curve.isLoading && (
                    <p className="m-0 px-2 py-3 text-[13px] text-muted">
                        {t(filter === 'heat' ? 'history.edit.noHeat' : 'history.edit.noEvents')}
                    </p>
                )}
            </div>

            {open?.section === 'events' && (
                <RecordEventsEditor
                    events={open.session.events}
                    unit={unit}
                    samples={samples}
                    onSave={record.saveEvents}
                    errorText={record.errorText}
                    onClose={close}
                />
            )}
            {open?.section === 'heat' && (
                <RecordHeaterEditor
                    session={open.session}
                    points={curve.points}
                    unit={unit}
                    onSave={record.saveHeater}
                    errorText={record.errorText}
                    onClose={close}
                />
            )}
        </section>
    );
};
