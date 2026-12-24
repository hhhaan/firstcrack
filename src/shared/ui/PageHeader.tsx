import type { ReactNode } from 'react';

interface PageHeaderProps {
    title: ReactNode;
    subtitle?: ReactNode;
    actions?: ReactNode;
    className?: string;
}

export const PageHeader = ({ title, subtitle, actions, className = '' }: PageHeaderProps) => (
    <div className={`${subtitle ? 'mb-8' : 'mb-6'} flex flex-wrap items-end justify-between gap-4 ${className}`}>
        <div className="min-w-0">
            <h1
                className={`${subtitle ? 'mb-2' : 'mb-0'} font-heading text-4xl font-normal leading-10 tracking-[0.24px] text-primary`}
            >
                {title}
            </h1>
            {subtitle && <p className="text-sm font-[450] leading-5 text-muted">{subtitle}</p>}
        </div>
        {actions && <div className="flex flex-wrap items-center gap-2">{actions}</div>}
    </div>
);
