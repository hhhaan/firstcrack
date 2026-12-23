import { cn } from '@shared/lib/cn';
import { Search } from 'lucide-react';
import type { ComponentProps } from 'react';

export interface SearchFieldProps extends ComponentProps<'input'> {
    /** Classes for the frame (width, margin, flex). The input itself is not restyled. */
    className?: string;
}

/** The one search box: 40px bordered frame, leading search icon, borderless input. Props go to the input. */
export const SearchField = ({ className, ...props }: SearchFieldProps) => (
    <label
        className={cn(
            'flex h-10 min-w-0 items-center gap-2 rounded-xl border border-border bg-input-bg px-3 shadow-xs transition-colors focus-within:border-focus focus-within:ring-3 focus-within:ring-focus-ring has-disabled:cursor-not-allowed has-disabled:opacity-50',
            className,
        )}
    >
        <Search size={14} strokeWidth={2} className="shrink-0 text-muted" aria-hidden />
        <input
            className="w-full min-w-0 appearance-none border-none bg-transparent font-body text-sm font-[450] leading-5 text-primary outline-none placeholder:text-muted [&::-webkit-search-cancel-button]:appearance-none [&::-webkit-search-decoration]:appearance-none"
            {...props}
        />
    </label>
);
