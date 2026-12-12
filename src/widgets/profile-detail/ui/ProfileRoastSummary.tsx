import type { RoastProfileWithSource } from '@entities/roast-profile';
import { type TemperatureUnit, tempUnitLabel, toDisplayTemp, useRoastSettings } from '@features/active-roast';
import { formatDuration } from '@shared/lib/format';
import type { ReactElement, ReactNode } from 'react';
import { useTranslation } from 'react-i18next';

type ProfileSummary = Pick<
    RoastProfileWithSource,
    | 'duration_sec'
    | 'charge_temp_celsius'
    | 'drop_temp_celsius'
    | 'dev_time_sec'
    | 'dev_pct'
    | 'target_level'
    | 'machine_name'
>;

interface ProfileRoastSummaryProps {
    profile: ProfileSummary;
}

const EMPTY = '—';

function renderTemperature(celsius: number | null, unit: TemperatureUnit): ReactNode {
    if (celsius == null) return EMPTY;

    return (
        <>
            {toDisplayTemp(celsius, unit).toFixed(1)}
            <span className="ms-0.5 text-xs font-[450] text-secondary">{tempUnitLabel(unit)}</span>
        </>
    );
}

function Stat({ label, value }: { label: string; value: ReactNode }): ReactElement {
    return (
        <div className="row-span-2 grid min-w-0 grid-rows-subgrid">
            <dt className="font-body text-xs font-medium leading-5 tracking-[0.14px] text-muted">{label}</dt>
            <dd
                className={`whitespace-nowrap font-inconsolata text-lg font-medium leading-7 tracking-[-0.03em] @[440px]:text-xl ${value === EMPTY ? 'text-muted' : 'text-primary'}`}
            >
                {value}
            </dd>
        </div>
    );
}

export function ProfileRoastSummary({ profile }: ProfileRoastSummaryProps): ReactElement {
    const { t } = useTranslation();
    const unit = useRoastSettings().temperatureUnit;

    return (
        <section
            className="@container mb-4 border-y border-border py-3"
            aria-label={t('profiles.detail.profileTargets')}
        >
            <h3 className="mb-2 text-xs font-medium text-secondary">{t('profiles.detail.profileTargets')}</h3>
            <dl className="grid grid-cols-3 gap-x-2 gap-y-0.5 @[340px]:grid-cols-5 @[440px]:gap-x-3">
                <Stat label={t('profiles.detail.totalDuration')} value={formatDuration(profile.duration_sec)} />
                <Stat
                    label={t('profiles.detail.chargeTemp')}
                    value={renderTemperature(profile.charge_temp_celsius, unit)}
                />
                <Stat
                    label={t('profiles.detail.dropTemp')}
                    value={renderTemperature(profile.drop_temp_celsius, unit)}
                />
                <Stat label={t('profiles.detail.devTime')} value={formatDuration(profile.dev_time_sec)} />
                <Stat
                    label={t('profiles.detail.devPct')}
                    value={profile.dev_pct != null ? `${profile.dev_pct.toFixed(1)}%` : EMPTY}
                />
            </dl>
        </section>
    );
}

export function ProfileRoastMeta({ profile }: ProfileRoastSummaryProps): ReactElement {
    const { t } = useTranslation();

    return (
        <dl className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-xs leading-5">
            <div className="flex min-w-0 items-baseline gap-1.5">
                <dt className="shrink-0 text-muted">{t('profiles.detail.targetLevel')}</dt>
                <dd className="min-w-0 break-words font-medium text-secondary">{profile.target_level ?? EMPTY}</dd>
            </div>
            <div className="flex min-w-0 items-baseline gap-1.5">
                <dt className="shrink-0 text-muted">{t('profiles.detail.machine')}</dt>
                <dd className="min-w-0 break-words font-medium text-secondary">{profile.machine_name ?? EMPTY}</dd>
            </div>
        </dl>
    );
}
