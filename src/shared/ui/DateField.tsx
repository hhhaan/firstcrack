import { getDateFnsLocale } from '@shared/i18n';
import { cn } from '@shared/lib/cn';
import { useAdvanceOnClose } from '@shared/lib/useAdvanceOnClose';
import { format } from 'date-fns';
import { useRef, useState } from 'react';
import { Calendar } from './calendar/Calendar';
import { inputCls } from './form-styles';
import { Popover, PopoverContent, PopoverTrigger } from './popover/Popover';

interface DateFieldProps {
    id?: string;
    value: Date;
    onChange: (date: Date) => void;
    /** Days after this one cannot be picked. */
    max?: Date;
    /** Replaces the default form-field look. */
    className?: string;
}

/** One calendar day in a form. */
export const DateField = ({ id, value, onChange, max, className = inputCls }: DateFieldProps) => {
    const [open, setOpen] = useState(false);
    const triggerRef = useRef<HTMLButtonElement>(null);
    const advance = useAdvanceOnClose(triggerRef);
    return (
        <Popover open={open} onOpenChange={setOpen}>
            <PopoverTrigger asChild>
                <button
                    ref={triggerRef}
                    data-form-field
                    id={id}
                    type="button"
                    className={cn('cursor-pointer truncate text-left', className)}
                >
                    {format(value, 'PP', { locale: getDateFnsLocale() })}
                </button>
            </PopoverTrigger>
            <PopoverContent className="w-auto p-0" onCloseAutoFocus={advance.onCloseAutoFocus}>
                <Calendar
                    mode="single"
                    selected={value}
                    defaultMonth={value}
                    disabled={max && { after: max }}
                    onSelect={(day) => {
                        // Pressing the selected day again reports undefined; the field always keeps a day.
                        if (day) onChange(day);
                        advance.setPicked(true);
                        setOpen(false);
                    }}
                    locale={getDateFnsLocale()}
                />
            </PopoverContent>
        </Popover>
    );
};
