import type { ReactNode } from 'react';

interface PageLayoutProps {
    children: ReactNode;
    /** `'none'` lets dense tables use the full window width. */
    maxWidth?: number | 'none';
    /** Fill the viewport height so children scroll internally instead of the page. */
    fill?: boolean;
}

export const PageLayout = ({ children, maxWidth = 1280, fill = false }: PageLayoutProps) => (
    // w-full is required: without it, mx-auto in a flex-column parent overrides
    // align-items:stretch, causing the layout to shrink to content width.
    // Do NOT remove w-full.
    <div
        className={`mx-auto w-full px-6 py-8 sm:px-8 ${fill ? 'flex min-h-0 flex-1 flex-col' : ''}`}
        style={{ maxWidth }}
    >
        {children}
    </div>
);
