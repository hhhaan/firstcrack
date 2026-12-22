import { summarizeSessionEvents, useRoastProfiles } from '@entities/roast-profile';
import { formatTemp, tempUnitLabel, toDisplayTempDelta, useRoastSettings } from '@features/active-roast';
import { parseStoredRoastEvents } from '@features/active-roast/lib/serialize-roast-events';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { formatDuration } from '@shared/lib/format';
import { deltaOrNull, sessionRoastMetrics } from '@shared/lib/roast-delta';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { useTranslation } from 'react-i18next';

const signed = (d: number, body: string): string => `${d >= 0 ? '+' : '−'}${body}`;

type Row = {
    key: string;
    labelKey: string;
    actual: number | null;
    target: number | null;
    format: (v: number) => string;
    formatDelta: (d: number) => string;
};

/**
 * The roast's result numbers in one strip. With a saved profile, each row also shows the profile's value
 * and the signed difference. The difference carries no color: higher is not better or worse by itself.
 */
export const SessionResults = ({ session }: { session: RoastSessionWithRelations }) => {
    const { t } = useTranslation();
    const unit = useRoastSettings().temperatureUnit;
    const { data: profiles = EMPTY_ARRAY } = useRoastProfiles(session.user_id);
    const profile = session.profile_id ? (profiles.find((p) => p.id === session.profile_id) ?? null) : null;
    const metrics = sessionRoastMetrics(session);
    const summary = summarizeSessionEvents(parseStoredRoastEvents(session.events), session);

    const fmtTemp = (v: number) => formatTemp(v, unit);
    const fmtTempDelta = (d: number) =>
        signed(d, `${Math.abs(toDisplayTempDelta(d, unit)).toFixed(1)}${tempUnitLabel(unit)}`);
    const fmtSecDelta = (d: number) => signed(d, formatDuration(Math.abs(Math.round(d))));

    const rows: Row[] = [
        {
            key: 'chargeTemp',
            labelKey: 'history.table.chargeTemp',
            actual: summary.charge_temp_celsius,
            target: profile?.charge_temp_celsius ?? null,
            format: fmtTemp,
            formatDelta: fmtTempDelta,
        },
        {
            key: 'dropTemp',
            labelKey: 'history.table.dropTemp',
            actual: session.drop_temp_celsius,
            target: profile?.drop_temp_celsius ?? null,
            format: fmtTemp,
            formatDelta: fmtTempDelta,
        },
        {
            key: 'duration',
            labelKey: 'history.table.duration',
            actual: metrics.roastDurationSec,
            target: profile?.duration_sec ?? null,
            format: formatDuration,
            formatDelta: fmtSecDelta,
        },
        {
            key: 'devTime',
            labelKey: 'history.scorecard.devTime',
            actual: metrics.devTimeSec,
            target: profile?.dev_time_sec ?? null,
            format: formatDuration,
            formatDelta: fmtSecDelta,
        },
        {
            key: 'devPct',
            labelKey: 'history.scorecard.devPct',
            actual: metrics.dtrPct,
            target: profile?.dev_pct ?? null,
            format: (v) => `${v.toFixed(1)}%`,
            formatDelta: (d) => signed(d, `${Math.abs(d).toFixed(1)}%`),
        },
    ];

    /** A difference that rounds to zero reads muted, so only real gaps stand out. */
    const deltaOf = (row: Row) => {
        const d = deltaOrNull(row.actual, row.target);
        const text = d == null ? '—' : row.formatDelta(d);
        return { text, muted: d == null || text.slice(1) === row.formatDelta(0).slice(1) };
    };

    return (
        <section data-testid="history-results" aria-label={t('history.results.title')} className="min-w-0">
            {profile && (
                <p data-testid="history-results-profile" className="m-0 mb-1.5 truncate text-[11px] text-muted">
                    {t('history.table.profile')} · <span className="text-secondary">{profile.name}</span>
                </p>
            )}
            {/* One cell per number: the batch value large, the profile value and the difference under it. */}
            <dl className="m-0 grid grid-cols-5 divide-x divide-border-subtle">
                {rows.map((row) => (
                    <div
                        key={row.key}
                        data-testid={`history-result-${row.key}`}
                        className="min-w-0 px-3 first:pl-0 last:pr-0"
                    >
                        <dt data-part="label" className="truncate text-[11px] font-medium text-muted">
                            {t(row.labelKey)}
                        </dt>
                        <dd
                            data-part="actual"
                            title={t('history.results.thisBatch')}
                            className="m-0 mt-0.5 truncate text-lg leading-6 font-semibold tracking-[-0.01em] text-primary"
                        >
                            {row.actual != null ? row.format(row.actual) : '—'}
                        </dd>
                        {profile && (
                            <dd className="m-0 truncate text-[11px] text-muted">
                                <span data-part="target" title={profile.name}>
                                    {row.target != null ? row.format(row.target) : '—'}
                                </span>
                                {/* No profile value: nothing to compare, so no "— · —". */}
                                {row.target != null && (
                                    <>
                                        {' · '}
                                        <span
                                            data-part="delta"
                                            title={t('history.results.delta')}
                                            className={deltaOf(row).muted ? 'text-muted' : 'font-medium text-primary'}
                                        >
                                            {deltaOf(row).text}
                                        </span>
                                    </>
                                )}
                            </dd>
                        )}
                    </div>
                ))}
            </dl>
        </section>
    );
};
