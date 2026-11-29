import * as PopoverPrimitive from '@radix-ui/react-popover';
import { Check, ChevronDown, X } from 'lucide-react';
import type { ComponentProps, MouseEvent, ReactNode } from 'react';

export const filterMenuTriggerCls = (active: boolean) =>
    `inline-flex items-center gap-1.5 whitespace-nowrap h-10 rounded-xl border border-border bg-input-bg px-3 py-2 text-sm shadow-xs font-medium tracking-[0.14px] transition ${
        active ? 'border-strong-border text-primary' : 'text-secondary hover:border-strong-border hover:text-primary'
    }`;

const filterMenuPanelCls =
    'z-1100 flex rounded-lg border border-border-subtle bg-main-bg overflow-hidden shadow-xs outline-none dark:border-border';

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
};

/** Radix sets onClick, ref and aria attributes through `asChild`; this spreads them onto the button. */
const FilterMenuTrigger = ({ active, label, onClear, ...props }: FilterMenuTriggerProps): ReactNode => {
    const clear = (event: MouseEvent) => {
        // Keeps the clear icon from also toggling the menu.
        event.stopPropagation();
        onClear();
    };

    return (
        <button type="button" {...props} className={filterMenuTriggerCls(active)}>
            {label}
            {active ? (
                <X size={11} strokeWidth={2.5} className="text-muted hover:text-primary" onClick={clear} />
            ) : (
                <ChevronDown size={11} strokeWidth={2} className="text-muted" />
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
    children: ReactNode;
}

/** Filter button with a dropdown panel. Radix owns outside click, Escape, positioning and the portal. */
export const FilterMenu = ({ open, onOpenChange, active, label, onClear, children }: FilterMenuProps): ReactNode => (
    <PopoverPrimitive.Root open={open} onOpenChange={onOpenChange}>
        <PopoverPrimitive.Trigger asChild>
            <FilterMenuTrigger active={active} label={label} onClear={onClear} />
        </PopoverPrimitive.Trigger>
        <PopoverPrimitive.Portal>
            <PopoverPrimitive.Content align="start" sideOffset={8} className={filterMenuPanelCls}>
                {children}
            </PopoverPrimitive.Content>
        </PopoverPrimitive.Portal>
    </PopoverPrimitive.Root>
);
