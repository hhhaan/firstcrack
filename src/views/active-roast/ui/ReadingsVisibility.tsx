import { updateRoastSettings, useRoastSettings } from '@features/active-roast/model/settings';
import { useRoastingStore } from '@features/active-roast/model/status';
import { IconButton } from '@shared/ui/IconButton';
import { LinkButton } from '@shared/ui/LinkButton';
import { Popover, PopoverAnchor, PopoverContent, PopoverTrigger } from '@shared/ui/popover/Popover';
import { Check, Info, SlidersHorizontal } from 'lucide-react';
import { useId, useState } from 'react';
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
        <label className="flex min-h-7 min-w-0 cursor-pointer items-center gap-1 rounded-md border border-border-subtle px-1.5 py-1 text-xs tracking-normal text-muted hover:bg-surface-hover has-checked:border-transparent has-checked:bg-surface has-checked:text-primary has-checked:hover:bg-surface-hover has-focus-visible:outline-2 has-focus-visible:-outline-offset-2 has-focus-visible:outline-primary">
            <input
                type="checkbox"
                className="peer sr-only"
                checked={!hiddenReadings.includes(id)}
                onChange={(event) => {
                    updateRoastSettings({
                        hiddenReadings: event.target.checked
                            ? hiddenReadings.filter((item) => item !== id)
                            : [...hiddenReadings, id],
                    });
                }}
            />
            <span className="min-w-0 flex-1 break-words leading-4">{label}</span>
            <Check
                size={13}
                strokeWidth={2}
                aria-hidden="true"
                className="shrink-0 opacity-0 peer-checked:opacity-100"
            />
        </label>
    );
}

// The live subscription exists only while the popover is open.
function FeedbackOptions() {
    const { t } = useTranslation();
    const live = useRoastingStore((state) => state.liveData);
    const connected = useRoastingStore((state) => state.sidecarConnected);
    const { hiddenReadings } = useRoastSettings();
    const groupId = useId();
    const channels = sidePanelFeedbackChannels(connected ? live : null);
    if (channels.length === 0) return null;
    return (
        <div role="group" aria-labelledby={groupId} className="mt-2 border-t border-border-subtle pt-2">
            <div className="mb-1 flex items-center justify-between gap-2 px-1 text-[11px] text-muted">
                <span id={groupId} className="font-medium">
                    {t('activeRoast.readings.machineGroup')}
                </span>
                <span className="tabular-nums">
                    {channels.filter((channel) => !hiddenReadings.includes(channel.id)).length}/{channels.length}
                </span>
            </div>
            <div className="grid grid-cols-2 gap-1">
                {channels.map((channel) => (
                    <ReadingCheckbox
                        key={channel.id}
                        id={channel.id}
                        label={channel.id === 'extra:auto_status' ? t('machines.loringAuto.label') : channel.label}
                    />
                ))}
            </div>
        </div>
    );
}

function ReadingOptions() {
    const { t } = useTranslation();
    const { hiddenReadings } = useRoastSettings();
    const [showHint, setShowHint] = useState(false);
    const groupId = useId();
    const hintId = useId();
    return (
        <>
            <div className="mb-2 flex items-center justify-between gap-2 px-1">
                <span className="text-[13px] font-semibold text-primary">{t('activeRoast.readings.visibleItems')}</span>
                <LinkButton
                    size="sm"
                    className="focus-visible:outline-primary"
                    disabled={hiddenReadings.length === 0}
                    onClick={() => updateRoastSettings({ hiddenReadings: [] })}
                >
                    {t('activeRoast.readings.showAll')}
                </LinkButton>
            </div>
            <div role="group" aria-labelledby={groupId}>
                <div className="mb-1 flex items-center gap-1 px-1 text-[11px] text-muted">
                    <span id={groupId} className="font-medium">
                        {t('activeRoast.readings.roastingGroup')}
                    </span>
                    <IconButton
                        size="sm"
                        aria-label={t('activeRoast.readings.visibilityHelp')}
                        aria-expanded={showHint}
                        aria-controls={hintId}
                        onClick={() => setShowHint(!showHint)}
                        className="h-5 w-5 focus-visible:outline-primary"
                    >
                        <Info size={13} strokeWidth={1.5} />
                    </IconButton>
                    <span className="ml-auto tabular-nums">
                        {coreReadings.filter(([id]) => !hiddenReadings.includes(id)).length}/{coreReadings.length}
                    </span>
                </div>
                <p
                    id={hintId}
                    hidden={!showHint}
                    className="mb-2 rounded-md bg-surface px-2 py-1.5 text-xs leading-4 text-secondary"
                >
                    {t('activeRoast.readings.visibilityHint')}
                </p>
                <div className="grid grid-cols-2 gap-1">
                    {coreReadings.map(([id, label]) => (
                        <ReadingCheckbox key={id} id={id} label={label} />
                    ))}
                </div>
            </div>
            <FeedbackOptions />
        </>
    );
}

export function ReadingsVisibility({ aboveContent = false }: { aboveContent?: boolean }) {
    const { t } = useTranslation();
    return (
        <Popover>
            <PopoverAnchor
                className={`pointer-events-none absolute inset-x-0 z-10 flex px-3 ${aboveContent ? '-top-5' : '-top-1.5'}`}
            >
                <PopoverTrigger asChild>
                    <IconButton
                        size="sm"
                        data-testid="reading-visibility-trigger"
                        aria-label={t('activeRoast.readings.visibleItems')}
                        title={t('activeRoast.readings.visibleItems')}
                        className="pointer-events-none h-6 w-6 opacity-0 group-hover/readings:pointer-events-auto group-hover/readings:opacity-100 group-focus-within/readings:pointer-events-auto group-focus-within/readings:opacity-100 focus-visible:-outline-offset-2 data-[state=open]:pointer-events-auto data-[state=open]:opacity-100"
                    >
                        <SlidersHorizontal size={14} strokeWidth={1.5} />
                    </IconButton>
                </PopoverTrigger>
            </PopoverAnchor>
            <PopoverContent
                side="bottom"
                align="start"
                sideOffset={4}
                aria-label={t('activeRoast.readings.visibleItems')}
                className="visible-scrollbar z-10000 max-h-[var(--radix-popover-content-available-height)] w-(--radix-popover-trigger-width) overflow-y-auto overscroll-contain rounded-xl border-border-subtle bg-main-bg p-2 shadow-lg"
            >
                <ReadingOptions />
            </PopoverContent>
        </Popover>
    );
}
