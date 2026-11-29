import { cn } from '@shared/lib/cn';
import type { ComponentProps, ReactNode } from 'react';

export interface ButtonProps extends ComponentProps<'button'> {
    children: ReactNode;
    /** `primary` solid action color · `secondary` soft surface · `outline` bordered on the page background · `danger` destructive. */
    variant?: 'primary' | 'secondary' | 'outline' | 'danger';
    /** `md` 40px (default) · `sm` 32px. */
    size?: 'sm' | 'md';
    /** `pill` (default) · `rect` for the square-cornered modal footers. */
    shape?: 'pill' | 'rect';
    /** Leading icon */
    icon?: ReactNode;
}

const variantClass = {
    primary:
        'border-0 bg-action tracking-[0.14px] text-on-action transition-opacity duration-100 enabled:hover:opacity-85',
    secondary:
        'border border-action/4 bg-surface text-action transition-colors enabled:hover:bg-surface-hover dark:border-action/5',
    outline: 'border border-border bg-main-bg text-primary transition-colors enabled:hover:bg-surface',
    danger: 'border-0 bg-(--color-phase-danger-bg) text-(--color-phase-danger) transition-colors enabled:hover:bg-(--color-phase-danger)/15',
} as const;

const sizeClass = {
    sm: 'h-8 px-3 text-xs leading-4',
    md: 'h-10 px-5 text-sm leading-5',
} as const;

const shapeClass = { pill: 'rounded-full', rect: 'rounded-lg' } as const;

/** The one text button. Every look a text button can take is a prop here; screens pass layout classes only. */
export const Button = ({
    children,
    variant = 'primary',
    size = 'md',
    shape = 'pill',
    icon,
    className,
    type = 'button',
    ...props
}: ButtonProps) => (
    <button
        type={type}
        {...props}
        className={cn(
            'inline-flex shrink-0 cursor-pointer items-center justify-center gap-2 whitespace-nowrap font-(--font-display) font-[550] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-strong-border disabled:cursor-not-allowed disabled:opacity-50',
            variantClass[variant],
            sizeClass[size],
            shapeClass[shape],
            className,
        )}
    >
        {icon != null && icon !== false ? <span className="flex items-center">{icon}</span> : null}
        {children}
    </button>
);
