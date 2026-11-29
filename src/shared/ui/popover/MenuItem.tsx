import { cn } from '@shared/lib/cn';
import type { ComponentProps, ReactNode } from 'react';

export interface MenuItemProps extends ComponentProps<'button'> {
    children: ReactNode;
    /** `danger` for delete and other destructive rows. */
    tone?: 'default' | 'danger';
}

const toneClass = {
    default: 'text-primary enabled:hover:bg-surface',
    danger: 'text-(--color-phase-danger) enabled:hover:bg-(--color-phase-danger-bg)',
} as const;

/** The one row of a menu inside `PopoverContent`: icon, label, optional trailing mark. */
export const MenuItem = ({ children, tone = 'default', className, type = 'button', ...props }: MenuItemProps) => (
    <button
        type={type}
        {...props}
        className={cn(
            'flex w-full cursor-pointer items-center gap-2 rounded-lg border-none bg-transparent px-2.5 py-2 text-left text-[13px] transition-colors focus-visible:outline-2 focus-visible:outline-strong-border disabled:cursor-not-allowed disabled:opacity-50',
            toneClass[tone],
            className,
        )}
    >
        {children}
    </button>
);
