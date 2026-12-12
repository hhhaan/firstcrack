import { summarizeSessionEvents, useRoastProfiles } from '@entities/roast-profile';
import { formatTemp, tempUnitLabel, toDisplayTempDelta, useRoastSettings } from '@features/active-roast';
import { parseStoredRoastEvents } from '@features/active-roast/lib/serialize-roast-events';
import { EMPTY_ARRAY } from '@shared/lib/empty';
import { formatDuration } from '@shared/lib/format';
import { deltaOrNull, sessionRoastMetrics } from '@shared/lib/roast-delta';
import type { RoastSessionWithRelations } from '@shared/types/database.types';
import { Badge } from '@shared/ui/Badge';
import { Card } from '@shared/ui/Card';
import { useTranslation } from 'react-i18next';

// ponytail: 허용 밴드 하드코드 — 설정화는 수요 생기면 (Roast Settings로)
const BANDS = { chargeTemp: 2, dropTemp: 2, duration: 30, devTime: 15, devPct: 2 } as const;

const signed = (d: number, body: string): string => `${d >= 0 ? '+' : '−'}${body}`;

type Row = {
    key: string;
    labelKey: string;
    actual: number | null;
    target: number | null;
    band: number;
    format: (v: number) => string;
    formatDelta: (d: number) => string;
};

export const SessionScorecard = ({ session }: { session: RoastSessionWithRelations }) => {
    const { t } = useTranslation();
    const unit = useRoastSettings().temperatureUnit;
    const { data: profiles = EMPTY_ARRAY } = useRoastProfiles(session.user_id);
    const profile = session.profile_id ? (profiles.find((p) => p.id === session.profile_id) ?? null) : null;
    const metrics = sessionRoastMetrics(session);
    const summary = summarizeSessionEvents(parseStoredRoastEvents(session.events), session);

    if (!profile) return null;

    const fmtSec = (v: number) => formatDuration(v);
    const fmtSecDelta = (d: number) => signed(d, formatDuration(Math.abs(Math.round(d))));

    const rows: Row[] = [
        {
            key: 'chargeTemp',
            labelKey: 'history.table.chargeTemp',
            actual: summary.charge_temp_celsius,
            target: profile.charge_temp_celsius,
            band: BANDS.chargeTemp,
            format: (v) => formatTemp(v, unit),
            formatDelta: (d) => signed(d, `${Math.abs(toDisplayTempDelta(d, unit)).toFixed(1)}${tempUnitLabel(unit)}`),
        },
        {
            key: 'dropTemp',
            labelKey: 'history.table.dropTemp',
            actual: session.drop_temp_celsius,
            target: profile.drop_temp_celsius,
            band: BANDS.dropTemp,
            format: (v) => formatTemp(v, unit),
            formatDelta: (d) => signed(d, `${Math.abs(toDisplayTempDelta(d, unit)).toFixed(1)}${tempUnitLabel(unit)}`),
        },
        {
            key: 'duration',
            labelKey: 'history.table.duration',
            actual: metrics.roastDurationSec,
            target: profile.duration_sec,
            band: BANDS.duration,
            format: fmtSec,
            formatDelta: fmtSecDelta,
        },
        {
            key: 'devTime',
            labelKey: 'history.scorecard.devTime',
            actual: metrics.devTimeSec,
            target: profile.dev_time_sec,
            band: BANDS.devTime,
            format: fmtSec,
            formatDelta: fmtSecDelta,
        },
        {
            key: 'devPct',
            labelKey: 'history.scorecard.devPct',
            actual: metrics.dtrPct,
            target: profile.dev_pct,
            band: BANDS.devPct,
            format: (v) => `${v.toFixed(1)}%`,
            formatDelta: (d) => signed(d, `${Math.abs(d).toFixed(1)}%`),
        },
    ];

    return (
        <Card as="section" padding="md">
            <h2 className="m-0 mb-5 break-words text-[13px] font-semibold text-primary">
                {t('history.scorecard.title', { name: profile.name })}
            </h2>
            <div className="grid grid-cols-2 gap-x-6 gap-y-5 @min-[640px]:grid-cols-3">
                {rows.map((row) => {
                    const d = deltaOrNull(row.actual, row.target);
                    const inBand = d != null && Math.abs(d) <= row.band;
                    const deltaText = d == null ? '—' : row.formatDelta(d);
                    const isZero = d != null && deltaText.slice(1) === row.formatDelta(0).slice(1);
                    return (
                        <div key={row.key} className="min-w-0">
                            <div className="mb-2 text-[11px] font-medium text-muted">{t(row.labelKey)}</div>
                            <div className="flex flex-wrap items-baseline gap-x-2 gap-y-2 font-mono text-base text-primary">
                                {row.actual != null ? row.format(row.actual) : '—'}
                                <span className="text-xs text-muted">
                                    {' / '}
                                    {row.target != null ? row.format(row.target) : '—'}
                                </span>
                                {d == null || isZero ? (
                                    <span className="text-[11px] text-muted">{deltaText}</span>
                                ) : inBand ? (
                                    <Badge tone={d > 0 ? 'good' : 'bad'}>{deltaText}</Badge>
                                ) : (
                                    <span
                                        className={`rounded border px-1.5 py-0.5 text-[11px] font-semibold ${
                                            d > 0
                                                ? 'border-success-text/30 bg-success-bg text-success-text'
                                                : 'border-danger-text/30 bg-danger-bg text-danger-text'
                                        }`}
                                    >
                                        {deltaText}
                                    </span>
                                )}
                            </div>
                        </div>
                    );
                })}
            </div>
        </Card>
    );
};
