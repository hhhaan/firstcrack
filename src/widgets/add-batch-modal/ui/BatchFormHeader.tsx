import type { Machine } from '@entities/machine';
import { getDateFnsLocale } from '@shared/i18n';
import { cn } from '@shared/lib/cn';
import { useAdvanceOnClose } from '@shared/lib/useAdvanceOnClose';
import { Calendar } from '@shared/ui/calendar/Calendar';
import { filledInputCls, sectionLabelCls } from '@shared/ui/form-styles';
import { Popover, PopoverContent, PopoverTrigger } from '@shared/ui/popover/Popover';
import { format } from 'date-fns';
import { CalendarIcon } from 'lucide-react';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { SearchableSelect, useSelectMenu } from './SearchableSelect';

type Props = {
    date: Date | undefined;
    isDateDisabled: boolean;
    dateChanged: boolean;
    machineId: string;
    machines: Machine[];
    onDateChange: (d: Date | undefined) => void;
    onMachineSelect: (id: string) => void;
};

export const BatchFormHeader = ({
    date,
    isDateDisabled,
    dateChanged,
    machineId,
    machines,
    onDateChange,
    onMachineSelect,
}: Props) => {
    const { t } = useTranslation();
    const dateMenu = useSelectMenu('date');
    const [ownCalendarOpen, setOwnCalendarOpen] = useState(false);
    const dateRef = useRef<HTMLButtonElement>(null);
    const advance = useAdvanceOnClose(dateRef);
    const calendarOpen = dateMenu?.open ?? ownCalendarOpen;
    const setCalendarOpen = (open: boolean) => {
        if (dateMenu) dateMenu.onOpenChange(open);
        else setOwnCalendarOpen(open);
    };

    return (
        <div className="grid grid-cols-2 gap-4">
            <div>
                <div className={sectionLabelCls}>{t('addBatchModal.date')}</div>
                <Popover
                    open={calendarOpen}
                    onOpenChange={(open) => {
                        if (!isDateDisabled) setCalendarOpen(open);
                    }}
                >
                    <PopoverTrigger asChild>
                        <button
                            ref={dateRef}
                            data-form-field
                            data-value={date ? 'set' : ''}
                            type="button"
                            disabled={isDateDisabled}
                            className={cn(
                                filledInputCls,
                                'flex items-center gap-2 text-left',
                                !isDateDisabled && 'cursor-pointer',
                                isDateDisabled && 'opacity-60 cursor-not-allowed',
                                !date && 'text-muted',
                            )}
                        >
                            <CalendarIcon size={13} className="text-muted shrink-0" />
                            <span>
                                {date
                                    ? format(date, t('addBatchModal.dateFormat'), { locale: getDateFnsLocale() })
                                    : t('addBatchModal.date')}
                            </span>
                            {dateChanged && (
                                <span className="ml-auto text-[11px] text-warning font-semibold shrink-0">
                                    {t('addBatchModal.moved')}
                                </span>
                            )}
                        </button>
                    </PopoverTrigger>
                    <PopoverContent className="w-auto p-0" onCloseAutoFocus={advance.onCloseAutoFocus}>
                        <Calendar
                            mode="single"
                            selected={date}
                            onSelect={(d) => {
                                onDateChange(d);
                                advance.setPicked(d != null);
                                setCalendarOpen(false);
                            }}
                            locale={getDateFnsLocale()}
                        />
                    </PopoverContent>
                </Popover>
            </div>
            <div>
                <div className={sectionLabelCls}>{t('addBatchModal.machine')}</div>
                <SearchableSelect
                    menuId="machine"
                    placeholder={t('addBatchModal.machine')}
                    items={machines}
                    selectedId={machineId}
                    onSelect={onMachineSelect}
                    renderLabel={(item) => {
                        const m = item as Machine;
                        return m.name || m.displayName;
                    }}
                    renderOption={(item) => {
                        const m = item as Machine;
                        return (
                            <div>
                                <div className="text-primary font-medium">{m.name || m.displayName}</div>
                                <div className="text-[11px] text-muted mt-0.5">{m.brand}</div>
                            </div>
                        );
                    }}
                />
            </div>
        </div>
    );
};
