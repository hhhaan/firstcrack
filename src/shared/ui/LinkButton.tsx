import { cn } from '@shared/lib/cn';
import type { ComponentProps, ReactNode } from 'react';

export interface LinkButtonProps extends ComponentProps<'button'> {
    children: ReactNode;
    /** `muted` quiet gray (back links, "add item") · `underline` an inline text link. */
    variant?: 'muted' | 'underline';
    /** `md` 13px (default) · `sm` 12px. */
    size?: 'sm' | 'md';
}

const variantClass = {
    muted: 'text-muted enabled:hover:text-primary',
    underline: 'text-secondary underline underline-offset-2 enabled:hover:text-primary',
} as const;

const sizeClass = { sm: 'text-xs', md: 'text-[13px]' } as const;

/** The one text-only button: no background, no padding. Screens pass layout classes only. */
export const LinkButton = ({
    children,
    variant = 'muted',
    size = 'md',
    className,
    type = 'button',
    ...props
}: LinkButtonProps) => (
    <button
        type={type}
        {...props}
        className={cn(
            'inline-flex cursor-pointer items-center gap-1 border-none bg-transparent p-0 font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-strong-border disabled:cursor-not-allowed disabled:opacity-50',
            variantClass[variant],
            sizeClass[size],
            className,
        )}
    >
        {children}
    </button>
);
