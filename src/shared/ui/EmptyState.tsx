import { cn } from '@shared/lib/cn';
import type { ReactNode } from 'react';

type EmptyStateProps = {
    icon: ReactNode;
    message: ReactNode;
    action?: ReactNode;
    /** Bordered card for list pages. Off: plain, inside an existing surface. */
    framed?: boolean;
};

/** Nothing-here-yet block: icon in a circle, one line, optional action. */
export const EmptyState = ({ icon, message, action, framed = true }: EmptyStateProps) => (
    <div
        className={cn(
            'flex flex-col items-center justify-center gap-4 px-6 py-16 text-center',
            framed && 'rounded-2xl border border-border bg-main-bg dark:border-border',
        )}
    >
        <div className="flex h-11 w-11 items-center justify-center rounded-full bg-surface text-muted dark:bg-surface-elevated">
            {icon}
        </div>
        <p className="max-w-sm text-[13px] leading-relaxed tracking-[0.14px] text-muted">{message}</p>
        {action}
    </div>
);
