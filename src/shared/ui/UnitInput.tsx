import { cn } from '@shared/lib/cn';
import type { ComponentProps } from 'react';

interface UnitInputProps extends ComponentProps<'input'> {
    unit: string;
    unitClassName?: string;
}

export const UnitInput = ({
    unit,
    unitClassName = 'text-[11px] text-muted font-semibold tracking-[0.3px]',
    ...props
}: UnitInputProps) => (
    <div className="relative">
        <input {...props} />
        <span className={cn('pointer-events-none absolute right-3 top-1/2 -translate-y-1/2', unitClassName)}>
            {unit}
        </span>
    </div>
);
