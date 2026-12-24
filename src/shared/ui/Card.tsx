import { cn } from '@shared/lib/cn';
import type { ComponentProps } from 'react';

export interface CardProps extends ComponentProps<'div'> {
    as?: 'div' | 'section';
    padding?: 'none' | 'sm' | 'md' | 'lg' | 'xl';
}

const paddingClass = {
    none: '',
    sm: 'p-4',
    md: 'p-5',
    lg: 'px-8 py-7',
    xl: 'px-6 py-20',
} as const;

/** The one bordered surface: white panel, 1px border, 16px corners. Screens pass layout classes only. */
export const Card = ({ as: Tag = 'div', padding = 'sm', className, ...props }: CardProps) => (
    <Tag className={cn('rounded-2xl border border-border bg-main-bg', paddingClass[padding], className)} {...props} />
);
