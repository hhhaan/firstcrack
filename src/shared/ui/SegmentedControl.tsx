import { cn } from '@shared/lib/cn';
import type { ReactNode } from 'react';
import { ToggleGroup, ToggleGroupItem } from './ToggleGroup';

type SegmentedControlProps<T extends string> = {
    value: T;
    onValueChange: (value: T) => void;
    options: readonly { value: T; label: ReactNode }[];
    /** `pill` a gray track with a white thumb (default) · `underline` page-level tabs on a bottom rule. */
    variant?: 'pill' | 'underline';
    /** Pill only: stretch to the container and share the width equally. */
    fill?: boolean;
    disabled?: boolean;
    className?: string;
    'aria-label'?: string;
};

const rootClass = {
    pill: 'items-center gap-1 rounded-full bg-surface p-1',
    underline: 'flex gap-6 border-b border-border',
} as const;

const itemClass = {
    pill: 'h-7 rounded-full border-0 bg-transparent px-3 text-xs leading-4 text-muted hover:text-primary data-[state=on]:bg-main-bg data-[state=on]:text-action data-[state=on]:shadow-selected',
    // The rule is as wide as the label, so the first tab lines up with the page title. `before` keeps the click area wide.
    underline:
        "relative -mb-px border-0 border-b-2 border-transparent bg-transparent px-0 py-2.5 text-[13px] text-muted before:absolute before:-inset-x-3 before:inset-y-0 before:content-[''] hover:text-secondary data-[state=on]:border-primary data-[state=on]:text-primary",
} as const;

/** The one "pick one of N" control: view switches, form modes, page tabs. Arrow keys move, Space/Enter selects. */
export const SegmentedControl = <T extends string>({
    value,
    onValueChange,
    options,
    variant = 'pill',
    fill = false,
    disabled,
    className,
    'aria-label': ariaLabel,
}: SegmentedControlProps<T>) => (
    <ToggleGroup
        value={value}
        onValueChange={onValueChange}
        aria-label={ariaLabel}
        disabled={disabled}
        className={cn(rootClass[variant], variant === 'pill' && (fill ? 'flex' : 'inline-flex'), className)}
    >
        {options.map((option) => (
            <ToggleGroupItem
                key={option.value}
                value={option.value}
                className={cn(
                    'inline-flex cursor-pointer items-center justify-center whitespace-nowrap font-medium transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-strong-border',
                    itemClass[variant],
                    fill && 'min-w-0 flex-1',
                )}
            >
                {option.label}
            </ToggleGroupItem>
        ))}
    </ToggleGroup>
);
