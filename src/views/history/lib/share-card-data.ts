import { formatTemp, type TemperatureUnit, toDisplayRoR, toDisplayTemp } from '@features/active-roast';
import { parseStoredRoastEvents } from '@features/active-roast/lib/serialize-roast-events';
import type { ShareCardData } from '@features/share-roast-image';
import { roastEventLabel } from '@shared/i18n/roast-event-label';
import { formatDuration } from '@shared/lib/format';
import { sessionRoastMetrics } from '@shared/lib/roast-delta';
import { sessionBeanName } from '@shared/lib/sessionBeanName';
import { sessionRoastTitle } from '@shared/lib/sessionRoastTitle';
import type { TsvPoint } from '@shared/lib/tsv';
import type { RoastSessionWithRelations } from '@shared/types/database.types';

const CARD_EVENTS = new Set(['Yellow', 'FC Start', 'SC Start', 'Drop']);

/** One saved roast as a share card: Charge to Drop only, without BBP or cooling. */
export const shareCardData = ({
    session,
    points,
    unit,
    curveColors,
    showEt,
    showRor,
    language,
    t,
}: {
    session: RoastSessionWithRelations;
    points: TsvPoint[];
    unit: TemperatureUnit;
    curveColors: ShareCardData['curveColors'];
    showEt: boolean;
    showRor: boolean;
    language: string;
    t: (key: string) => string;
}): ShareCardData => {
    const metrics = sessionRoastMetrics(session);
    const endSec = metrics.roastDurationSec ?? Number.POSITIVE_INFINITY;
    const events = parseStoredRoastEvents(session.events);
    // Drop is already labeled on the curve; Charge is not.
    const chargeTemp = events.find((event) => event.type === 'Charge')?.temp_c ?? session.charge_temp_celsius;
    const title = sessionRoastTitle(session)?.trim() || t('history.title');
    const bean = sessionBeanName(session)?.trim();
    const date = session.roasted_at
        ? new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(new Date(session.roasted_at))
        : null;
    return {
        title,
        headline: formatDuration(metrics.roastDurationSec),
        caption: [date, bean === title ? null : bean, session.beans?.origin, session.roast_level]
            .filter(Boolean)
            .join(' · '),
        stats: [
            { label: t('history.table.chargeTemp'), value: formatTemp(chargeTemp, unit) },
            {
                label: t('history.scorecard.devPct'),
                value: metrics.dtrPct == null ? '—' : `${metrics.dtrPct.toFixed(1)}%`,
            },
        ],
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
        curveColors,
        showEt: showEt && points.some((point) => point.et != null),
        showRor: showRor && points.some((point) => point.ror != null),
    };
};
