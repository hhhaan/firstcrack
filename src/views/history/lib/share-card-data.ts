import type { ShareCardData } from '@features/share-roast-image';
import { formatDuration } from '@shared/lib/format';
import { sessionRoastMetrics } from '@shared/lib/roast-delta';
import { sessionBeanName } from '@shared/lib/sessionBeanName';
import { sessionRoastTitle } from '@shared/lib/sessionRoastTitle';
import type { TsvPoint } from '@shared/lib/tsv';
import type { RoastSessionWithRelations } from '@shared/types/database.types';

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
    const endSec = roastDurationSec ?? Number.POSITIVE_INFINITY;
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
        points: points
            .filter((point) => point.t >= 0 && point.t <= endSec)
            .map(({ t: time, bt, et, ror }) => ({ t: time, bt, et: et ?? null, ror: ror ?? null })),
        curveColors,
        showEt: showEt && points.some((point) => point.et != null),
        showRor: showRor && points.some((point) => point.ror != null),
    };
};
