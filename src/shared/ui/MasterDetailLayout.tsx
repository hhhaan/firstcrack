import type { ReactNode } from 'react';

export const MasterDetailLayout = ({
    left,
    detail,
    placeholder,
    fill = false,
}: {
    left: ReactNode;
    detail?: ReactNode | null;
    placeholder?: ReactNode;
    /** Columns take the remaining page height; each column scrolls on its own. */
    fill?: boolean;
}) => (
    <div
        className={`grid min-w-0 gap-6 lg:grid-cols-[minmax(0,300px)_minmax(0,1fr)] xl:grid-cols-[minmax(0,350px)_minmax(0,1fr)] ${fill ? 'min-h-0 flex-1 lg:grid-rows-[minmax(0,1fr)]' : 'items-start'}`}
    >
        <div className={`min-w-0 ${fill ? 'lg:min-h-0' : ''}`}>{left}</div>
        <div className={`min-w-0 ${fill ? 'lg:min-h-0 lg:overflow-y-auto' : 'lg:sticky lg:top-6'}`}>
            {detail ??
                (placeholder && (
                    <div className="flex items-center justify-center rounded-2xl border border-border bg-main-bg px-8 py-15 text-sm text-muted">
                        {placeholder}
                    </div>
                ))}
        </div>
    </div>
);
