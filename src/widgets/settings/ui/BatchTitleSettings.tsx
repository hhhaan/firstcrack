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
import { capsLabelCls, inputSmCls } from '@shared/ui/form-styles';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SettingsCheckRow } from './SettingsOptionRow';
import { SettingsSection } from './SettingsSection';

/** Profile and total are separate checkboxes stored as one mode; none checked is 'none'. */
const numberingMode = (profile: boolean, total: boolean): BatchTitleNumbering =>
    profile && total ? 'both' : profile ? 'profile' : total ? 'total' : 'none';

/** Example numbers for the preview and each option's sample part. */
const SAMPLE_NUMBERS = {
    profile_batch_number: 46,
    total_batch_number: 245,
    day_batch_number: 17,
    day_profile_batch_number: 3,
};

/** The part of the title an option adds, shown at the row's end. */
const SamplePart = ({ children }: { children: ReactNode }) => (
    <span className="font-mono text-xs text-muted">{children}</span>
);

const GroupLabel = ({ children }: { children: ReactNode }) => (
    <div className={cn(capsLabelCls, 'mb-1')}>{children}</div>
);

export const BatchTitleSettings = () => {
    const { t } = useTranslation();
    const { batchTitleNumbering, batchTitleDaily, totalBatchPrefix } = useRoastSettings();
    const profile = batchTitleNumbering === 'profile' || batchTitleNumbering === 'both';
    const total = batchTitleNumbering === 'total' || batchTitleNumbering === 'both';
    const daily = batchTitleDailyParts(batchTitleDaily);
    // Typed text stays local until blur so the preview and saved setting only see the normalized prefix.
    const [draft, setDraft] = useState<string | null>(null);
    const preview = automaticBatchTitle(
        { name: t('activeRoast.batchTitleSettings.sampleName') },
        batchTitleNumbering,
        SAMPLE_NUMBERS,
        totalBatchPrefix,
        batchTitleDaily,
    );

    return (
        <SettingsSection group="general">
            <SettingsSection.Header
                title={t('activeRoast.batchTitleSettings.title')}
                description={t('activeRoast.batchTitleSettings.description')}
            />
            <SettingsSection.Body className="divide-y divide-border-subtle overflow-hidden p-0">
                <div className="flex items-baseline gap-3 bg-surface-elevated px-4 py-3">
                    <span className={capsLabelCls}>{t('activeRoast.batchTitleSettings.preview')}</span>
                    <span data-testid="batch-title-sample" className="min-w-0 truncate text-sm text-primary">
                        {preview}
                    </span>
                </div>
                <div className="p-4">
                    <GroupLabel>{t('activeRoast.batchTitleSettings.cumulative')}</GroupLabel>
                    <SettingsCheckRow
                        type="checkbox"
                        name="batchTitleNumbering"
                        checked={profile}
                        label={t('activeRoast.batchTitleSettings.profile')}
                        description={t('activeRoast.batchTitleSettings.profileDescription')}
                        trailing={<SamplePart>#{SAMPLE_NUMBERS.profile_batch_number}</SamplePart>}
                        onChange={() => updateRoastSettings({ batchTitleNumbering: numberingMode(!profile, total) })}
                    />
                    <SettingsCheckRow
                        type="checkbox"
                        name="batchTitleNumbering"
                        checked={total}
                        label={t('activeRoast.batchTitleSettings.total')}
                        description={t('activeRoast.batchTitleSettings.totalDescription')}
                        className={total ? 'border-b-0 pb-3' : undefined}
                        trailing={
                            <SamplePart>
                                {totalBatchPrefix}
                                {SAMPLE_NUMBERS.total_batch_number}
                            </SamplePart>
                        }
                        onChange={() => updateRoastSettings({ batchTitleNumbering: numberingMode(profile, !total) })}
                    />
                    {total && (
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 pl-8">
                            <label htmlFor="settings-batch-prefix" className="text-xs text-secondary">
                                {t('activeRoast.batchTitleSettings.prefix')}
                            </label>
                            <input
                                id="settings-batch-prefix"
                                name="totalBatchPrefix"
                                type="text"
                                maxLength={TOTAL_BATCH_PREFIX_MAX}
                                value={draft ?? totalBatchPrefix}
                                placeholder={DEFAULT_TOTAL_BATCH_PREFIX}
                                aria-describedby="settings-batch-prefix-hint"
                                className={cn(inputSmCls, 'w-24 py-1 font-mono text-xs')}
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
                            <span id="settings-batch-prefix-hint" className="text-xs text-muted">
                                {t('activeRoast.batchTitleSettings.prefixHint')}
                            </span>
                        </div>
                    )}
                </div>
                <div className="p-4">
                    <GroupLabel>{t('activeRoast.batchTitleSettings.daily')}</GroupLabel>
                    <SettingsCheckRow
                        type="checkbox"
                        name="batchTitleDaily"
                        checked={daily.day}
                        label={t('activeRoast.batchTitleSettings.dailyDay')}
                        description={t('activeRoast.batchTitleSettings.dailyDayDescription')}
                        trailing={<SamplePart>D{SAMPLE_NUMBERS.day_batch_number}</SamplePart>}
                        onChange={() =>
                            updateRoastSettings({ batchTitleDaily: batchTitleDailyMode(!daily.day, daily.profile) })
                        }
                    />
                    <SettingsCheckRow
                        type="checkbox"
                        name="batchTitleDaily"
                        checked={daily.profile}
                        label={t('activeRoast.batchTitleSettings.dailyProfile')}
                        description={t('activeRoast.batchTitleSettings.dailyProfileDescription')}
                        trailing={<SamplePart>D-{SAMPLE_NUMBERS.day_profile_batch_number}</SamplePart>}
                        onChange={() =>
                            updateRoastSettings({ batchTitleDaily: batchTitleDailyMode(daily.day, !daily.profile) })
                        }
                    />
                </div>
            </SettingsSection.Body>
        </SettingsSection>
    );
};
