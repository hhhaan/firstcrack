import type { SessionSummary } from '@entities/roast-profile';
import { formatTemp, useRoastSettings } from '@features/active-roast';
import { formatDuration } from '@shared/lib/format';
import { sectionLabelCls } from '@shared/ui/form-styles';
import { useTranslation } from 'react-i18next';

type ProfileCurveSummaryProps = {
    summary: SessionSummary;
};

const valueCls =
    'flex items-baseline justify-between gap-2 rounded bg-surface px-2.5 py-2 font-inconsolata text-[15px] text-primary tabular-nums dark:bg-[#262B31]';
const unitCls = 'text-[11px] font-normal text-muted';

/** Read-only: charge/drop temp, drop time, FC, DT·DTR — all cut from the source session's marks. */
export const ProfileCurveSummary = ({ summary }: ProfileCurveSummaryProps) => {
    const { t } = useTranslation();
    const unit = useRoastSettings().temperatureUnit;
    const na = summary.fc_time_sec == null;

    return (
        <>
            <div className="grid grid-cols-2 gap-1.5">
                <div>
                    <div className={sectionLabelCls}>{t('newProfileModal.chargeTemp')}</div>
                    <div className={valueCls}>{formatTemp(summary.charge_temp_celsius, unit)}</div>
                </div>
                <div>
                    <div className={sectionLabelCls}>{t('newProfileModal.dropTemp')}</div>
                    <div className={valueCls}>{formatTemp(summary.drop_temp_celsius, unit)}</div>
                </div>
            </div>

            <div className="-mt-2.5 grid grid-cols-3 gap-1.5">
                <div>
                    <div className={sectionLabelCls}>{t('newProfileModal.dropTime')}</div>
                    <div className={valueCls}>{formatDuration(summary.duration_sec)}</div>
                </div>
                <div>
                    <div className={sectionLabelCls}>{t('newProfileModal.fcTime')}</div>
                    <div className={`${valueCls} ${na ? 'text-muted' : ''}`}>{formatDuration(summary.fc_time_sec)}</div>
                </div>
                <div>
                    <div className={sectionLabelCls}>
                        {t('newProfileModal.devTime')} · {t('newProfileModal.devPct')}
                    </div>
                    <div className={`${valueCls} ${na ? 'text-muted' : ''}`}>
                        <span>{formatDuration(summary.dev_time_sec)}</span>
                        <span className={unitCls}>{summary.dev_pct != null ? `${summary.dev_pct}%` : '—'}</span>
                    </div>
                </div>
            </div>
            <p className="-mt-3 text-[11px] text-muted">{t('newProfileModal.computedHint')}</p>
        </>
    );
};
