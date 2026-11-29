import { cn } from '@shared/lib/cn';
import type { ComponentProps, ReactNode } from 'react';

export interface IconButtonProps extends ComponentProps<'button'> {
    /** The icon. Give the button an `aria-label`. */
    children: ReactNode;
    /** `ghost` no background until hover (default) · `surface` soft gray background. */
    variant?: 'ghost' | 'surface';
    /** `sm` 28px · `md` 32px (default) · `lg` 36px. */
    size?: 'sm' | 'md' | 'lg';
    /** `danger` turns red on hover: delete and remove actions. */
    tone?: 'default' | 'danger';
}

const variantClass = {
    ghost: 'bg-transparent',
    surface: 'bg-surface',
} as const;

const hoverClass = {
    ghost: {
        default: 'enabled:hover:bg-surface enabled:hover:text-primary',
        danger: 'enabled:hover:bg-(--color-phase-danger-bg) enabled:hover:text-(--color-phase-danger)',
    },
    surface: {
        default: 'enabled:hover:bg-surface-hover enabled:hover:text-primary',
        danger: 'enabled:hover:text-(--color-phase-danger)',
    },
} as const;

const sizeClass = { sm: 'h-7 w-7', md: 'h-8 w-8', lg: 'h-9 w-9' } as const;

/** The one icon-only button. Screens pass layout classes only. */
export const IconButton = ({
    children,
    variant = 'ghost',
    size = 'md',
    tone = 'default',
    className,
    type = 'button',
    ...props
}: IconButtonProps) => (
    <button
        type={type}
        {...props}
        className={cn(
            'inline-flex shrink-0 cursor-pointer items-center justify-center rounded-lg border-none text-muted transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-strong-border disabled:cursor-not-allowed disabled:opacity-50',
            variantClass[variant],
            hoverClass[variant][tone],
            sizeClass[size],
            className,
        )}
    >
        {children}
    </button>
);
