import { cn } from '@shared/lib/cn';
import { formatExtraReading } from '@shared/lib/feedback';
import type { TemperatureUnit } from '@shared/lib/temperature';
import type { ExtraSensorReading } from '@shared/types/sidecar';
import { IconButton } from '@shared/ui/IconButton';
import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover/Popover';
import { Info } from 'lucide-react';
import { useEffect, useId, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

function SignalHelp() {
    const { t } = useTranslation();
    const [open, setOpen] = useState(false);
    const pinned = useRef(false);
    const trigger = useRef<HTMLButtonElement>(null);
    const closeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
    const descriptionId = useId();
    const show = () => {
        clearTimeout(closeTimer.current);
        setOpen(true);
    };
    const leave = () => {
        closeTimer.current = setTimeout(() => {
            if (!pinned.current && document.activeElement !== trigger.current) setOpen(false);
        }, 100);
    };
    useEffect(() => () => clearTimeout(closeTimer.current), []);

    return (
        <Popover
            open={open}
            onOpenChange={(nextOpen) => {
                pinned.current = false;
                setOpen(nextOpen);
            }}
        >
            <PopoverTrigger asChild>
                <IconButton
                    ref={trigger}
                    size="sm"
                    className="h-4 w-4 rounded-full"
                    aria-label={t('machines.loringAuto.helpLabel')}
                    aria-haspopup={false}
                    aria-controls={open ? descriptionId : undefined}
                    aria-describedby={open ? descriptionId : undefined}
                    onMouseEnter={show}
                    onMouseLeave={leave}
                    onFocus={show}
                    onBlur={leave}
                    onClick={(event) => {
                        event.preventDefault();
                        clearTimeout(closeTimer.current);
                        pinned.current = !pinned.current;
                        setOpen(pinned.current);
                    }}
                >
                    <Info size={15} strokeWidth={1.5} aria-hidden="true" />
                </IconButton>
            </PopoverTrigger>
            <PopoverContent
                id={descriptionId}
                role="tooltip"
                align="center"
                className="w-64 rounded-md border-border bg-main-bg px-3 py-2.5 text-xs leading-5 text-primary shadow-ring"
                onOpenAutoFocus={(event) => event.preventDefault()}
                onCloseAutoFocus={(event) => event.preventDefault()}
                onMouseEnter={show}
                onMouseLeave={leave}
            >
                {t('machines.loringAuto.hint')}
            </PopoverContent>
        </Popover>
    );
}

export function MachineExtraReadings({
    readings,
    temperatureUnit,
}: {
    readings: ExtraSensorReading[];
    temperatureUnit: TemperatureUnit;
}) {
    const { t } = useTranslation();
    return (
        <dl className="m-0 mt-3.5 grid grid-cols-2 gap-x-8 rounded-lg bg-surface px-4 py-2">
            {readings.map((reading) => (
                <div
                    key={reading.id}
                    className={cn(
                        'flex items-baseline justify-between gap-3 py-1.5',
                        reading.id === 'auto_status' && 'col-span-2',
                    )}
                >
                    <dt className="flex min-w-0 items-center gap-1.5 text-sm text-muted">
                        <span className="truncate">
                            {reading.id === 'auto_status' ? t('machines.loringAuto.label') : reading.label}
                        </span>
                        {reading.id === 'auto_status' ? <SignalHelp /> : null}
                    </dt>
                    <dd className="m-0 whitespace-nowrap text-sm font-medium text-primary tabular-nums">
                        {reading.value == null
                            ? '—'
                            : reading.id === 'auto_status'
                              ? t(reading.value > 0 ? 'machines.loringAuto.on' : 'machines.loringAuto.off')
                              : formatExtraReading(reading, temperatureUnit)}
                    </dd>
                </div>
            ))}
        </dl>
    );
}
