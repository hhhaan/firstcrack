import { summarizeSessionEvents, useRoastProfiles } from '@entities/roast-profile';
import { formatTemp, tempUnitLabel, toDisplayTempDelta, useRoastSettings } from '@features/active-roast';
import { parseStoredRoastEvents } from '@features/active-roast/lib/serialize-roast-events';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { formatDuration } from '@shared/lib/format';
import { deltaOrNull, sessionRoastMetrics } from '@shared/lib/roast-delta';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { Card } from '@shared/ui/Card';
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
 * The roast's result numbers in one table. With a saved profile, each row also shows the profile's value
 * and the signed difference. The difference carries no color: higher is not better or worse by itself.
 */
export const SessionResults = ({ session }: { session: RoastSessionWithRelations }) => {
    const { t } = useTranslation();
    const unit = useRoastSettings().temperatureUnit;
    const { data: profiles = EMPTY_ARRAY } = useRoastProfiles(session.user_id);
    const profile = session.profile_id ? (profiles.find((p) => p.id === session.profile_id) ?? null) : null;
    const metrics = sessionRoastMetrics(session);
    const summary = summarizeSessionEvents(parseStoredRoastEvents(session.events), session);

    const fmtSec = (v: number) => formatDuration(v);
    const fmtSecDelta = (d: number) => signed(d, formatDuration(Math.abs(Math.round(d))));

    const rows: Row[] = [
        {
            key: 'chargeTemp',
            labelKey: 'history.table.chargeTemp',
            actual: summary.charge_temp_celsius,
            target: profile?.charge_temp_celsius ?? null,
            format: (v) => formatTemp(v, unit),
            formatDelta: (d) => signed(d, `${Math.abs(toDisplayTempDelta(d, unit)).toFixed(1)}${tempUnitLabel(unit)}`),
        },
        {
            key: 'dropTemp',
            labelKey: 'history.table.dropTemp',
            actual: session.drop_temp_celsius,
            target: profile?.drop_temp_celsius ?? null,
            format: (v) => formatTemp(v, unit),
            formatDelta: (d) => signed(d, `${Math.abs(toDisplayTempDelta(d, unit)).toFixed(1)}${tempUnitLabel(unit)}`),
        },
        {
            key: 'duration',
            labelKey: 'history.table.duration',
            actual: metrics.roastDurationSec,
            target: profile?.duration_sec ?? null,
            format: fmtSec,
            formatDelta: fmtSecDelta,
        },
        {
            key: 'devTime',
            labelKey: 'history.scorecard.devTime',
            actual: metrics.devTimeSec,
            target: profile?.dev_time_sec ?? null,
            format: fmtSec,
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

    const deltas = rows.map((row) => {
        const d = deltaOrNull(row.actual, row.target);
        const text = d == null ? '—' : row.formatDelta(d);
        return { text, muted: d == null || text.slice(1) === row.formatDelta(0).slice(1) };
    });

    const headCls = 'pb-1.5 text-left text-[11px] font-medium text-muted';
    const rowHeadCls = 'truncate py-1.5 pr-3 text-left text-[11px] font-medium text-muted';
    const cellCls = 'py-1.5 text-left';

    return (
        <Card as="section" padding="sm" data-testid="history-results">
            {/* One column per number, so the values sit under their labels instead of across the card. */}
            <table className="w-full table-fixed border-collapse text-[13px]">
                <colgroup>
                    <col className="w-32" />
                </colgroup>
                <thead>
                    <tr>
                        <th scope="col" className="pb-1.5 text-left text-[13px] font-semibold text-primary">
                            {t('history.results.title')}
                        </th>
                        {rows.map((row) => (
                            <th key={row.key} scope="col" className={headCls}>
                                {t(row.labelKey)}
                            </th>
                        ))}
                    </tr>
                </thead>
                <tbody>
                    <tr className="border-t border-border-subtle">
                        <th scope="row" className={rowHeadCls}>
                            {t('history.results.thisBatch')}
                        </th>
                        {rows.map((row) => (
                            <td key={row.key} className={`${cellCls} font-medium text-primary`}>
                                {row.actual != null ? row.format(row.actual) : '—'}
                            </td>
                        ))}
                    </tr>
                    {profile && (
                        <>
                            <tr className="border-t border-border-subtle">
                                <th scope="row" className={rowHeadCls} title={profile.name}>
                                    {profile.name}
                                </th>
                                {rows.map((row) => (
                                    <td key={row.key} className={`${cellCls} text-muted`}>
                                        {row.target != null ? row.format(row.target) : '—'}
                                    </td>
                                ))}
                            </tr>
                            <tr className="border-t border-border-subtle">
                                <th scope="row" className={rowHeadCls}>
                                    {t('history.results.delta')}
                                </th>
                                {rows.map((row, i) => (
                                    <td
                                        key={row.key}
                                        className={`${cellCls} ${deltas[i].muted ? 'text-muted' : 'text-primary'}`}
                                    >
                                        {deltas[i].text}
                                    </td>
                                ))}
                            </tr>
                        </>
                    )}
                </tbody>
            </table>
        </Card>
    );
};
