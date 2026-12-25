import { cn } from '@shared/lib/cn';
import type { ComponentProps } from 'react';

/** Hover note of the roasting stats card. The caller places it. */
export const StatTip = ({ className, ...props }: ComponentProps<'span'>) => (
    <span
        className={cn(
            'pointer-events-none absolute z-10 whitespace-nowrap rounded-lg border border-border bg-main-bg px-2.5 py-1.5 text-xs font-medium leading-4 text-primary shadow-md',
            className,
        )}
        {...props}
    />
);
