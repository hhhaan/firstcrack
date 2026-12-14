import { cn } from '@shared/lib/cn';
import { Check, ChevronDown, X } from 'lucide-react';
import type { ComponentProps, MouseEvent, ReactNode } from 'react';
import { Popover, PopoverContent, PopoverTrigger } from './popover/Popover';

export const filterMenuTriggerCls = (active: boolean) =>
    `inline-flex items-center gap-1.5 whitespace-nowrap h-10 rounded-xl border border-border bg-input-bg px-3 py-2 text-sm shadow-xs font-medium tracking-[0.14px] transition ${
        active ? 'border-strong-border text-primary' : 'text-secondary hover:border-strong-border hover:text-primary'
    }`;

/** Flatter than the default popover panel: filter menus sit in toolbars. */
const filterMenuPanelCls = 'flex rounded-lg border-border-subtle bg-main-bg overflow-hidden shadow-xs';

export const filterMenuListCls = 'flex shrink-0 flex-col gap-0.5 py-2 px-2';

const filterMenuItemCls = (selected: boolean) =>
    `flex w-full items-center justify-between gap-3 rounded-md px-2.5 py-1.5 text-left text-[13px] tracking-[0.14px] wrap-break-word transition hover:bg-surface cursor-pointer border-none bg-transparent ${
        selected ? 'font-semibold text-primary' : 'text-secondary'
    }`;

interface FilterMenuItemProps {
    selected: boolean;
    onClick: () => void;
    children: ReactNode;
}

export const FilterMenuItem = ({ selected, onClick, children }: FilterMenuItemProps): ReactNode => (
    <button type="button" onClick={onClick} className={filterMenuItemCls(selected)}>
        {children}
        {selected && <Check size={11} strokeWidth={2.5} className="shrink-0 text-primary" />}
    </button>
);

type FilterMenuTriggerProps = Omit<ComponentProps<'button'>, 'onClick'> & {
    active: boolean;
    label: ReactNode;
    onClear: () => void;
    triggerClassName?: string;
};

/** Radix sets onClick, ref and aria attributes through `asChild`; this spreads them onto the button. */
const FilterMenuTrigger = ({
    active,
    label,
    onClear,
    triggerClassName,
    ...props
}: FilterMenuTriggerProps): ReactNode => {
    const clear = (event: MouseEvent) => {
        // Keeps the clear icon from also toggling the menu.
        event.stopPropagation();
        onClear();
    };

    return (
        <button type="button" {...props} className={cn(filterMenuTriggerCls(active), triggerClassName)}>
            <span className="min-w-0 truncate">{label}</span>
            {active ? (
                <X size={11} strokeWidth={2.5} className="shrink-0 text-muted hover:text-primary" onClick={clear} />
            ) : (
                <ChevronDown size={11} strokeWidth={2} className="shrink-0 text-muted" />
            )}
        </button>
    );
};

interface FilterMenuProps {
    open: boolean;
    onOpenChange: (open: boolean) => void;
    active: boolean;
    label: ReactNode;
    onClear: () => void;
    /** Extra trigger classes, such as a max width for user-named values. The label truncates inside it. */
    triggerClassName?: string;
    children: ReactNode;
}

/** Filter button with a dropdown panel. Radix owns outside click, Escape, positioning and the portal. */
export const FilterMenu = ({
    open,
    onOpenChange,
    active,
    label,
    onClear,
    triggerClassName,
    children,
}: FilterMenuProps): ReactNode => (
    <Popover open={open} onOpenChange={onOpenChange}>
        <PopoverTrigger asChild>
            <FilterMenuTrigger active={active} label={label} onClear={onClear} triggerClassName={triggerClassName} />
        </PopoverTrigger>
        <PopoverContent sideOffset={8} className={filterMenuPanelCls}>
            {children}
        </PopoverContent>
    </Popover>
);
