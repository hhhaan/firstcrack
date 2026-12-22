import type { ShareCardData } from '@features/share-roast-image';
import { formatDuration } from '@shared/lib/format';
import { sessionRoastMetrics } from '@shared/lib/roast-delta';
import { sessionBeanName } from '@shared/lib/sessionBeanName';
import { sessionRoastTitle } from '@shared/lib/sessionRoastTitle';
import type { TsvPoint } from '@shared/lib/tsv';
import type { RoastSessionWithRelations } from '@shared/types/database.types';

/** Charge to Drop, the only part a share image shows. */
const sharedPoints = (session: RoastSessionWithRelations, points: TsvPoint[]): TsvPoint[] => {
    const endSec = sessionRoastMetrics(session).roastDurationSec ?? Number.POSITIVE_INFINITY;
    return points.filter((point) => point.t >= 0 && point.t <= endSec);
};

/** False when only BBP or cooling samples are loaded; the image would have no curve. */
export const canShareRoast = (session: RoastSessionWithRelations, points: TsvPoint[]): boolean =>
    sharedPoints(session, points).length > 1;

/** One saved roast as a share card: Charge to Drop only, without BBP or cooling. */
export const shareCardData = ({
    session,
    points,
    curveColors,
    showEt,
    showRor,
    language,
    t,
}: {
    session: RoastSessionWithRelations;
    points: TsvPoint[];
    curveColors: ShareCardData['curveColors'];
    showEt: boolean;
    showRor: boolean;
    language: string;
    t: (key: string) => string;
}): ShareCardData => {
    const { roastDurationSec } = sessionRoastMetrics(session);
    const shared = sharedPoints(session, points);
    const title = sessionRoastTitle(session)?.trim() || t('history.title');
    const bean = sessionBeanName(session)?.trim();
    const date = session.roasted_at
        ? new Intl.DateTimeFormat(language, { dateStyle: 'long' }).format(new Date(session.roasted_at))
        : null;
    return {
        title,
        headline: formatDuration(roastDurationSec),
        caption: [date, bean === title ? null : bean, session.beans?.origin, session.roast_level]
            .filter(Boolean)
            .join(' · '),
        points: shared.map(({ t: time, bt, et, ror }) => ({ t: time, bt, et: et ?? null, ror: ror ?? null })),
        curveColors,
        showEt: showEt && shared.some((point) => point.et != null),
        showRor: showRor && shared.some((point) => point.ror != null),
    };
};
