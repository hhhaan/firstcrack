import { updateRoastSettings, useRoastSettings } from '@features/active-roast/model/settings';
import { useRoastingStore } from '@features/active-roast/model/status';
import { checkboxCls } from '@shared/ui/form-styles';
import { LinkButton } from '@shared/ui/LinkButton';
import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover/Popover';
import { SlidersHorizontal } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { sidePanelFeedbackChannels } from '../lib/side-panel-readings';

const coreReadings = [
    ['et', 'ET'],
    ['bt', 'BT'],
    ['ror', 'RoR'],
    ['time', 'Time'],
    ['dtr', 'DTR'],
    ['dev', 'Dev'],
    ['target-delta', 'Δ Target'],
    ['bbp', 'BBP'],
] as const;

function ReadingCheckbox({ id, label }: { id: string; label: string }) {
    const { hiddenReadings } = useRoastSettings();
    return (
        <label className="flex cursor-pointer items-center gap-2 py-1.5 text-xs text-primary">
            <input
                type="checkbox"
                className={checkboxCls}
                checked={!hiddenReadings.includes(id)}
                onChange={(event) => {
                    updateRoastSettings({
                        hiddenReadings: event.target.checked
                            ? hiddenReadings.filter((item) => item !== id)
                            : [...hiddenReadings, id],
                    });
                }}
            />
            {label}
        </label>
    );
}

// The live subscription exists only while the popover is open.
function FeedbackOptions() {
    const { t } = useTranslation();
    const live = useRoastingStore((state) => state.liveData);
    const connected = useRoastingStore((state) => state.sidecarConnected);
    const channels = sidePanelFeedbackChannels(connected ? live : null);
    if (channels.length === 0) return null;
    return (
        <div className="mt-2 border-t border-border pt-2">
            {channels.map((channel) => (
                <ReadingCheckbox
                    key={channel.id}
                    id={channel.id}
                    label={channel.id === 'extra:auto_status' ? t('machines.loringAuto.label') : channel.label}
                />
            ))}
        </div>
    );
}

export function ReadingsVisibility() {
    const { t } = useTranslation();
    return (
        <Popover>
            <PopoverTrigger asChild>
                <LinkButton
                    size="sm"
                    data-testid="reading-visibility-trigger"
                    className="min-h-6 w-full shrink-0 justify-end"
                >
                    <SlidersHorizontal size={14} strokeWidth={1.5} />
                    {t('activeRoast.readings.visibleItems')}
                </LinkButton>
            </PopoverTrigger>
            <PopoverContent
                side="left"
                align="start"
                aria-label={t('activeRoast.readings.visibleItems')}
                className="visible-scrollbar max-h-[var(--radix-popover-content-available-height)] w-52 overflow-y-auto bg-main-bg p-3"
            >
                <div className="mb-2 flex items-center justify-between gap-2">
                    <span className="text-xs font-medium text-primary">{t('activeRoast.readings.visibleItems')}</span>
                    <LinkButton size="sm" onClick={() => updateRoastSettings({ hiddenReadings: [] })}>
                        {t('activeRoast.readings.showAll')}
                    </LinkButton>
                </div>
                <p className="mb-2 text-xs leading-4 text-muted">{t('activeRoast.readings.visibilityHint')}</p>
                {coreReadings.map(([id, label]) => (
                    <ReadingCheckbox key={id} id={id} label={label} />
                ))}
                <FeedbackOptions />
            </PopoverContent>
        </Popover>
    );
}
