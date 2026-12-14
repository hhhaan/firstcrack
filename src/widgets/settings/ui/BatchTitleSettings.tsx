import { automaticBatchTitle, updateRoastSettings, useRoastSettings } from '@features/active-roast';
import { cn } from '@shared/lib/cn';
import {
    batchTitleDailyMode,
    batchTitleDailyParts,
    DEFAULT_TOTAL_BATCH_PREFIX,
    normalizeTotalBatchPrefix,
    TOTAL_BATCH_PREFIX_MAX,
} from '@shared/lib/sessionRoastTitle';
import type { BatchTitleNumbering } from '@shared/types/roast';
import { inputSmCls } from '@shared/ui/form-styles';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SettingsCheckRow } from './SettingsOptionRow';
import { SettingsSection } from './SettingsSection';

/** Profile and total are separate checkboxes stored as one mode; none checked is 'none'. */
const numberingMode = (profile: boolean, total: boolean): BatchTitleNumbering =>
    profile && total ? 'both' : profile ? 'profile' : total ? 'total' : 'none';

/** Example numbers for the sample title; `D17-3` matches the hint text. */
const SAMPLE_NUMBERS = {
    profile_batch_number: 46,
    total_batch_number: 245,
    day_batch_number: 17,
    day_profile_batch_number: 3,
};

export const BatchTitleSettings = () => {
    const { t } = useTranslation();
    const { batchTitleNumbering, batchTitleDaily, totalBatchPrefix } = useRoastSettings();
    const profile = batchTitleNumbering === 'profile' || batchTitleNumbering === 'both';
    const total = batchTitleNumbering === 'total' || batchTitleNumbering === 'both';
    const daily = batchTitleDailyParts(batchTitleDaily);
    // Typed text stays local until blur so the sample and saved setting only see the normalized prefix.
    const [draft, setDraft] = useState<string | null>(null);
    return (
        <SettingsSection group="general">
            <SettingsSection.Header
                title={t('activeRoast.batchTitleSettings.title')}
                description={t('activeRoast.batchTitleSettings.description')}
            />
            <SettingsSection.Body className="flex-row flex-wrap gap-4">
                <SettingsCheckRow
                    type="checkbox"
                    inline
                    name="batchTitleNumbering"
                    checked={profile}
                    label={t('activeRoast.batchTitleSettings.profile')}
                    onChange={() => updateRoastSettings({ batchTitleNumbering: numberingMode(!profile, total) })}
                />
                <SettingsCheckRow
                    type="checkbox"
                    inline
                    name="batchTitleNumbering"
                    checked={total}
                    label={t('activeRoast.batchTitleSettings.total')}
                    onChange={() => updateRoastSettings({ batchTitleNumbering: numberingMode(profile, !total) })}
                />
                <SettingsCheckRow
                    type="checkbox"
                    inline
                    name="batchTitleDaily"
                    checked={daily.day}
                    label={t('activeRoast.batchTitleSettings.dailyDay')}
                    onChange={() =>
                        updateRoastSettings({ batchTitleDaily: batchTitleDailyMode(!daily.day, daily.profile) })
                    }
                />
                <SettingsCheckRow
                    type="checkbox"
                    inline
                    name="batchTitleDaily"
                    checked={daily.profile}
                    label={t('activeRoast.batchTitleSettings.dailyProfile')}
                    onChange={() =>
                        updateRoastSettings({ batchTitleDaily: batchTitleDailyMode(daily.day, !daily.profile) })
                    }
                />
                <div className="grid w-full gap-0.5 text-xs text-muted">
                    <p className="m-0" data-testid="batch-title-sample">
                        {t('activeRoast.batchTitleSettings.sample', {
                            title: automaticBatchTitle(
                                { name: t('activeRoast.batchTitleSettings.sampleName') },
                                batchTitleNumbering,
                                SAMPLE_NUMBERS,
                                totalBatchPrefix,
                                batchTitleDaily,
                            ),
                        })}
                    </p>
                    {batchTitleDaily !== 'none' && (
                        <p className="m-0">{t(`activeRoast.batchTitleSettings.dailyDescription.${batchTitleDaily}`)}</p>
                    )}
                </div>
                <label className="grid w-full gap-1 text-xs text-secondary">
                    {t('activeRoast.batchTitleSettings.prefix')}
                    <input
                        name="totalBatchPrefix"
                        type="text"
                        maxLength={TOTAL_BATCH_PREFIX_MAX}
                        value={draft ?? totalBatchPrefix}
                        placeholder={DEFAULT_TOTAL_BATCH_PREFIX}
                        className={cn(inputSmCls, 'w-28 font-mono')}
                        onChange={(event) => setDraft(event.currentTarget.value)}
                        onBlur={(event) => {
                            updateRoastSettings({
                                totalBatchPrefix: normalizeTotalBatchPrefix(event.currentTarget.value),
                            });
                            setDraft(null);
                        }}
                        onKeyDown={(event) => {
                            if (event.key === 'Enter') event.currentTarget.blur();
                        }}
                    />
                    <span className="text-muted">{t('activeRoast.batchTitleSettings.prefixHint')}</span>
                </label>
            </SettingsSection.Body>
        </SettingsSection>
    );
};
