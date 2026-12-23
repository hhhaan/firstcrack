import { automaticBatchTitle, updateRoastSettings, useRoastSettings } from '@features/active-roast';
import { cn } from '@shared/lib/cn';
import { isCommitEnter } from '@shared/lib/ime';
import {
    batchPrefixes,
    batchTitleDailyMode,
    batchTitleDailyParts,
    DEFAULT_DAY_BATCH_PREFIX,
    DEFAULT_PROFILE_BATCH_PREFIX,
    DEFAULT_TOTAL_BATCH_PREFIX,
    normalizeDayBatchPrefix,
    normalizeProfileBatchPrefix,
    normalizeTotalBatchPrefix,
    TOTAL_BATCH_PREFIX_MAX,
} from '@shared/lib/sessionRoastTitle';
import type { BatchTitleNumbering } from '@shared/types/roast';
import { Button } from '@shared/ui/Button';
import { capsLabelCls, inputSmCls } from '@shared/ui/form-styles';
import { SegmentedControl } from '@shared/ui/SegmentedControl';
import { Check, Plus } from 'lucide-react';
import { type ReactNode, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SettingsSection } from './SettingsSection';

/** Profile and total are separate toggles stored as one mode; none on is 'none'. */
const numberingMode = (profile: boolean, total: boolean): BatchTitleNumbering =>
    profile && total ? 'both' : profile ? 'profile' : total ? 'total' : 'none';

/** Example numbers for the preview and each chip's sample part. */
const SAMPLE_NUMBERS = {
    profile_batch_number: 46,
    total_batch_number: 245,
    day_batch_number: 17,
    day_profile_batch_number: 3,
};

/** Label column + control, so every row lines up under the preview. */
const Row = ({ label, children }: { label: string; children: ReactNode }) => (
    <div className="grid grid-cols-[6rem_1fr] items-center gap-4 px-4 py-3">
        <span className="text-sm text-secondary">{label}</span>
        <div className="flex min-w-0 flex-wrap items-center gap-2">{children}</div>
    </div>
);

/** Toggles one number part in the title; the chip shows the part it adds, in title order. */
const NumberChip = ({
    name,
    on,
    sample,
    label,
    onToggle,
}: {
    name: string;
    on: boolean;
    sample: string;
    label: string;
    onToggle: () => void;
}) => (
    <Button
        name={name}
        size="sm"
        variant={on ? 'secondary' : 'outline'}
        aria-pressed={on}
        icon={on ? <Check size={14} /> : <Plus size={14} />}
        onClick={onToggle}
    >
        <span className="font-mono">{sample}</span>
        <span className="font-normal text-muted">{label}</span>
    </Button>
);

type PrefixKey = 'profileBatchPrefix' | 'totalBatchPrefix' | 'dayBatchPrefix';

/** One prefix field. Typed text stays local until blur so the preview and saved setting only see the normalized prefix. */
const PrefixInput = ({
    setting,
    value,
    fallback,
    normalize,
    label,
}: {
    setting: PrefixKey;
    value: string;
    fallback: string;
    normalize: (value: unknown) => string;
    label: string;
}) => {
    const [draft, setDraft] = useState<string | null>(null);
    return (
        <span className="flex items-center gap-2">
            <input
                name={setting}
                type="text"
                maxLength={TOTAL_BATCH_PREFIX_MAX}
                value={draft ?? value}
                placeholder={fallback}
                aria-label={label}
                aria-describedby="settings-batch-prefix-hint"
                className={cn(inputSmCls, 'w-20 py-1 font-mono text-xs')}
                onChange={(event) => setDraft(event.currentTarget.value)}
                onBlur={(event) => {
                    updateRoastSettings({ [setting]: normalize(event.currentTarget.value) });
                    setDraft(null);
                }}
                onKeyDown={(event) => {
                    if (isCommitEnter(event)) event.currentTarget.blur();
                }}
            />
            <span className="text-xs text-secondary">{label}</span>
        </span>
    );
};

