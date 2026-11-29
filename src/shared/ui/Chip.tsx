import { cn } from '@shared/lib/cn';
import type { ComponentProps, ReactNode } from 'react';

export interface ChipProps extends ComponentProps<'button'> {
    children: ReactNode;
    /** On: filled with the action color. Off: bordered. */
    selected?: boolean;
}

/** The one selectable chip: a toggle for a filter or a suggested value. An action is a `Button`. */
export const Chip = ({ children, selected = false, className, type = 'button', ...props }: ChipProps) => (
    <button
        type={type}
        aria-pressed={selected}
        {...props}
        className={cn(
            'inline-flex shrink-0 cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-full border px-2.5 py-1 text-xs font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-strong-border disabled:cursor-not-allowed disabled:opacity-50',
            selected ? 'border-action bg-action text-on-action' : 'border-border bg-input-bg text-secondary',
            className,
        )}
    >
        {children}
    </button>
);
