import { cn } from '@shared/lib/cn';
import type { ButtonHTMLAttributes, ReactNode } from 'react';

interface SurfaceButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
    children: ReactNode;
    /** Leading icon */
    icon?: ReactNode;
    /** `md` matches PillButton height (40px) for page-header actions. */
    size?: 'sm' | 'md';
}

const sizeClass = {
    sm: 'h-8 px-3 py-1.5 text-xs leading-4',
    md: 'h-10 px-4 py-2 text-sm leading-5',
} as const;

/** Secondary action: pill with a faint border. `sm` 32px (default), `md` 40px. */
export const SurfaceButton = ({
    children,
    icon,
    size = 'sm',
    className = '',
    type = 'button',
    ...props
}: SurfaceButtonProps) => (
    <button
        type={type}
        className={cn(
            'inline-flex cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full border border-action/4 bg-surface font-(--font-display) font-[550] text-action transition-colors hover:bg-surface-hover focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-strong-border disabled:pointer-events-none disabled:opacity-50 dark:border-action/5',
            sizeClass[size],
            className,
        )}
        {...props}
    >
        {icon != null ? <span className="flex items-center">{icon}</span> : null}
        {children}
    </button>
);
