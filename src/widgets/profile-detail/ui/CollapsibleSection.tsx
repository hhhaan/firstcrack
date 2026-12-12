import { ChevronRight } from 'lucide-react';
import type { ReactNode } from 'react';

export const CollapsibleSection = ({ title, children }: { title: ReactNode; children: ReactNode }) => (
    <details className="group mb-3 overflow-hidden rounded-xl border border-border bg-main-bg">
        <summary className="flex cursor-pointer list-none items-center gap-2 px-4 py-3.5 text-sm font-medium text-primary outline-none focus-visible:ring-2 focus-visible:ring-strong-border [&::-webkit-details-marker]:hidden">
            {title}
            <ChevronRight
                size={14}
                strokeWidth={1.5}
                aria-hidden="true"
                className="ms-auto shrink-0 text-muted transition-transform group-open:rotate-90"
            />
        </summary>
        <div className="border-t border-border">{children}</div>
    </details>
);
