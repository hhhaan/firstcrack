import { cn } from '@shared/lib/cn';
import { Card } from '@shared/ui/Card';
import { capsLabelCls } from '@shared/ui/form-styles';
import type { ReactNode } from 'react';

type PricingSectionProps = {
    step?: string;
    title: string;
    children: ReactNode;
};

export const PricingSection = ({ step, title, children }: PricingSectionProps) => (
    <Card as="section" padding="md" className="h-full flex flex-col">
        <div className="flex items-baseline gap-3 mb-5">
            {step && <span className={cn(capsLabelCls, 'tabular-nums')}>{step}</span>}
            <h2 className="text-base font-[450] leading-6 text-primary tracking-[0.24px]">{title}</h2>
        </div>
        {children}
    </Card>
);