export const BatchTitleSettings = () => {
    const { t } = useTranslation();
    const settings = useRoastSettings();
    const { batchTitleSource, batchTitleNumbering, batchTitleDaily } = settings;
    const prefixes = batchPrefixes(settings);
    const profile = batchTitleNumbering === 'profile' || batchTitleNumbering === 'both';
    const total = batchTitleNumbering === 'total' || batchTitleNumbering === 'both';
    const daily = batchTitleDailyParts(batchTitleDaily);
    const preview = automaticBatchTitle(
        {
            name: t(
                batchTitleSource === 'bean'
                    ? 'activeRoast.batchTitleSettings.sampleBeanName'
                    : 'activeRoast.batchTitleSettings.sampleName',
            ),
        },
        batchTitleNumbering,
        SAMPLE_NUMBERS,
        prefixes,
        batchTitleDaily,
    );

    return (
        <SettingsSection group="general">
            <SettingsSection.Header
                title={t('activeRoast.batchTitleSettings.title')}
                description={t('activeRoast.batchTitleSettings.description')}
            />
            <SettingsSection.Body className="divide-y divide-border-subtle overflow-hidden p-0">
                <div className="grid grid-cols-[6rem_1fr] items-baseline gap-4 bg-surface-elevated px-4 py-4">
                    <span className={capsLabelCls}>{t('activeRoast.batchTitleSettings.preview')}</span>
                    <span data-testid="batch-title-sample" className="min-w-0 truncate text-base text-primary">
                        {preview}
                    </span>
                </div>
                <Row label={t('activeRoast.batchTitleSettings.name')}>
                    <SegmentedControl<'profile' | 'bean'>
                        aria-label={t('activeRoast.batchTitleSettings.name')}
                        value={batchTitleSource}
                        onValueChange={(source) => updateRoastSettings({ batchTitleSource: source })}
                        options={[
                            { value: 'profile', label: t('activeRoast.batchTitleSettings.nameProfile') },
                            { value: 'bean', label: t('activeRoast.batchTitleSettings.nameBean') },
                        ]}
                    />
                    <span className="text-xs text-muted">{t('activeRoast.batchTitleSettings.nameHint')}</span>
                </Row>
                <Row label={t('activeRoast.batchTitleSettings.numbers')}>
                    <NumberChip
                        name="batchTitleNumbering"
                        on={profile}
                        sample={`${prefixes.profile}${SAMPLE_NUMBERS.profile_batch_number}`}
                        label={t('activeRoast.batchTitleSettings.perProfile')}
                        onToggle={() => updateRoastSettings({ batchTitleNumbering: numberingMode(!profile, total) })}
                    />
                    <NumberChip
                        name="batchTitleNumbering"
                        on={total}
                        sample={`${prefixes.total}${SAMPLE_NUMBERS.total_batch_number}`}
                        label={t('activeRoast.batchTitleSettings.overall')}
                        onToggle={() => updateRoastSettings({ batchTitleNumbering: numberingMode(profile, !total) })}
                    />
                    <NumberChip
                        name="batchTitleDaily"
                        on={daily.day}
                        sample={`${prefixes.day}${SAMPLE_NUMBERS.day_batch_number}`}
                        label={t('activeRoast.batchTitleSettings.today')}
                        onToggle={() =>
                            updateRoastSettings({ batchTitleDaily: batchTitleDailyMode(!daily.day, daily.profile) })
                        }
                    />
                    <NumberChip
                        name="batchTitleDaily"
                        on={daily.profile}
                        sample={`${prefixes.day}-${SAMPLE_NUMBERS.day_profile_batch_number}`}
                        label={t('activeRoast.batchTitleSettings.todayPerProfile')}
                        onToggle={() =>
                            updateRoastSettings({ batchTitleDaily: batchTitleDailyMode(daily.day, !daily.profile) })
                        }
                    />
                </Row>
                {(profile || total || batchTitleDaily !== 'none') && (
                    <Row label={t('activeRoast.batchTitleSettings.prefix')}>
                        {profile && (
                            <PrefixInput
                                setting="profileBatchPrefix"
                                value={prefixes.profile}
                                fallback={DEFAULT_PROFILE_BATCH_PREFIX}
                                normalize={normalizeProfileBatchPrefix}
                                label={t('activeRoast.batchTitleSettings.perProfile')}
                            />
                        )}
                        {total && (
                            <PrefixInput
                                setting="totalBatchPrefix"
                                value={prefixes.total}
                                fallback={DEFAULT_TOTAL_BATCH_PREFIX}
                                normalize={normalizeTotalBatchPrefix}
                                label={t('activeRoast.batchTitleSettings.overall')}
                            />
                        )}
                        {batchTitleDaily !== 'none' && (
                            <PrefixInput
                                setting="dayBatchPrefix"
                                value={prefixes.day}
                                fallback={DEFAULT_DAY_BATCH_PREFIX}
                                normalize={normalizeDayBatchPrefix}
                                label={t('activeRoast.batchTitleSettings.today')}
                            />
                        )}
                        <span id="settings-batch-prefix-hint" className="w-full text-xs text-muted">
                            {t('activeRoast.batchTitleSettings.prefixHint')}
                        </span>
                    </Row>
                )}
            </SettingsSection.Body>
        </SettingsSection>
    );
};
