import { useRoastSettings } from '@features/active-roast/model/settings';
import { useRoastingStore } from '@features/active-roast/model/status';
import { cn } from '@shared/lib/cn';
import { feedbackValue, formatExtraReading, formatFeedback } from '@shared/lib/feedback';
import type { ExtraSensorReading, ReadUnits } from '@shared/types/sidecar';
import { useTranslation } from 'react-i18next';
import { sidePanelFeedbackChannels } from '../lib/side-panel-readings';

// Right-aligned like ET/BT/Time at every panel width; in the wide panel the grid matches their grid-cols-2 gap-x-3.
const readingCell = 'flex min-w-0 flex-col items-end break-words';
const readingLabel = 'text-right text-[10px] font-medium leading-none text-muted';
// 2→2, 3→3, 4→2×2, 5+→3 per row, so the usual counts fit two rows. A narrow panel stays at two columns.
const gridCols = (count: number) =>
    count === 4 || count <= 2 ? 'grid-cols-2' : 'grid-cols-2 @min-[232px]/readings:grid-cols-3';
const readingValue = 'm-0 mt-1 font-inconsolata text-[15px] font-medium tabular-nums leading-none text-primary';

/** Measured channels stay visible on read-only machines, without setpoint controls. */
export function ReadFeedback() {
    'use memo';
    const { t } = useTranslation();
    const live = useRoastingStore((state) => state.liveData);
    const connected = useRoastingStore((state) => state.sidecarConnected);
    const { hiddenReadings, temperatureUnit } = useRoastSettings();
    const units: ReadUnits = live?.processing?.read_units ?? {};
    const channels = sidePanelFeedbackChannels(connected ? live : null).filter(
        (channel) => !hiddenReadings.includes(channel.id),
    );
    if (!live || channels.length === 0) return null;
    const autoStatus = channels.some((channel) => channel.id === 'extra:auto_status');
    const extraText = (reading: ExtraSensorReading) => {
        if (live.stale || reading.value == null) return '—';
        if (reading.id === 'auto_status') {
            return t(reading.value > 0 ? 'machines.loringAuto.on' : 'machines.loringAuto.off');
        }
        return formatExtraReading(reading, temperatureUnit);
    };
    return (
        <div className="min-w-0 border-t border-border-subtle pt-2.5">
            <dl className={cn('m-0 grid gap-x-3 gap-y-2.5 text-[11px]', gridCols(channels.length))}>
                {channels.map((channel) => {
                    const value =
                        'role' in channel && !live.stale
                            ? feedbackValue(live[channel.role], channel.role, units)
                            : null;
                    return (
                        <div key={channel.id} className={readingCell}>
                            <dt className={readingLabel}>
                                {channel.id === 'extra:auto_status' ? t('machines.loringAuto.label') : channel.label}
                            </dt>
                            <dd className={readingValue}>
                                {'reading' in channel
                                    ? extraText(channel.reading)
                                    : value == null
                                      ? '—'
                                      : formatFeedback(value, channel.role, units)}
                            </dd>
                        </div>
                    );
                })}
            </dl>
            {autoStatus ? (
                <p className="mt-2 mb-0 max-w-xl text-[11px] leading-4 text-muted">{t('machines.loringAuto.hint')}</p>
            ) : null}
        </div>
    );
}
