import { Card } from '@shared/ui/Card';
import type { ReactNode } from 'react';

type PricingSectionProps = {
    step?: string;
    title: string;
    children: ReactNode;
};

export const PricingSection = ({ step, title, children }: PricingSectionProps) => (
    <Card as="section" padding="md" className="h-full flex flex-col">
        <div className="flex items-baseline gap-3 mb-5">
            {step && (
                <span className="text-[11px] font-medium uppercase tracking-[0.5px] text-muted tabular-nums">
                    {step}
                </span>
            )}
            <h2 className="text-base font-[450] leading-6 text-primary tracking-[0.24px]">{title}</h2>
        </div>
        {children}
    </Card>
);
