import {
    computePhaseSegments,
    formatTemp,
    type TemperatureUnit,
    tempUnitLabel,
    toDisplayRoR,
    toDisplayTemp,
} from '@features/active-roast';
import { parseStoredRoastEvents, storedEventsToLogEntries } from '@features/active-roast/lib/serialize-roast-events';
import type { ShareCardData } from '@features/share-roast-image';
import { roastEventLabel } from '@shared/i18n/roast-event-label';
import { formatDuration } from '@shared/lib/format';
import { sessionRoastMetrics } from '@shared/lib/roast-delta';
import { sessionBeanName } from '@shared/lib/sessionBeanName';
import { sessionRoastTitle } from '@shared/lib/sessionRoastTitle';
import type { TsvPoint } from '@shared/lib/tsv';
import type { RoastSessionWithRelations } from '@shared/types/database.types';

const CARD_EVENTS = new Set(['Charge', 'TP', 'Yellow', 'FC Start', 'SC Start', 'Drop']);

/** Opaque: the translucent chart fills would wash out on the dark card. */
const PHASE_COLORS: Record<string, string> = {
    Drying: 'var(--color-chart-phasebar-drying)',
    Maillard: 'var(--color-chart-phasebar-maillard)',
    Development: 'var(--color-chart-phasebar-development)',
};

/** One saved roast as a share card: Charge to Drop only, without BBP or cooling. */
export const shareCardData = ({
    session,
    points,
    unit,
    curveColors,
    language,
    t,
}: {
    session: RoastSessionWithRelations;
    points: TsvPoint[];
    unit: TemperatureUnit;
    curveColors: ShareCardData['curveColors'];
    language: string;
    t: (key: string) => string;
}): ShareCardData => {
    const metrics = sessionRoastMetrics(session);
    const endSec = metrics.roastDurationSec ?? Number.POSITIVE_INFINITY;
    const events = parseStoredRoastEvents(session.events);
    const chargeTemp = events.find((event) => event.type === 'Charge')?.temp_c ?? session.charge_temp_celsius;
    const title = sessionRoastTitle(session)?.trim() || t('history.title');
    const bean = sessionBeanName(session)?.trim();
    return {
        title,
        subtitle: [bean === title ? null : bean, session.beans?.origin, session.roast_level]
            .filter(Boolean)
            .join(' · '),
        date: session.roasted_at
            ? new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(new Date(session.roasted_at))
            : '',
        points: points
            .filter((point) => point.t >= 0 && point.t <= endSec)
            .map((point) => ({
                t: point.t,
                bt: toDisplayTemp(point.bt, unit),
                et: point.et == null ? null : toDisplayTemp(point.et, unit),
                ror: point.ror == null ? null : toDisplayRoR(point.ror, unit),
            })),
        events: events
            .filter((event) => CARD_EVENTS.has(event.type) && event.time_sec >= 0 && event.time_sec <= endSec)
            .map((event) => ({
                label: roastEventLabel(event.type),
                timeSec: event.time_sec,
                value: event.temp_c == null ? formatDuration(event.time_sec) : formatTemp(event.temp_c, unit),
            })),
        phases: computePhaseSegments(storedEventsToLogEntries(events, unit), metrics.roastDurationSec ?? 0, true).map(
            (phase) => ({
                name: t(`history.compare.phase${phase.name}`),
                startSec: phase.startSec,
                endSec: phase.endSec,
                pct: phase.pct,
                color: PHASE_COLORS[phase.name] ?? phase.color,
            }),
        ),
        stats: [
            { label: t('history.table.duration'), value: formatDuration(metrics.roastDurationSec) },
            { label: t('history.table.chargeTemp'), value: formatTemp(chargeTemp, unit) },
            { label: t('history.table.dropTemp'), value: formatTemp(session.drop_temp_celsius, unit) },
            {
                label: t('history.scorecard.devPct'),
                value: metrics.dtrPct == null ? '—' : `${metrics.dtrPct.toFixed(1)}%`,
            },
        ],
        curveColors,
        unitLabel: tempUnitLabel(unit),
    };
};
